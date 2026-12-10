import vscode from "vscode";
import { LANGUAGE_EXTENSIONS } from "./constants";
import { EmbeddedRegion } from "./regions";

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

export type VirtualDocumentLogger = (message: string) => void;

export interface VirtualDocumentBackend extends vscode.Disposable {
  isVirtualUri(uri: vscode.Uri): boolean;
  ensureEntry(
    hostDocument: vscode.TextDocument,
    region: EmbeddedRegion,
    existing?: VirtualDocumentEntry,
  ): Promise<VirtualDocumentEntry | undefined>;
  removeEntry(entry: VirtualDocumentEntry): void;
  releaseHost(hostUriString: string): void;
}

const fnv1a32 = (input: string, seed: number): string => {
  let hash = seed >>> 0;
  for (let i = 0; i < input.length; i++) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash.toString(16).padStart(8, "0");
};

export const getHostDirName = (hostUriString: string): string =>
  `${fnv1a32(hostUriString, 0x811c9dc5)}${fnv1a32(hostUriString, 0x01000193).slice(0, 4)}`;

export const getRegionFileName = (region: EmbeddedRegion): string => {
  const ext = LANGUAGE_EXTENSIONS[region.languageId] ?? "txt";
  return `region-${region.key}.${ext}`;
};
