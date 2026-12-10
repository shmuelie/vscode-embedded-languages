import vscode from "vscode";
import {
  VirtualDocumentBackend,
  VirtualDocumentLogger,
} from "./virtual-document-types";

export const createTempFileBackend = (
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  _context: vscode.ExtensionContext,
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  _log: VirtualDocumentLogger,
): VirtualDocumentBackend | undefined => undefined;
