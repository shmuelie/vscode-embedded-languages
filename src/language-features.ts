import vscode from "vscode";
import packageJson from "@package";
import {
  LanguageFeaturesConfig,
  SUB_LANGUAGE_FEATURES_CONFIG,
} from "./constants";
import { DiagnosticsController } from "./diagnostics-controller";
import {
  HOST_SELECTOR,
  ProviderGateway,
  VirtualDocumentResolver,
  mapCodeAction,
  mapCompletionItem,
  mapInlayHint,
  mapLocationOrLink,
  toRegionRange,
  toVscodePos,
  toVscodeRange,
} from "./provider-gateway";
import {
  getRegionsInRange,
  hostToVirtual,
  virtualEditToHost,
  virtualRangeToHost,
} from "./regions";
import { SemanticTokensController } from "./semantic-tokens-controller";
import { parseLanguageFeaturesConfig } from "./utils";

const COMPLETION_TRIGGERS = [
  ".",
  ":",
  '"',
  "'",
  "/",
  "<",
  "@",
  "#",
  "$",
  "(",
  "[",
];
const SIGNATURE_TRIGGERS = ["(", ","];
const SIGNATURE_RETRIGGERS = [",", ")"];

export const readLanguageFeaturesConfig = (): LanguageFeaturesConfig => {
  const raw = vscode.workspace
    .getConfiguration(packageJson.name)
    .get(SUB_LANGUAGE_FEATURES_CONFIG);
  return parseLanguageFeaturesConfig(raw);
};

export class EmbeddedLanguageFeatures implements vscode.Disposable {
  readonly #resolver: VirtualDocumentResolver;
  readonly #gateway: ProviderGateway;
  readonly #diagnostics: DiagnosticsController;
  readonly #semanticTokens: SemanticTokensController;
  #featureDisposables: vscode.Disposable[] = [];
  #config: LanguageFeaturesConfig;

