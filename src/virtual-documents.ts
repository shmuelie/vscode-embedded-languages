import vscode from "vscode";
import {
  DEFAULT_VIRTUAL_DOCUMENT_STRATEGY,
  Languages,
  VIRTUAL_DOCUMENT_SCHEME,
  VirtualDocumentStrategy,
} from "./constants";
import {
  EmbeddedRegion,
  parseRegions,
  validateLanguagePatterns,
} from "./regions";
import { createTempFileBackend } from "./temp-file-backend";
import {
  VirtualDocumentBackend,
  VirtualDocumentEntry,
  VirtualDocumentLogger,
  getHostDirName,
  getRegionFileName,
} from "./virtual-document-types";

export type { VirtualDocumentEntry } from "./virtual-document-types";

class InMemoryBackend
  implements VirtualDocumentBackend, vscode.TextDocumentContentProvider
{
  readonly #onDidChangeEmitter = new vscode.EventEmitter<vscode.Uri>();
  readonly onDidChange = this.#onDidChangeEmitter.event;
  readonly #contents = new Map<string, string>();
  readonly #syncLocks = new Map<string, Promise<void>>();

  provideTextDocumentContent(uri: vscode.Uri): string {
    return this.#contents.get(uri.toString()) ?? "";
  }

  isVirtualUri(uri: vscode.Uri): boolean {
    return uri.scheme === VIRTUAL_DOCUMENT_SCHEME;
  }

  async ensureEntry(
    hostDocument: vscode.TextDocument,
    region: EmbeddedRegion,
    existing?: VirtualDocumentEntry,
  ): Promise<VirtualDocumentEntry> {
    const hostUriString = hostDocument.uri.toString();
    const virtualUri =
      existing?.virtualUri ??
      vscode.Uri.from({
        scheme: VIRTUAL_DOCUMENT_SCHEME,
        authority: getHostDirName(hostUriString),
        path: `/${getRegionFileName(region)}`,
      });
    const virtualUriString =
      existing?.virtualUriString ?? virtualUri.toString();

    await this.#runSerialized(virtualUriString, async () => {
      const changed = this.#contents.get(virtualUriString) !== region.content;
      const alreadyOpen = vscode.workspace.textDocuments.some(
        (doc) => doc.uri.toString() === virtualUriString,
      );
      this.#contents.set(virtualUriString, region.content);
      if (changed && (existing || alreadyOpen)) {
        this.#onDidChangeEmitter.fire(virtualUri);
      }

      let vdoc = await vscode.workspace.openTextDocument(virtualUri);
      if (vdoc.languageId !== region.languageId) {
        vdoc = await vscode.languages.setTextDocumentLanguage(
          vdoc,
          region.languageId,
        );
      }
    });

    return {
      hostUri: hostDocument.uri,
      hostUriString,
      virtualUri,
      virtualUriString,
      regionKey: region.key,
      region,
      lastContent: region.content,
    };
  }

  removeEntry(entry: VirtualDocumentEntry) {
    this.#contents.delete(entry.virtualUriString);
  }

  releaseHost(hostUriString: string) {
    const authority = getHostDirName(hostUriString);
    for (const key of Array.from(this.#contents.keys())) {
      if (vscode.Uri.parse(key).authority === authority) {
        this.#contents.delete(key);
      }
    }
  }

  async #runSerialized(key: string, fn: () => Promise<void>): Promise<void> {
    const prev = this.#syncLocks.get(key) ?? Promise.resolve();
    const next = prev.then(fn, fn);
    this.#syncLocks.set(key, next);
    try {
      await next;
    } finally {
      if (this.#syncLocks.get(key) === next) {
        this.#syncLocks.delete(key);
      }
    }
  }

  dispose() {
    this.#contents.clear();
    this.#onDidChangeEmitter.dispose();
  }
}

