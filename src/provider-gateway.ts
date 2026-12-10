import vscode from "vscode";
import { HOST_LANGUAGE_IDS, VirtualDocumentStrategy } from "./constants";
import {
  CompletionRangeInput,
  commandReferencesVirtualUri,
  isAllowedNavigationUri,
  mapCodeActionEditEntries,
  mapCompletionData,
} from "./mappers";
import {
  EmbeddedRegion,
  Range as RegionRange,
  getRegionAtPosition,
  hostToVirtual,
  virtualEditToHost,
  virtualRangeToHost,
  virtualToHost,
} from "./regions";
import { VirtualDocumentEntry } from "./virtual-document-types";

export const HOST_SCHEMES = [
  "file",
  "untitled",
  "vscode-vfs",
  "vscode-remote",
] as const;

export const HOST_SELECTOR: vscode.DocumentSelector = HOST_LANGUAGE_IDS.flatMap(
  (language) => HOST_SCHEMES.map((scheme) => ({ language, scheme })),
);

export const isHostDocument = (document: vscode.TextDocument): boolean =>
  HOST_LANGUAGE_IDS.includes(document.languageId) &&
  (HOST_SCHEMES as readonly string[]).includes(document.uri.scheme);

export const toVscodePos = (pos: { line: number; character: number }) =>
  new vscode.Position(pos.line, pos.character);

export const toVscodeRange = (range: RegionRange) =>
  new vscode.Range(toVscodePos(range.start), toVscodePos(range.end));

export const toRegionRange = (range: vscode.Range): RegionRange => ({
  start: { line: range.start.line, character: range.start.character },
  end: { line: range.end.line, character: range.end.character },
});

export interface VirtualDocumentResolver {
  readonly strategy: VirtualDocumentStrategy;
  isVirtualUri(uri: vscode.Uri): boolean;
  getRegions(document: vscode.TextDocument): EmbeddedRegion[];
  ensureVirtualDocument(
    hostDocument: vscode.TextDocument,
    region: EmbeddedRegion,
  ): Promise<VirtualDocumentEntry | undefined>;
  syncHostDocument(
    hostDocument: vscode.TextDocument,
  ): Promise<VirtualDocumentEntry[]>;
  getEntryByVirtualUri(
    virtualUri: vscode.Uri,
  ): VirtualDocumentEntry | undefined;
  getEntriesForHost(hostUri: vscode.Uri): VirtualDocumentEntry[];
}

export interface ProviderCommandResultMap {
  "vscode.executeCompletionItemProvider": vscode.CompletionList;
  "vscode.executeHoverProvider": vscode.Hover[];
  "vscode.executeSignatureHelpProvider": vscode.SignatureHelp;
  "vscode.executeFormatRangeProvider": vscode.TextEdit[];
  "vscode.executeDefinitionProvider": (vscode.Location | vscode.LocationLink)[];
  "vscode.executeDocumentHighlights": vscode.DocumentHighlight[];
  "vscode.executeCodeActionProvider": (vscode.Command | vscode.CodeAction)[];
  "vscode.executeInlayHintProvider": vscode.InlayHint[];
  "vscode.provideDocumentRangeSemanticTokensLegend": vscode.SemanticTokensLegend;
  "vscode.provideDocumentRangeSemanticTokens": vscode.SemanticTokens;
  "vscode.provideDocumentSemanticTokensLegend": vscode.SemanticTokensLegend;
  "vscode.provideDocumentSemanticTokens": vscode.SemanticTokens;
}

export type ProviderCommandName = keyof ProviderCommandResultMap;

const isLocationLink = (
  item: vscode.Location | vscode.LocationLink,
): item is vscode.LocationLink => "targetUri" in item;

export const mapLocation = (
  loc: vscode.Location,
  entry: VirtualDocumentEntry,
): vscode.Location | undefined => {
  if (loc.uri.toString() === entry.virtualUriString) {
    return new vscode.Location(
      entry.hostUri,
      toVscodeRange(virtualRangeToHost(entry.region, toRegionRange(loc.range))),
    );
  }
  if (!isAllowedNavigationUri(loc.uri, entry.virtualUriString)) {
    return undefined;
  }
  return loc;
};

