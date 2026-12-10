import fs from "fs";
import os from "os";
import path from "path";
import vscode from "vscode";
import packageJson from "@package";
import { EmbeddedRegion } from "./regions";
import {
  parseSessionMetadata,
  shouldCleanupSessionDir,
} from "./session-cleanup";
import {
  VirtualDocumentBackend,
  VirtualDocumentEntry,
  VirtualDocumentLogger,
  getHostDirName,
  getRegionFileName,
} from "./virtual-document-types";

const SESSION_METADATA_FILE = ".session.json";
const MAX_STALE_SESSION_AGE_MS = 24 * 60 * 60 * 1000;
const ABSOLUTE_MAX_SESSION_AGE_MS = 7 * MAX_STALE_SESSION_AGE_MS;
const HEARTBEAT_INTERVAL_MS = 60 * 60 * 1000;

const normalizeFsPath = (fsPath: string) =>
  process.platform === "win32" ? fsPath.toLowerCase() : fsPath;

const isEnoent = (err: unknown): boolean =>
  (err as NodeJS.ErrnoException)?.code === "ENOENT";

const assertNotSymlink = (targetPath: string) => {
  try {
    const stat = fs.lstatSync(targetPath);
    if (stat.isSymbolicLink()) {
      throw new Error(`Refusing symbolic link path: ${targetPath}`);
    }
  } catch (err) {
    if (!isEnoent(err)) {
      throw err;
    }
  }
};

export class TempFileBackend implements VirtualDocumentBackend {
  readonly #baseDir: string;
  readonly #sessionDir: string;
  readonly #normalizedSessionPrefix: string;
  readonly #syncLocks = new Map<string, Promise<void>>();
  readonly #log: VirtualDocumentLogger;
  readonly #startedAt: number;
  #lastHeartbeatAt: number;

  constructor(
    context: vscode.ExtensionContext,
    log: VirtualDocumentLogger = () => {},
  ) {
    this.#log = log;
    const storageRoot =
      context.globalStorageUri?.scheme === "file" &&
      context.globalStorageUri.fsPath
        ? context.globalStorageUri.fsPath
        : path.join(os.tmpdir(), packageJson.name);
    this.#baseDir = path.join(storageRoot, "virtual");

    fs.mkdirSync(this.#baseDir, { recursive: true, mode: 0o700 });
    assertNotSymlink(this.#baseDir);

    this.#sessionDir = fs.mkdtempSync(path.join(this.#baseDir, "session-"));
    try {
      fs.chmodSync(this.#sessionDir, 0o700);
    } catch (err) {
      this.#log(
        `[tempFiles] failed to set permissions on ${this.#sessionDir}: ${err instanceof Error ? err.message : String(err)}`,
      );
    }
    this.#normalizedSessionPrefix = normalizeFsPath(
      this.#sessionDir + path.sep,
    );

    const now = Date.now();
    this.#startedAt = now;
    this.#lastHeartbeatAt = now;
    this.#writeMetadata(now, "wx");
    this.#cleanupStaleSessions();
  }

  #writeMetadata(now: number, flag: "wx" | "w") {
    fs.writeFileSync(
      path.join(this.#sessionDir, SESSION_METADATA_FILE),
      JSON.stringify({
        pid: process.pid,
        startedAt: this.#startedAt,
        lastActiveAt: now,
      }),
      { encoding: "utf8", mode: 0o600, flag },
    );
  }

  #touchHeartbeat() {
    const now = Date.now();
    if (now - this.#lastHeartbeatAt < HEARTBEAT_INTERVAL_MS) {
      return;
    }
    this.#lastHeartbeatAt = now;
    try {
      this.#writeMetadata(now, "w");
    } catch (err) {
      this.#log(
        `[tempFiles] failed to update session heartbeat: ${err instanceof Error ? err.message : String(err)}`,
      );
    }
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
  ): Promise<VirtualDocumentEntry | undefined> {
    this.#touchHeartbeat();
    const hostUriString = hostDocument.uri.toString();
    const hostDir = path.join(this.#sessionDir, getHostDirName(hostUriString));
    const tempPath =
      existing?.tempPath ?? path.join(hostDir, getRegionFileName(region));
    const virtualUri = existing?.virtualUri ?? vscode.Uri.file(tempPath);
    const virtualUriString =
      existing?.virtualUriString ?? virtualUri.toString();

    let mismatch = false;
    let actualContent = region.content;
    await this.#runSerialized(virtualUriString, async () => {
      assertNotSymlink(this.#sessionDir);
      fs.mkdirSync(hostDir, { recursive: true, mode: 0o700 });
      assertNotSymlink(hostDir);
      assertNotSymlink(tempPath);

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
      if (actualContent !== region.content) {
        mismatch = true;
        this.#log(
          `[tempFiles] Virtual document ${virtualUriString} content diverged after sync/save (likely modified by a save participant); skipping forwarding for ${region.key}.`,
        );
      }
    });

    if (mismatch) {
      return undefined;
    }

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
    } catch (err) {
      if (!isEnoent(err)) {
        this.#log(
          `[tempFiles] failed to remove ${entry.tempPath}: ${err instanceof Error ? err.message : String(err)}`,
        );
      }
    }
  }

  releaseHost(hostUriString: string) {
    const hostDir = path.join(this.#sessionDir, getHostDirName(hostUriString));
    try {
      fs.rmSync(hostDir, { recursive: true, force: true });
    } catch (err) {
      if (!isEnoent(err)) {
        this.#log(
          `[tempFiles] failed to release host directory ${hostDir}: ${err instanceof Error ? err.message : String(err)}`,
        );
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
          const stat = fs.lstatSync(fullPath);
          if (stat.isSymbolicLink()) {
            continue;
          }
          let meta;
          try {
            const rawMeta = fs.readFileSync(
              path.join(fullPath, SESSION_METADATA_FILE),
              "utf8",
            );
            meta = parseSessionMetadata(rawMeta);
          } catch (err) {
            if (!isEnoent(err)) {
              this.#log(
                `[tempFiles] failed to read metadata in ${fullPath}: ${err instanceof Error ? err.message : String(err)}`,
              );
            }
            meta = undefined;
          }

          if (
            shouldCleanupSessionDir(
              meta,
              stat.mtimeMs,
              now,
              MAX_STALE_SESSION_AGE_MS,
              undefined,
              ABSOLUTE_MAX_SESSION_AGE_MS,
            )
          ) {
            fs.rmSync(fullPath, { recursive: true, force: true });
          }
        } catch (err) {
          if (!isEnoent(err)) {
            this.#log(
              `[tempFiles] failed to clean stale session ${fullPath}: ${err instanceof Error ? err.message : String(err)}`,
            );
          }
        }
      }
    } catch (err) {
      if (!isEnoent(err)) {
        this.#log(
          `[tempFiles] failed to enumerate virtual session directory ${this.#baseDir}: ${err instanceof Error ? err.message : String(err)}`,
        );
      }
    }
  }

  dispose() {
    try {
      fs.rmSync(this.#sessionDir, { recursive: true, force: true });
    } catch (err) {
      if (!isEnoent(err)) {
        this.#log(
          `[tempFiles] failed to dispose session directory ${this.#sessionDir}: ${err instanceof Error ? err.message : String(err)}`,
        );
      }
    }
  }
}

export const createTempFileBackend = (
  context: vscode.ExtensionContext,
  log: VirtualDocumentLogger,
): VirtualDocumentBackend | undefined => {
  if (context.globalStorageUri?.scheme !== "file") {
    return undefined;
  }
  return new TempFileBackend(context, log);
};