export class VirtualDocumentManager implements vscode.Disposable {
  readonly #context: vscode.ExtensionContext;
  readonly #log: VirtualDocumentLogger;
  readonly #regionCache = new Map<
    string,
    { version: number; regions: EmbeddedRegion[] }
  >();
  readonly #hostToEntries = new Map<
    string,
    Map<string, VirtualDocumentEntry>
  >();
  readonly #virtualToEntry = new Map<string, VirtualDocumentEntry>();
  readonly #hostGenerations = new Map<string, number>();
  readonly #hostSyncLocks = new Map<string, Promise<unknown>>();
  readonly #inFlightBackendOps = new WeakMap<
    VirtualDocumentBackend,
    Set<Promise<unknown>>
  >();
  readonly #inMemoryBackend: InMemoryBackend;
  #tempFileBackend?: VirtualDocumentBackend;
  #strategy: VirtualDocumentStrategy;
  #strategyGeneration = 0;
  #languages: Languages;
  #availableLanguages: Set<string> | undefined;
  readonly #disposables: vscode.Disposable[] = [];

  constructor(
    context: vscode.ExtensionContext,
    languages: Languages,
    strategy: VirtualDocumentStrategy = DEFAULT_VIRTUAL_DOCUMENT_STRATEGY,
    outputChannel?: vscode.OutputChannel,
  ) {
    this.#context = context;
    this.#log = (message: string) => outputChannel?.appendLine(message);
    this.#languages = languages;
    this.#strategy = strategy;
    this.#inMemoryBackend = new InMemoryBackend();
    this.#logPatternWarnings(languages);

    this.#disposables.push(
      vscode.workspace.registerTextDocumentContentProvider(
        VIRTUAL_DOCUMENT_SCHEME,
        this.#inMemoryBackend,
      ),
      vscode.extensions.onDidChange(() => {
        this.#availableLanguages = undefined;
      }),
      vscode.workspace.onDidChangeTextDocument((event) => {
        if (!this.isVirtualUri(event.document.uri)) {
          this.invalidateDocument(event.document.uri);
        }
      }),
      vscode.workspace.onDidCloseTextDocument((doc) => {
        if (!this.isVirtualUri(doc.uri)) {
          this.releaseHostDocument(doc.uri);
        }
      }),
    );

