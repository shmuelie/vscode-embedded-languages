import crypto from "crypto";
import fs from "fs";
import os from "os";
import path from "path";
import vscode from "vscode";
import packageJson from "@package";
import {
  DEFAULT_VIRTUAL_DOCUMENT_STRATEGY,
  LANGUAGE_EXTENSIONS,
  Languages,
  VIRTUAL_DOCUMENT_SCHEME,
  VirtualDocumentStrategy,
} from "./constants";
import { EmbeddedRegion, parseRegions } from "./regions";
import {
  parseSessionMetadata,
  shouldCleanupSessionDir,
} from "./session-cleanup";

export interface VirtualDocumentEntry {
  hostUri: vscode.Uri;
  hostUriString: string;
  virtualUri: vscode.Uri;
  virtualUriString: string;
  tempPath?: string;
  regionKey: string;
  region: EmbeddedRegion;
  lastContent: string;
}

const normalizeFsPath = (fsPath: string) =>
  process.platform === "win32" ? fsPath.toLowerCase() : fsPath;

const getHostDirName = (hostUriString: string): string =>
  crypto.createHash("sha1").update(hostUriString).digest("hex").slice(0, 12);

const getRegionFileName = (region: EmbeddedRegion): string => {
  const ext = LANGUAGE_EXTENSIONS[region.languageId] ?? "txt";
  return `region-${region.key}.${ext}`;
};

interface VirtualDocumentBackend extends vscode.Disposable {
  isVirtualUri(uri: vscode.Uri): boolean;
  ensureEntry(
    hostDocument: vscode.TextDocument,
    region: EmbeddedRegion,
    existing?: VirtualDocumentEntry,
  ): Promise<VirtualDocumentEntry>;
  removeEntry(entry: VirtualDocumentEntry): void;
  releaseHost(hostUriString: string): void;
}

const SESSION_METADATA_FILE = ".session.json";
const MAX_STALE_SESSION_AGE_MS = 24 * 60 * 60 * 1000;

class TempFileBackend implements VirtualDocumentBackend {
  readonly #baseDir: string;
  readonly #sessionDir: string;
  readonly #normalizedSessionPrefix: string;
  readonly #syncLocks = new Map<string, Promise<void>>();