  constructor(
    resolver: VirtualDocumentResolver,
    outputChannel: vscode.OutputChannel,
  ) {
    this.#resolver = resolver;
    this.#gateway = new ProviderGateway(resolver, outputChannel);
    this.#diagnostics = new DiagnosticsController(resolver, outputChannel);
    this.#semanticTokens = new SemanticTokensController(
      resolver,
      this.#gateway,
    );
    this.#config = readLanguageFeaturesConfig();
    this.reconfigure();
  }

  reconfigure() {
    this.#disposeFeatures();
    this.#config = readLanguageFeaturesConfig();

    if (!this.#config.enabled) {
      this.#diagnostics.setEnabled(false);
      this.#semanticTokens.setEnabled(false);
      return;
    }

    this.#diagnostics.setEnabled(this.#config.diagnostics);
    this.#semanticTokens.setEnabled(this.#config.semanticTokens);

    if (this.#config.completion) {
      this.#featureDisposables.push(
        vscode.languages.registerCompletionItemProvider(
          HOST_SELECTOR,
          {
            provideCompletionItems: async (
              document,
              position,
              token,
              context,
            ) => {
              if (token.isCancellationRequested) {
                return undefined;
              }
              const resolved = await this.#gateway.resolveAtPosition(
                "completion",
                document,
                position,
              );
              if (!resolved || token.isCancellationRequested) {
                return undefined;
              }
              const list = await this.#gateway.execute(
                "completion",
                resolved.entry,
                "vscode.executeCompletionItemProvider",
                resolved.entry.virtualUri,
                resolved.virtualPosition,
                context.triggerCharacter,
                100,
              );
              if (!list) {
                return undefined;
              }
              const items = list.items.map((item) =>
                mapCompletionItem(
                  item,
                  resolved.entry.region,
                  resolved.virtualPosition.line,
                  resolved.entry.virtualUriString,
                ),
              );
              return new vscode.CompletionList(items, list.isIncomplete);
            },
          },
          ...COMPLETION_TRIGGERS,
        ),
      );
    }

    if (this.#config.hover) {
      this.#featureDisposables.push(
        vscode.languages.registerHoverProvider(HOST_SELECTOR, {
          provideHover: async (document, position, token) => {
            if (token.isCancellationRequested) {
              return undefined;
            }
            const resolved = await this.#gateway.resolveAtPosition(
              "hover",
              document,
              position,
            );
            if (!resolved || token.isCancellationRequested) {
              return undefined;
            }
            const hovers = await this.#gateway.execute(
              "hover",
              resolved.entry,
              "vscode.executeHoverProvider",
              resolved.entry.virtualUri,
              resolved.virtualPosition,
            );
            if (!hovers || hovers.length === 0) {
              return undefined;
            }
            const contents = hovers.flatMap((hover) => hover.contents);
            const firstRange = hovers.find((hover) => hover.range)?.range;
            const mappedRange = firstRange
              ? toVscodeRange(
                  virtualRangeToHost(
                    resolved.entry.region,
                    toRegionRange(firstRange),
                  ),
                )
              : undefined;
            return new vscode.Hover(contents, mappedRange);
          },
        }),
      );
    }

    if (this.#config.signatureHelp) {
      this.#featureDisposables.push(
        vscode.languages.registerSignatureHelpProvider(
          HOST_SELECTOR,
          {
            provideSignatureHelp: async (
              document,
              position,
              token,
              context,
            ) => {
              if (token.isCancellationRequested) {
                return undefined;
              }
              const resolved = await this.#gateway.resolveAtPosition(
                "signatureHelp",
                document,
                position,
              );
              if (!resolved || token.isCancellationRequested) {
                return undefined;
              }
              return this.#gateway.execute(
                "signatureHelp",
                resolved.entry,
                "vscode.executeSignatureHelpProvider",
                resolved.entry.virtualUri,
                resolved.virtualPosition,
                context.triggerCharacter,
              );
            },
          },
          {
            triggerCharacters: SIGNATURE_TRIGGERS,
            retriggerCharacters: SIGNATURE_RETRIGGERS,
          },
        ),
      );
    }

    if (this.#config.formatting) {
      this.#featureDisposables.push(
        vscode.languages.registerDocumentRangeFormattingEditProvider(
          HOST_SELECTOR,
          {
            provideDocumentRangeFormattingEdits: async (
              document,
              range,
              options,
              token,
            ) => {
              if (token.isCancellationRequested) {
                return undefined;
              }
              const resolved = await this.#gateway.resolveRange(
                "formatting",
                document,
                range,
              );
              if (!resolved || token.isCancellationRequested) {
                return undefined;
              }
              const edits = await this.#gateway.execute(
                "formatting",
                resolved.entry,
                "vscode.executeFormatRangeProvider",
                resolved.entry.virtualUri,
                resolved.virtualRange,
                options,
              );
              if (!edits) {
                return undefined;
              }
              return edits.map((edit) => {
                const mapped = virtualEditToHost(resolved.entry.region, {
                  range: toRegionRange(edit.range),
                  newText: edit.newText,
                });
                return new vscode.TextEdit(
                  toVscodeRange(mapped.range),
                  mapped.newText,
                );
              });
            },
          },
        ),
      );
    }

    if (this.#config.navigation) {
      this.#featureDisposables.push(
        vscode.languages.registerDefinitionProvider(HOST_SELECTOR, {
          provideDefinition: async (document, position, token) => {
            if (token.isCancellationRequested) {
              return undefined;
            }
            const resolved = await this.#gateway.resolveAtPosition(
              "definition",
              document,
              position,
            );
            if (!resolved || token.isCancellationRequested) {
              return undefined;
            }
            const results = await this.#gateway.execute(
              "definition",
              resolved.entry,
              "vscode.executeDefinitionProvider",
              resolved.entry.virtualUri,
              resolved.virtualPosition,
            );
            if (!results || results.length === 0) {
              return undefined;
            }
            return results
              .map((loc) => mapLocationOrLink(loc, resolved.entry))
              .filter(
                (loc): loc is vscode.Location | vscode.LocationLink =>
                  loc !== undefined,
              ) as vscode.Definition | vscode.LocationLink[];
          },
        }),
        vscode.languages.registerDocumentHighlightProvider(HOST_SELECTOR, {
          provideDocumentHighlights: async (document, position, token) => {
            if (token.isCancellationRequested) {
              return undefined;
            }
            const resolved = await this.#gateway.resolveAtPosition(
              "documentHighlights",
              document,
              position,
            );
            if (!resolved || token.isCancellationRequested) {
              return undefined;
            }
            const highlights = await this.#gateway.execute(
              "documentHighlights",
              resolved.entry,
              "vscode.executeDocumentHighlights",
              resolved.entry.virtualUri,
              resolved.virtualPosition,
            );
            if (!highlights || highlights.length === 0) {
              return undefined;
            }
            return highlights.map(
              (highlight) =>
                new vscode.DocumentHighlight(
                  toVscodeRange(
                    virtualRangeToHost(
                      resolved.entry.region,
                      toRegionRange(highlight.range),
                    ),
                  ),
                  highlight.kind,
                ),
            );
          },
        }),
      );
    }

    if (this.#config.codeActions) {
      this.#featureDisposables.push(
        vscode.languages.registerCodeActionsProvider(HOST_SELECTOR, {
          provideCodeActions: async (document, range, context, token) => {
            if (token.isCancellationRequested) {
              return undefined;
            }
            const resolved = await this.#gateway.resolveRange(
              "codeActions",
              document,
              range,
            );
            if (!resolved || token.isCancellationRequested) {
              return undefined;
            }
            const actions = await this.#gateway.execute(
              "codeActions",
              resolved.entry,
              "vscode.executeCodeActionProvider",
              resolved.entry.virtualUri,
              resolved.virtualRange,
              context.only?.value,
              20,
            );
            if (!actions || actions.length === 0) {
              return undefined;
            }
            return actions
              .map((action) => mapCodeAction(action, resolved.entry))
              .filter(
                (action): action is vscode.Command | vscode.CodeAction =>
                  action !== undefined,
              );
          },
        }),
      );
    }

    if (this.#config.inlayHints) {
      this.#featureDisposables.push(
        vscode.languages.registerInlayHintsProvider(HOST_SELECTOR, {
          provideInlayHints: async (document, range, token) => {
            if (
              token.isCancellationRequested ||
              this.#resolver.isVirtualUri(document.uri)
            ) {
              return undefined;
            }
            const regions = getRegionsInRange(
              this.#resolver.getRegions(document),
              toRegionRange(range),
            );
            if (regions.length === 0) {
              return undefined;
            }

            const results: vscode.InlayHint[] = [];
            for (const region of regions) {
              if (token.isCancellationRequested) {
                break;
              }
              const entry = await this.#gateway.ensureVirtualDocumentSafe(
                "inlayHints",
                document,
                region,
              );
              if (!entry || token.isCancellationRequested) {
                continue;
              }

              const startLine = Math.max(range.start.line, region.startLine);
              const endLine = Math.min(range.end.line, region.endLine);
              const startChar =
                startLine === range.start.line ? range.start.character : 0;
              const endChar =
                endLine === range.end.line
                  ? range.end.character
                  : document.lineAt(endLine).text.length;

              const virtualRange = new vscode.Range(
                toVscodePos(
                  hostToVirtual(region, {
                    line: startLine,
                    character: startChar,
                  }),
                ),
                toVscodePos(
                  hostToVirtual(region, { line: endLine, character: endChar }),
                ),
              );

              const hints = await this.#gateway.execute(
                "inlayHints",
                entry,
                "vscode.executeInlayHintProvider",
                entry.virtualUri,
                virtualRange,
              );
              if (hints) {
                for (const hint of hints) {
                  results.push(mapInlayHint(hint, entry));
                }
              }
            }

            return results;
          },
        }),
      );
    }
  }

  #disposeFeatures() {
    for (const disposable of this.#featureDisposables) {
      disposable.dispose();
    }
    this.#featureDisposables = [];
  }

  dispose() {
    this.#disposeFeatures();
    this.#diagnostics.dispose();
    this.#semanticTokens.dispose();
  }
}