    if (this.#strategy === "tempFiles") {
      this.#activateTempFileBackendOrFallback();
    }
    this.#log(
      `[virtualDocs] Initialized with strategy "${this.#strategy}" (requested "${strategy}").`,
    );
  }

  get strategy(): VirtualDocumentStrategy {
    return this.#strategy;
  }

  setStrategy(strategy: VirtualDocumentStrategy) {
    const previousStrategy = this.#strategy;
    if (strategy === previousStrategy) {
      return;
    }

    this.#strategyGeneration++;
    const oldBackend = this.#getActiveBackend();
    for (const hostEntries of this.#hostToEntries.values()) {
      for (const entry of hostEntries.values()) {
        oldBackend.removeEntry(entry);
      }
    }
    this.#hostToEntries.clear();
    this.#virtualToEntry.clear();

    if (this.#tempFileBackend && strategy !== "tempFiles") {
      const oldTemp = this.#tempFileBackend;
      this.#tempFileBackend = undefined;
      this.#drainAndDispose(oldTemp);
    }

    this.#strategy = strategy;
    if (strategy === "tempFiles" && !this.#tempFileBackend) {
      this.#activateTempFileBackendOrFallback();
    }
    this.#log(
      `[virtualDocs] Switched strategy from "${previousStrategy}" to "${this.#strategy}" (requested "${strategy}").`,
    );
  }

  #activateTempFileBackendOrFallback() {
    const backend = createTempFileBackend(this.#context, this.#log);
    if (!backend) {
      this.#strategy = "inMemory";
      this.#log(
        "[virtualDocs] Temp-file storage is unavailable in this environment; falling back to inMemory strategy.",
      );
      return;
    }
    this.#tempFileBackend = backend;
  }

  #getActiveBackend(): VirtualDocumentBackend {
    if (this.#strategy === "inMemory") {
      return this.#inMemoryBackend;
    }
    if (!this.#tempFileBackend) {
      this.#activateTempFileBackendOrFallback();
    }
    return this.#tempFileBackend ?? this.#inMemoryBackend;
  }

  #trackBackendOp<T>(
    backend: VirtualDocumentBackend,
    promise: Promise<T>,
  ): Promise<T> {
    let ops = this.#inFlightBackendOps.get(backend);
    if (!ops) {
      ops = new Set();
      this.#inFlightBackendOps.set(backend, ops);
    }
    ops.add(promise);
    return promise.finally(() => {
      ops?.delete(promise);
    });
  }

  #drainAndDispose(backend: VirtualDocumentBackend) {
    const pending = Array.from(this.#inFlightBackendOps.get(backend) ?? []);
    if (pending.length === 0) {
      backend.dispose();
      return;
    }
    void Promise.allSettled(pending).then(() => {
      backend.dispose();
    });
  }

  #logPatternWarnings(languages: Languages) {
    for (const warning of validateLanguagePatterns(languages)) {
      this.#log(
        `[config] Ignoring custom language pattern "${warning.id}": ${warning.reason}.`,
      );
    }
  }

  updateLanguages(languages: Languages) {
    this.#languages = languages;
    this.#regionCache.clear();
    this.#logPatternWarnings(languages);
  }

  isVirtualUri(uri: vscode.Uri): boolean {
    if (uri.scheme === VIRTUAL_DOCUMENT_SCHEME) {
      return true;
    }
    if (this.#virtualToEntry.has(uri.toString())) {
      return true;
    }
    return this.#tempFileBackend?.isVirtualUri(uri) ?? false;
  }

  getEntryByVirtualUri(
    virtualUri: vscode.Uri,
  ): VirtualDocumentEntry | undefined {
    return this.#virtualToEntry.get(virtualUri.toString());
  }

  getEntriesForHost(hostUri: vscode.Uri): VirtualDocumentEntry[] {
    const hostEntries = this.#hostToEntries.get(hostUri.toString());
    return hostEntries ? Array.from(hostEntries.values()) : [];
  }

  getRegions(document: vscode.TextDocument): EmbeddedRegion[] {
    if (this.isVirtualUri(document.uri)) {
      return [];
    }

    const key = document.uri.toString();
    const cached = this.#regionCache.get(key);
    if (cached && cached.version === document.version) {
      return cached.regions;
    }

    const regions = parseRegions(
      document.getText(),
      document.languageId,
      this.#languages,
    );
    this.#regionCache.set(key, { version: document.version, regions });
    return regions;
  }

  invalidateDocument(uri: vscode.Uri) {
    const key = uri.toString();
    this.#regionCache.delete(key);
    this.#hostGenerations.set(key, (this.#hostGenerations.get(key) ?? 0) + 1);
  }

  async #getAvailableLanguages(): Promise<Set<string>> {
    if (!this.#availableLanguages) {
      const langs = await vscode.languages.getLanguages();
      this.#availableLanguages = new Set(langs);
    }
    return this.#availableLanguages;
  }

  async ensureVirtualDocument(
    hostDocument: vscode.TextDocument,
    region: EmbeddedRegion,
  ): Promise<VirtualDocumentEntry | undefined> {
    if (this.isVirtualUri(hostDocument.uri) || hostDocument.isClosed) {
      return undefined;
    }

    const hostUriString = hostDocument.uri.toString();
    const expectedVersion = hostDocument.version;
    const strategyGen = this.#strategyGeneration;
    const hostGen = this.#hostGenerations.get(hostUriString) ?? 0;

    const isStale = () =>
      strategyGen !== this.#strategyGeneration ||
      hostGen !== (this.#hostGenerations.get(hostUriString) ?? 0) ||
      hostDocument.isClosed ||
      hostDocument.version !== expectedVersion;

    const available = await this.#getAvailableLanguages();
    if (isStale() || !available.has(region.languageId)) {
      return undefined;
    }

    const backend = this.#getActiveBackend();
    const existing = this.#hostToEntries.get(hostUriString)?.get(region.key);
    const entry = await this.#trackBackendOp(
      backend,
      backend.ensureEntry(hostDocument, region, existing),
    );
    if (!entry) {
      return undefined;
    }

    if (isStale()) {
      backend.removeEntry(entry);
      return undefined;
    }

    let hostEntries = this.#hostToEntries.get(hostUriString);
    if (!hostEntries) {
      hostEntries = new Map();
      this.#hostToEntries.set(hostUriString, hostEntries);
    }

    hostEntries.set(region.key, entry);
    this.#virtualToEntry.set(entry.virtualUriString, entry);
    return entry;
  }

  async syncHostDocument(
    hostDocument: vscode.TextDocument,
  ): Promise<VirtualDocumentEntry[]> {
    if (this.isVirtualUri(hostDocument.uri) || hostDocument.isClosed) {
      return [];
    }

    const hostUriString = hostDocument.uri.toString();
    const prev = this.#hostSyncLocks.get(hostUriString) ?? Promise.resolve();
    const current = prev.then(
      () => this.#syncHostDocumentInner(hostDocument),
      () => this.#syncHostDocumentInner(hostDocument),
    );
    this.#hostSyncLocks.set(hostUriString, current);
    try {
      return await current;
    } finally {
      if (this.#hostSyncLocks.get(hostUriString) === current) {
        this.#hostSyncLocks.delete(hostUriString);
      }
    }
  }

  async #syncHostDocumentInner(
    hostDocument: vscode.TextDocument,
  ): Promise<VirtualDocumentEntry[]> {
    if (this.isVirtualUri(hostDocument.uri) || hostDocument.isClosed) {
      return [];
    }

    const hostUriString = hostDocument.uri.toString();
    const expectedVersion = hostDocument.version;
    const strategyGen = this.#strategyGeneration;
    const hostGen = this.#hostGenerations.get(hostUriString) ?? 0;
    const regions = this.getRegions(hostDocument);
    const activeKeys = new Set(regions.map((r) => r.key));

    const existingMap = this.#hostToEntries.get(hostUriString);
    if (existingMap) {
      for (const [key, entry] of existingMap.entries()) {
        if (!activeKeys.has(key)) {
          this.#removeEntry(existingMap, key, entry);
        }
      }
    }

    const entries: VirtualDocumentEntry[] = [];
    for (const region of regions) {
      if (
        strategyGen !== this.#strategyGeneration ||
        hostGen !== (this.#hostGenerations.get(hostUriString) ?? 0) ||
        hostDocument.isClosed ||
        hostDocument.version !== expectedVersion
      ) {
        return [];
      }
      const entry = await this.ensureVirtualDocument(hostDocument, region);
      if (entry) {
        entries.push(entry);
      }
    }
    return entries;
  }

  releaseHostDocument(hostUri: vscode.Uri) {
    const hostUriString = hostUri.toString();
    this.#hostGenerations.set(
      hostUriString,
      (this.#hostGenerations.get(hostUriString) ?? 0) + 1,
    );
    this.#regionCache.delete(hostUriString);
    const hostEntries = this.#hostToEntries.get(hostUriString);
    if (hostEntries) {
      for (const [key, entry] of hostEntries.entries()) {
        this.#removeEntry(hostEntries, key, entry);
      }
      this.#hostToEntries.delete(hostUriString);
    }
    this.#tempFileBackend?.releaseHost(hostUriString);
    this.#inMemoryBackend.releaseHost(hostUriString);
  }

  #removeEntry(
    hostEntries: Map<string, VirtualDocumentEntry>,
    key: string,
    entry: VirtualDocumentEntry,
  ) {
    hostEntries.delete(key);
    this.#virtualToEntry.delete(entry.virtualUriString);
    this.#tempFileBackend?.removeEntry(entry);
    this.#inMemoryBackend.removeEntry(entry);
  }

  dispose() {
    for (const disposable of this.#disposables) {
      disposable.dispose();
    }
    this.#regionCache.clear();
    this.#hostToEntries.clear();
    this.#virtualToEntry.clear();
    this.#tempFileBackend?.dispose();
    this.#inMemoryBackend.dispose();
  }
}
