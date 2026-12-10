import vscode from "vscode";
import packageJson from "@package";
import {
  VirtualDocumentResolver,
  isHostDocument,
  mapLocation,
  toRegionRange,
  toVscodeRange,
} from "./provider-gateway";
import { virtualRangeToHost } from "./regions";
import { VirtualDocumentEntry } from "./virtual-document-types";

export class DiagnosticsController implements vscode.Disposable {
  readonly #resolver: VirtualDocumentResolver;
  readonly #outputChannel: vscode.OutputChannel;
  readonly #collection: vscode.DiagnosticCollection;
  readonly #syncTimers = new Map<string, ReturnType<typeof setTimeout>>();
  readonly #syncGenerations = new Map<string, number>();
  readonly #disposables: vscode.Disposable[] = [];
  #enabled = false;

  constructor(
    resolver: VirtualDocumentResolver,
    outputChannel: vscode.OutputChannel,
  ) {
    this.#resolver = resolver;
    this.#outputChannel = outputChannel;
    this.#collection = vscode.languages.createDiagnosticCollection(
      packageJson.name,
    );

    this.#disposables.push(
      this.#collection,
      vscode.workspace.onDidOpenTextDocument((doc) => {
        if (isHostDocument(doc) && !this.#resolver.isVirtualUri(doc.uri)) {
          this.scheduleSync(doc);
        }
      }),
      vscode.workspace.onDidChangeTextDocument((event) => {
        const doc = event.document;
        if (!this.#resolver.isVirtualUri(doc.uri) && isHostDocument(doc)) {
          this.scheduleSync(doc);
        }
      }),
      vscode.workspace.onDidCloseTextDocument((doc) => {
        if (!this.#resolver.isVirtualUri(doc.uri)) {
          this.clearDocument(doc.uri);
        }
      }),
      vscode.languages.onDidChangeDiagnostics((event) => {
        if (!this.#enabled) {
          return;
        }
        this.#handleDiagnosticsChange(event.uris);
      }),
    );
  }

  setEnabled(enabled: boolean) {
    this.#enabled = enabled;
    if (!enabled) {
      this.clearAllTimers();
      this.#collection.clear();
      return;
    }

    for (const doc of vscode.workspace.textDocuments) {
      if (isHostDocument(doc) && !this.#resolver.isVirtualUri(doc.uri)) {
        this.scheduleSync(doc);
      }
    }
  }

  clearAllTimers() {
    for (const timer of this.#syncTimers.values()) {
      clearTimeout(timer);
    }
    this.#syncTimers.clear();
  }

  clearDocument(uri: vscode.Uri) {
    const key = uri.toString();
    const timer = this.#syncTimers.get(key);
    if (timer) {
      clearTimeout(timer);
      this.#syncTimers.delete(key);
    }
    this.#syncGenerations.set(key, (this.#syncGenerations.get(key) ?? 0) + 1);
    this.#collection.delete(uri);
  }

  scheduleSync(document: vscode.TextDocument) {
    if (!this.#enabled) {
      return;
    }

    const key = document.uri.toString();
    const existing = this.#syncTimers.get(key);
    if (existing) {
      clearTimeout(existing);
    }

    const syncGeneration = (this.#syncGenerations.get(key) ?? 0) + 1;
    this.#syncGenerations.set(key, syncGeneration);
    const expectedVersion = document.version;

    const timer = setTimeout(async () => {
      this.#syncTimers.delete(key);
      if (
        document.isClosed ||
        !this.#enabled ||
        document.version !== expectedVersion ||
        this.#syncGenerations.get(key) !== syncGeneration
      ) {
        return;
      }
      try {
        const entries = await this.#resolver.syncHostDocument(document);
        if (
          document.isClosed ||
          !this.#enabled ||
          document.version !== expectedVersion ||
          this.#syncGenerations.get(key) !== syncGeneration
        ) {
          return;
        }
        this.#refreshHostDiagnostics(document.uri, entries);
      } catch (err) {
        if (this.#syncGenerations.get(key) !== syncGeneration) {
          return;
        }
        const message = err instanceof Error ? err.message : String(err);
        this.#outputChannel.appendLine(
          `[diagnostics] syncHostDocument failed for ${key}: ${message}`,
        );
        this.#collection.delete(document.uri);
      }
    }, 350);

    this.#syncTimers.set(key, timer);
  }

  #handleDiagnosticsChange(uris: readonly vscode.Uri[]) {
    const affectedHosts = new Map<string, vscode.Uri>();
    for (const uri of uris) {
      const entry = this.#resolver.getEntryByVirtualUri(uri);
      if (entry) {
        affectedHosts.set(entry.hostUriString, entry.hostUri);
      }
    }

    for (const hostUri of affectedHosts.values()) {
      const doc = vscode.workspace.textDocuments.find(
        (d) => d.uri.toString() === hostUri.toString(),
      );
      if (!doc || doc.isClosed) {
        this.#collection.delete(hostUri);
        continue;
      }
      const entries = this.#resolver.getEntriesForHost(hostUri);
      this.#refreshHostDiagnostics(hostUri, entries);
    }
  }

  #refreshHostDiagnostics(
    hostUri: vscode.Uri,
    entries: VirtualDocumentEntry[],
  ) {
    if (entries.length === 0) {
      this.#collection.delete(hostUri);
      return;
    }

    const mappedDiagnostics: vscode.Diagnostic[] = [];
    for (const entry of entries) {
      const raw = vscode.languages.getDiagnostics(entry.virtualUri);
      for (const diag of raw) {
        const mapped = new vscode.Diagnostic(
          toVscodeRange(
            virtualRangeToHost(entry.region, toRegionRange(diag.range)),
          ),
          diag.message,
          diag.severity,
        );
        mapped.code = diag.code;
        mapped.tags = diag.tags;
        mapped.source = diag.source
          ? `${diag.source} (${entry.region.languageId})`
          : entry.region.languageId;
        if (diag.relatedInformation) {
          mapped.relatedInformation = diag.relatedInformation
            .map((info) => {
              const loc = mapLocation(info.location, entry);
              return loc
                ? new vscode.DiagnosticRelatedInformation(loc, info.message)
                : undefined;
            })
            .filter(
              (info): info is vscode.DiagnosticRelatedInformation =>
                info !== undefined,
            );
        }
        mappedDiagnostics.push(mapped);
      }
    }

    this.#collection.set(hostUri, mappedDiagnostics);
  }

  dispose() {
    this.clearAllTimers();
    for (const disposable of this.#disposables) {
      disposable.dispose();
    }
  }
}