  constructor(context: vscode.ExtensionContext) {
    const storageRoot =
      context.globalStorageUri?.fsPath ??
      path.join(os.tmpdir(), packageJson.name);
    this.#baseDir = path.join(storageRoot, "virtual");
    this.#sessionDir = path.join(
      this.#baseDir,
      `session-${process.pid}-${Date.now()}`,
    );
    this.#normalizedSessionPrefix = normalizeFsPath(
      this.#sessionDir + path.sep,
    );

    fs.mkdirSync(this.#sessionDir, { recursive: true, mode: 0o700 });
    fs.writeFileSync(
      path.join(this.#sessionDir, SESSION_METADATA_FILE),
      JSON.stringify({ pid: process.pid, startedAt: Date.now() }),
      { encoding: "utf8", mode: 0o600 },
    );
    this.#cleanupStaleSessions();
  }

  isVirtualUri(uri: vscode.Uri): boolean {
    if (uri.scheme !== "file") {
      return false;
    }
    return normalizeFsPath(uri.fsPath).startsWith(
      this.#normalizedSessionPrefix,
    );
  }

  async ensureEntry(
    hostDocument: vscode.TextDocument,
    region: EmbeddedRegion,
    existing?: VirtualDocumentEntry,
  ): Promise<VirtualDocumentEntry> {
    const hostUriString = hostDocument.uri.toString();
    const tempPath =
      existing?.tempPath ??
      path.join(
        this.#sessionDir,
        getHostDirName(hostUriString),
        getRegionFileName(region),
      );
    const virtualUri = existing?.virtualUri ?? vscode.Uri.file(tempPath);
    const virtualUriString =
      existing?.virtualUriString ?? virtualUri.toString();

    let actualContent = region.content;
    await this.#runSerialized(virtualUriString, async () => {
      fs.mkdirSync(path.dirname(tempPath), { recursive: true, mode: 0o700 });
      const alreadyOpen = vscode.workspace.textDocuments.some(
        (doc) => doc.uri.toString() === virtualUriString,
      );

      if (
        !alreadyOpen &&
        (!existing || existing.lastContent !== region.content)
      ) {
        fs.writeFileSync(tempPath, region.content, {
          encoding: "utf8",
          mode: 0o600,
        });
      }

      let vdoc = await vscode.workspace.openTextDocument(virtualUri);
      const currentText = vdoc.getText().replace(/\r\n/g, "\n");
      if (currentText !== region.content) {
        const edit = new vscode.WorkspaceEdit();
        const lastLine = Math.max(0, vdoc.lineCount - 1);
        const lastChar = vdoc.lineAt(lastLine).text.length;
        edit.replace(
          virtualUri,
          new vscode.Range(0, 0, lastLine, lastChar),
          region.content,
        );
        const applied = await vscode.workspace.applyEdit(edit);
        if (!applied) {
          throw new Error(
            `Failed to apply virtual document edit for ${virtualUriString}`,
          );
        }
        if (vdoc.isDirty) {
          const saved = await vdoc.save();
          if (!saved) {
            throw new Error(
              `Failed to save virtual document ${virtualUriString}`,
            );
          }
        }
      }

      if (vdoc.languageId !== region.languageId) {
        vdoc = await vscode.languages.setTextDocumentLanguage(
          vdoc,
          region.languageId,
        );
      }

      actualContent = vdoc.getText().replace(/\r\n/g, "\n");
    });

    return {
      hostUri: hostDocument.uri,
      hostUriString,
      virtualUri,
      virtualUriString,
      tempPath,
      regionKey: region.key,
      region,
      lastContent: actualContent,
    };
  }

  removeEntry(entry: VirtualDocumentEntry) {
    if (!entry.tempPath) {
      return;
    }
    try {
      fs.rmSync(entry.tempPath, { force: true });
    } catch {
      // Best-effort cleanup
    }
  }

  releaseHost(hostUriString: string) {
    const hostDir = path.join(this.#sessionDir, getHostDirName(hostUriString));
    try {
      fs.rmSync(hostDir, { recursive: true, force: true });
    } catch {
      // Best-effort cleanup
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

  #cleanupStaleSessions() {
    try {
      const entries = fs.readdirSync(this.#baseDir, { withFileTypes: true });
      const now = Date.now();
      for (const entry of entries) {
        if (!entry.isDirectory() || !entry.name.startsWith("session-")) {
          continue;
        }
        const fullPath = path.join(this.#baseDir, entry.name);
        if (fullPath === this.#sessionDir) {
          continue;
        }
        try {
          const stat = fs.statSync(fullPath);
          let meta;
          try {
            const rawMeta = fs.readFileSync(
              path.join(fullPath, SESSION_METADATA_FILE),
              "utf8",
            );
            meta = parseSessionMetadata(rawMeta);
          } catch {
            meta = undefined;
          }

          if (
            shouldCleanupSessionDir(
              meta,
              stat.mtimeMs,
              now,
              MAX_STALE_SESSION_AGE_MS,
            )
          ) {
            fs.rmSync(fullPath, { recursive: true, force: true });
          }
        } catch {
          // Ignore races with other windows
        }
      }
    } catch {
      // Ignore missing directory
    }
  }

  dispose() {
    try {
      fs.rmSync(this.#sessionDir, { recursive: true, force: true });
    } catch {
      // Best-effort cleanup
    }
  }
}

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
  readonly #inMemoryBackend: InMemoryBackend;
  #tempFileBackend?: TempFileBackend;
  #strategy: VirtualDocumentStrategy;
  #strategyGeneration = 0;
  #languages: Languages;
  #availableLanguages: Set<string> | undefined;
  readonly #disposables: vscode.Disposable[] = [];

  constructor(
    context: vscode.ExtensionContext,
    languages: Languages,
    strategy: VirtualDocumentStrategy = DEFAULT_VIRTUAL_DOCUMENT_STRATEGY,
  ) {
    this.#context = context;
    this.#languages = languages;
    this.#strategy = strategy;
    this.#inMemoryBackend = new InMemoryBackend();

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
      this.#tempFileBackend = new TempFileBackend(this.#context);
    }
  }

  get strategy(): VirtualDocumentStrategy {
    return this.#strategy;
  }

  setStrategy(strategy: VirtualDocumentStrategy) {
    if (strategy === this.#strategy) {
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
      this.#tempFileBackend.dispose();
      this.#tempFileBackend = undefined;
    } else if (strategy === "tempFiles" && !this.#tempFileBackend) {
      this.#tempFileBackend = new TempFileBackend(this.#context);
    }

    this.#strategy = strategy;
  }

  #getActiveBackend(): VirtualDocumentBackend {
    if (this.#strategy === "inMemory") {
      return this.#inMemoryBackend;
    }
    if (!this.#tempFileBackend) {
      this.#tempFileBackend = new TempFileBackend(this.#context);
    }
    return this.#tempFileBackend;
  }

  updateLanguages(languages: Languages) {
    this.#languages = languages;
    this.#regionCache.clear();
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
    this.#regionCache.delete(uri.toString());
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
    const strategyGen = this.#strategyGeneration;
    const hostGen = this.#hostGenerations.get(hostUriString) ?? 0;

    const available = await this.#getAvailableLanguages();
    if (
      strategyGen !== this.#strategyGeneration ||
      hostGen !== (this.#hostGenerations.get(hostUriString) ?? 0) ||
      hostDocument.isClosed ||
      !available.has(region.languageId)
    ) {
      return undefined;
    }

    const backend = this.#getActiveBackend();
    const existing = this.#hostToEntries.get(hostUriString)?.get(region.key);
    const entry = await backend.ensureEntry(hostDocument, region, existing);

    if (
      strategyGen !== this.#strategyGeneration ||
      hostGen !== (this.#hostGenerations.get(hostUriString) ?? 0) ||
      hostDocument.isClosed
    ) {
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
        hostDocument.isClosed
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