export const mapLocationOrLink = (
  item: vscode.Location | vscode.LocationLink,
  entry: VirtualDocumentEntry,
): vscode.Location | vscode.LocationLink | undefined => {
  if (isLocationLink(item)) {
    const isSelf = item.targetUri.toString() === entry.virtualUriString;
    if (
      !isSelf &&
      !isAllowedNavigationUri(item.targetUri, entry.virtualUriString)
    ) {
      return undefined;
    }
    return {
      originSelectionRange: item.originSelectionRange
        ? toVscodeRange(
            virtualRangeToHost(
              entry.region,
              toRegionRange(item.originSelectionRange),
            ),
          )
        : undefined,
      targetUri: isSelf ? entry.hostUri : item.targetUri,
      targetRange: isSelf
        ? toVscodeRange(
            virtualRangeToHost(entry.region, toRegionRange(item.targetRange)),
          )
        : item.targetRange,
      targetSelectionRange:
        isSelf && item.targetSelectionRange
          ? toVscodeRange(
              virtualRangeToHost(
                entry.region,
                toRegionRange(item.targetSelectionRange),
              ),
            )
          : item.targetSelectionRange,
    };
  }

  return mapLocation(item, entry);
};

export const mapCompletionItem = (
  item: vscode.CompletionItem,
  region: EmbeddedRegion,
  fallbackVirtualLine: number,
  virtualUriString: string,
): vscode.CompletionItem => {
  let rangeInput: CompletionRangeInput | undefined;
  if (item.range instanceof vscode.Range) {
    rangeInput = { single: toRegionRange(item.range) };
  } else if (item.range) {
    rangeInput = {
      inserting: toRegionRange(item.range.inserting),
      replacing: toRegionRange(item.range.replacing),
    };
  }

  const rawInsertText =
    typeof item.insertText === "string"
      ? item.insertText
      : item.insertText instanceof vscode.SnippetString
        ? item.insertText.value
        : undefined;

  const rawAdditional = item.additionalTextEdits?.map((edit) => ({
    range: toRegionRange(edit.range),
    newText: edit.newText,
  }));

  const mapped = mapCompletionData(
    region,
    fallbackVirtualLine,
    rangeInput,
    rawInsertText,
    rawAdditional,
    item.command,
    virtualUriString,
  );

  if (mapped.range?.single) {
    item.range = toVscodeRange(mapped.range.single);
  } else if (mapped.range?.inserting && mapped.range?.replacing) {
    item.range = {
      inserting: toVscodeRange(mapped.range.inserting),
      replacing: toVscodeRange(mapped.range.replacing),
    };
  }

  if (mapped.insertText !== undefined) {
    if (typeof item.insertText === "string") {
      item.insertText = mapped.insertText;
    } else if (item.insertText instanceof vscode.SnippetString) {
      item.insertText = new vscode.SnippetString(mapped.insertText);
    }
  }

  if (mapped.additionalTextEdits) {
    item.additionalTextEdits = mapped.additionalTextEdits.map(
      (edit) => new vscode.TextEdit(toVscodeRange(edit.range), edit.newText),
    );
  }

  if (mapped.stripCommand) {
    item.command = undefined;
  }

  return item;
};

const isVscodeCommand = (
  action: vscode.Command | vscode.CodeAction,
): action is vscode.Command => typeof action.command === "string";

export const mapCodeAction = (
  action: vscode.Command | vscode.CodeAction,
  entry: VirtualDocumentEntry,
): vscode.Command | vscode.CodeAction | undefined => {
  if (isVscodeCommand(action)) {
    return commandReferencesVirtualUri(action, entry.virtualUriString)
      ? undefined
      : action;
  }

  if (action.edit) {
    const entries = action.edit.entries().map(([uri, edits]) => ({
      uriString: uri.toString(),
      edits: edits.map((edit) => ({
        range: toRegionRange(edit.range),
        newText: edit.newText,
      })),
    }));
    const mapped = mapCodeActionEditEntries(
      entries,
      action.edit.size,
      entry.region,
      entry.virtualUriString,
      entry.hostUriString,
    );
    if (mapped.hasUnsupportedOperations || mapped.hostEdits.length === 0) {
      return undefined;
    }
    const newEdit = new vscode.WorkspaceEdit();
    for (const edit of mapped.hostEdits) {
      newEdit.replace(entry.hostUri, toVscodeRange(edit.range), edit.newText);
    }
    action.edit = newEdit;
  }

  if (
    action.command &&
    commandReferencesVirtualUri(action.command, entry.virtualUriString)
  ) {
    if (!action.edit) {
      return undefined;
    }
    action.command = undefined;
  }

  return action;
};

