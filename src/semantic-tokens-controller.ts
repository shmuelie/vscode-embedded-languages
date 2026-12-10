import vscode from "vscode";
import {
  MappedSemanticToken,
  SemanticTokenLegendRegistry,
  decodeAndRemapSemanticTokens,
  sortSemanticTokens,
} from "./mappers";
import {
  HOST_SELECTOR,
  ProviderGateway,
  VirtualDocumentResolver,
  toRegionRange,
  toVscodePos,
} from "./provider-gateway";
import { getRegionsInRange, hostToVirtual } from "./regions";

export class SemanticTokensController implements vscode.Disposable {
  readonly #resolver: VirtualDocumentResolver;
  readonly #gateway: ProviderGateway;
  readonly #legendRegistry = new SemanticTokenLegendRegistry();
  readonly #changedEmitter = new vscode.EventEmitter<void>();
  #registrations: vscode.Disposable[] = [];
  #legendRefreshPending = false;
  #enabled = false;

  constructor(resolver: VirtualDocumentResolver, gateway: ProviderGateway) {
    this.#resolver = resolver;
    this.#gateway = gateway;
  }

  setEnabled(enabled: boolean) {
    this.#disposeRegistrations();
    this.#enabled = enabled;
    if (!enabled) {
      return;
    }
    this.#registerProviders();
    this.#changedEmitter.fire();
  }

  #registerProviders() {
    this.#disposeRegistrations();
    const legend = new vscode.SemanticTokensLegend(
      this.#legendRegistry.tokenTypes,
      this.#legendRegistry.tokenModifiers,
    );

    this.#registrations.push(
      vscode.languages.registerDocumentRangeSemanticTokensProvider(
        HOST_SELECTOR,
        {
          onDidChangeSemanticTokens: this.#changedEmitter.event,
          provideDocumentRangeSemanticTokens: (document, range, token) =>
            this.#provideTokens(document, range, legend, token),
        },
        legend,
      ),
      vscode.languages.registerDocumentSemanticTokensProvider(
        HOST_SELECTOR,
        {
          onDidChangeSemanticTokens: this.#changedEmitter.event,
          provideDocumentSemanticTokens: (document, token) =>
            this.#provideTokens(document, undefined, legend, token),
        },
        legend,
      ),
    );
  }

  async #provideTokens(
    document: vscode.TextDocument,
    range: vscode.Range | undefined,
    legend: vscode.SemanticTokensLegend,
    token: vscode.CancellationToken,
  ): Promise<vscode.SemanticTokens | undefined> {
    if (
      token.isCancellationRequested ||
      this.#resolver.isVirtualUri(document.uri)
    ) {
      return undefined;
    }

    const expectedVersion = document.version;
    const allRegions = this.#resolver.getRegions(document);
    const targetRegions = range
      ? getRegionsInRange(allRegions, toRegionRange(range))
      : allRegions;
    if (targetRegions.length === 0) {
      return undefined;
    }

    const collected: MappedSemanticToken[] = [];
    const filterRange = range ? toRegionRange(range) : undefined;
    let legendExpanded = false;

    for (const region of targetRegions) {
      if (
        token.isCancellationRequested ||
        document.version !== expectedVersion
      ) {
        return undefined;
      }

      const entry = await this.#gateway.ensureVirtualDocumentSafe(
        "semanticTokens",
        document,
        region,
      );
      if (
        !entry ||
        token.isCancellationRequested ||
        document.version !== expectedVersion
      ) {
        continue;
      }

      let virtualRange: vscode.Range | undefined;
      if (range) {
        const startLine = Math.max(range.start.line, region.startLine);
        const endLine = Math.min(range.end.line, region.endLine);
        const startChar =
          startLine === range.start.line ? range.start.character : 0;
        const endChar =
          endLine === range.end.line
            ? range.end.character
            : document.lineAt(endLine).text.length;
        virtualRange = new vscode.Range(
          toVscodePos(
            hostToVirtual(region, { line: startLine, character: startChar }),
          ),
          toVscodePos(
            hostToVirtual(region, { line: endLine, character: endChar }),
          ),
        );
      }

      let sourceLegend: vscode.SemanticTokensLegend | undefined;
      let sourceTokens: vscode.SemanticTokens | undefined;

      if (virtualRange) {
        sourceLegend = await this.#gateway.execute(
          "semanticTokensLegend",
          entry,
          "vscode.provideDocumentRangeSemanticTokensLegend",
          entry.virtualUri,
          virtualRange,
        );
        if (sourceLegend) {
          sourceTokens = await this.#gateway.execute(
            "semanticTokens",
            entry,
            "vscode.provideDocumentRangeSemanticTokens",
            entry.virtualUri,
            virtualRange,
          );
        }
      }

      if (!sourceLegend || !sourceTokens) {
        sourceLegend = await this.#gateway.execute(
          "semanticTokensLegend",
          entry,
          "vscode.provideDocumentSemanticTokensLegend",
          entry.virtualUri,
        );
        if (sourceLegend) {
          sourceTokens = await this.#gateway.execute(
            "semanticTokens",
            entry,
            "vscode.provideDocumentSemanticTokens",
            entry.virtualUri,
          );
        }
      }

      if (
        !sourceLegend ||
        !sourceTokens ||
        sourceTokens.data.length === 0 ||
        token.isCancellationRequested ||
        document.version !== expectedVersion
      ) {
        continue;
      }

      if (
        this.#legendRegistry.ensureLegend(
          sourceLegend.tokenTypes,
          sourceLegend.tokenModifiers,
        )
      ) {
        legendExpanded = true;
      }

      const activeRegistry = new SemanticTokenLegendRegistry();
      // Remap against the legend currently registered with VS Code so indices never go out of bounds.
      activeRegistry.ensureLegend(legend.tokenTypes, legend.tokenModifiers);

      collected.push(
        ...decodeAndRemapSemanticTokens(
          sourceTokens.data,
          sourceLegend.tokenTypes,
          sourceLegend.tokenModifiers,
          activeRegistry,
          region,
          allRegions,
          filterRange,
        ),
      );
    }

    if (legendExpanded && !this.#legendRefreshPending) {
      this.#legendRefreshPending = true;
      queueMicrotask(() => {
        this.#legendRefreshPending = false;
        if (this.#enabled) {
          this.#registerProviders();
          this.#changedEmitter.fire();
        }
      });
    }

    const ordered = sortSemanticTokens(collected);
    const builder = new vscode.SemanticTokensBuilder(legend);
    for (const item of ordered) {
      builder.push(
        item.line,
        item.character,
        item.length,
        item.tokenTypeIndex,
        item.tokenModifiersBitmask,
      );
    }
    return builder.build();
  }

  #disposeRegistrations() {
    for (const disposable of this.#registrations) {
      disposable.dispose();
    }
    this.#registrations = [];
  }

  dispose() {
    this.#disposeRegistrations();
    this.#changedEmitter.dispose();
  }
}