export const mapInlayHint = (
  hint: vscode.InlayHint,
  entry: VirtualDocumentEntry,
): vscode.InlayHint => {
  const hostPos = toVscodePos(
    virtualToHost(entry.region, {
      line: hint.position.line,
      character: hint.position.character,
    }),
  );

  let mappedLabel = hint.label;
  if (Array.isArray(hint.label)) {
    mappedLabel = hint.label.map((part) => {
      const cloned = new vscode.InlayHintLabelPart(part.value);
      cloned.tooltip = part.tooltip;
      if (
        part.command &&
        !commandReferencesVirtualUri(part.command, entry.virtualUriString)
      ) {
        cloned.command = part.command;
      }
      if (part.location) {
        cloned.location = mapLocation(part.location, entry);
      }
      return cloned;
    });
  }

  const mapped = new vscode.InlayHint(hostPos, mappedLabel, hint.kind);
  mapped.tooltip = hint.tooltip;
  mapped.paddingLeft = hint.paddingLeft;
  mapped.paddingRight = hint.paddingRight;
  if (hint.textEdits) {
    mapped.textEdits = hint.textEdits.map((edit) => {
      const mappedEdit = virtualEditToHost(entry.region, {
        range: toRegionRange(edit.range),
        newText: edit.newText,
      });
      return new vscode.TextEdit(
        toVscodeRange(mappedEdit.range),
        mappedEdit.newText,
      );
    });
  }
  return mapped;
};

export class ProviderGateway {
  readonly #resolver: VirtualDocumentResolver;
  readonly #outputChannel: vscode.OutputChannel;

  constructor(
    resolver: VirtualDocumentResolver,
    outputChannel: vscode.OutputChannel,
  ) {
    this.#resolver = resolver;
    this.#outputChannel = outputChannel;
  }

  async ensureVirtualDocumentSafe(
    feature: string,
    document: vscode.TextDocument,
    region: EmbeddedRegion,
  ): Promise<VirtualDocumentEntry | undefined> {
    try {
      return await this.#resolver.ensureVirtualDocument(document, region);
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      const stack = err instanceof Error && err.stack ? `\n${err.stack}` : "";
      this.#outputChannel.appendLine(
        `[${feature}] ensureVirtualDocument failed for ${document.uri.toString()} (lang=${region.languageId}, region=${region.key}, strategy=${this.#resolver.strategy}): ${message}${stack}`,
      );
      return undefined;
    }
  }

  async resolveAtPosition(
    feature: string,
    document: vscode.TextDocument,
    position: vscode.Position,
  ): Promise<
    | { entry: VirtualDocumentEntry; virtualPosition: vscode.Position }
    | undefined
  > {
    if (this.#resolver.isVirtualUri(document.uri)) {
      return undefined;
    }

    const regions = this.#resolver.getRegions(document);
    const region = getRegionAtPosition(regions, {
      line: position.line,
      character: position.character,
    });
    if (!region) {
      return undefined;
    }

    const entry = await this.ensureVirtualDocumentSafe(
      feature,
      document,
      region,
    );
    if (!entry) {
      return undefined;
    }

    return {
      entry,
      virtualPosition: toVscodePos(
        hostToVirtual(region, {
          line: position.line,
          character: position.character,
        }),
      ),
    };
  }

  async resolveRange(
    feature: string,
    document: vscode.TextDocument,
    range: vscode.Range,
  ): Promise<
    { entry: VirtualDocumentEntry; virtualRange: vscode.Range } | undefined
  > {
    if (this.#resolver.isVirtualUri(document.uri)) {
      return undefined;
    }

    const regions = this.#resolver.getRegions(document);
    const region = getRegionAtPosition(regions, {
      line: range.start.line,
      character: range.start.character,
    });
    if (
      !region ||
      range.end.line < region.startLine ||
      range.end.line > region.endLine
    ) {
      return undefined;
    }

    const entry = await this.ensureVirtualDocumentSafe(
      feature,
      document,
      region,
    );
    if (!entry) {
      return undefined;
    }

    return {
      entry,
      virtualRange: new vscode.Range(
        toVscodePos(
          hostToVirtual(region, {
            line: range.start.line,
            character: range.start.character,
          }),
        ),
        toVscodePos(
          hostToVirtual(region, {
            line: range.end.line,
            character: range.end.character,
          }),
        ),
      ),
    };
  }

  async execute<K extends ProviderCommandName>(
    feature: string,
    entry: VirtualDocumentEntry,
    command: K,
    ...args: unknown[]
  ): Promise<ProviderCommandResultMap[K] | undefined> {
    try {
      return await vscode.commands.executeCommand<ProviderCommandResultMap[K]>(
        command,
        ...args,
      );
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      this.#outputChannel.appendLine(
        `[${feature}] ${command} failed for ${entry.hostUriString} -> ${entry.virtualUriString} (${entry.region.languageId}): ${message}`,
      );
      return undefined;
    }
  }
}
