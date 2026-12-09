import vscode from "vscode";
import packageJson from "@package";
import {
  LanguageFeaturesConfig,
  SUB_LANGUAGE_FEATURES_CONFIG,
} from "./constants";
import {
  EmbeddedRegion,
  Range as RegionRange,
  getRegionAtPosition,
  getRegionsInRange,
  hostToVirtual,
  virtualEditToHost,
  virtualRangeToHost,
  virtualToHost,
} from "./regions";
import { HOST_LANGUAGE_IDS } from "./constants";
import {
  CompletionRangeInput,
  MappedSemanticToken,
  SemanticTokenLegendRegistry,
  commandReferencesVirtualUri,
  decodeAndRemapSemanticTokens,
  isAllowedNavigationUri,
  mapCodeActionEditEntries,
  mapCompletionData,
  sortSemanticTokens,
} from "./mappers";
import { parseLanguageFeaturesConfig } from "./utils";
import {
  VirtualDocumentEntry,
  VirtualDocumentManager,
} from "./virtual-documents";

const HOST_SCHEMES = ["file", "untitled"] as const;

const HOST_SELECTOR: vscode.DocumentSelector = HOST_LANGUAGE_IDS.flatMap(
  (language) => HOST_SCHEMES.map((scheme) => ({ language, scheme })),
);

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

const toVscodePos = (pos: { line: number; character: number }) =>
  new vscode.Position(pos.line, pos.character);

const toVscodeRange = (range: RegionRange) =>
  new vscode.Range(toVscodePos(range.start), toVscodePos(range.end));

const toRegionRange = (range: vscode.Range): RegionRange => ({
  start: { line: range.start.line, character: range.start.character },
  end: { line: range.end.line, character: range.end.character },
});

const isHostDocument = (document: vscode.TextDocument) =>
  HOST_LANGUAGE_IDS.includes(document.languageId) &&
  (HOST_SCHEMES as readonly string[]).includes(document.uri.scheme);

export const readLanguageFeaturesConfig = (): LanguageFeaturesConfig => {
  const raw = vscode.workspace
    .getConfiguration(packageJson.name)
    .get(SUB_LANGUAGE_FEATURES_CONFIG);
  return parseLanguageFeaturesConfig(raw);
};

const isLocationLink = (
  item: vscode.Location | vscode.LocationLink,
): item is vscode.LocationLink => "targetUri" in item;

const mapLocation = (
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

const mapLocationOrLink = (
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

const mapCompletionItem = (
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

const mapCodeAction = (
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

const mapInlayHint = (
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

export class EmbeddedLanguageFeatures implements vscode.Disposable {
  readonly #virtualDocs: VirtualDocumentManager;
  readonly #outputChannel: vscode.OutputChannel;
  readonly #diagnosticCollection: vscode.DiagnosticCollection;
  readonly #legendRegistry = new SemanticTokenLegendRegistry();
  readonly #semanticTokensChangedEmitter = new vscode.EventEmitter<void>();
  readonly #syncTimers = new Map<string, ReturnType<typeof setTimeout>>();
  readonly #persistentDisposables: vscode.Disposable[] = [];
  #featureDisposables: vscode.Disposable[] = [];
  #semanticTokenDisposables: vscode.Disposable[] = [];
  #legendRefreshPending = false;
  #config: LanguageFeaturesConfig;

  constructor(
    virtualDocs: VirtualDocumentManager,
    outputChannel: vscode.OutputChannel,
  ) {
    this.#virtualDocs = virtualDocs;
    this.#outputChannel = outputChannel;
    this.#diagnosticCollection = vscode.languages.createDiagnosticCollection(
      packageJson.name,
    );
    this.#config = readLanguageFeaturesConfig();

    this.#persistentDisposables.push(
      this.#diagnosticCollection,
      this.#semanticTokensChangedEmitter,
      vscode.workspace.onDidOpenTextDocument((doc) => {
        if (isHostDocument(doc) && !this.#virtualDocs.isVirtualUri(doc.uri)) {
          this.#scheduleDiagnosticSync(doc);
        }
      }),
      vscode.workspace.onDidChangeTextDocument((event) => {
        const doc = event.document;
        if (this.#virtualDocs.isVirtualUri(doc.uri)) {
          return;
        }
        if (isHostDocument(doc)) {
          this.#scheduleDiagnosticSync(doc);
        }
      }),
      vscode.workspace.onDidCloseTextDocument((doc) => {
        if (this.#virtualDocs.isVirtualUri(doc.uri)) {
          return;
        }
        const key = doc.uri.toString();
        const timer = this.#syncTimers.get(key);
        if (timer) {
          clearTimeout(timer);
          this.#syncTimers.delete(key);
        }
        this.#diagnosticCollection.delete(doc.uri);
      }),
      vscode.languages.onDidChangeDiagnostics((event) => {
        if (!this.#config.enabled || !this.#config.diagnostics) {
          return;
        }
        this.#handleDiagnosticsChange(event.uris);
      }),
    );

    this.reconfigure();
  }

  reconfigure() {
    this.#disposeFeatures();
    this.#disposeSemanticTokenProviders();
    this.#config = readLanguageFeaturesConfig();

    if (!this.#config.enabled) {
      this.#diagnosticCollection.clear();
      return;
    }

    if (!this.#config.diagnostics) {
      this.#diagnosticCollection.clear();
    } else {
      for (const doc of vscode.workspace.textDocuments) {
        if (isHostDocument(doc) && !this.#virtualDocs.isVirtualUri(doc.uri)) {
          this.#scheduleDiagnosticSync(doc);
        }
      }
    }

    if (this.#config.semanticTokens) {
      this.#registerSemanticTokenProviders();
      this.#semanticTokensChangedEmitter.fire();
    }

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
              const resolved = await this.#resolveAtPosition(
                document,
                position,
              );
              if (!resolved || token.isCancellationRequested) {
                return undefined;
              }
              const list = await this.#executeProvider<vscode.CompletionList>(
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
            const resolved = await this.#resolveAtPosition(document, position);
            if (!resolved || token.isCancellationRequested) {
              return undefined;
            }
            const hovers = await this.#executeProvider<vscode.Hover[]>(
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
              const resolved = await this.#resolveAtPosition(
                document,
                position,
              );
              if (!resolved || token.isCancellationRequested) {
                return undefined;
              }
              return this.#executeProvider<vscode.SignatureHelp>(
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
              const resolved = await this.#resolveRange(document, range);
              if (!resolved || token.isCancellationRequested) {
                return undefined;
              }
              const edits = await this.#executeProvider<vscode.TextEdit[]>(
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
            const resolved = await this.#resolveAtPosition(document, position);
            if (!resolved || token.isCancellationRequested) {
              return undefined;
            }
            const results = await this.#executeProvider<
              (vscode.Location | vscode.LocationLink)[]
            >(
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
            const resolved = await this.#resolveAtPosition(document, position);
            if (!resolved || token.isCancellationRequested) {
              return undefined;
            }
            const highlights = await this.#executeProvider<
              vscode.DocumentHighlight[]
            >(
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
            const resolved = await this.#resolveRange(document, range);
            if (!resolved || token.isCancellationRequested) {
              return undefined;
            }
            const actions = await this.#executeProvider<
              (vscode.Command | vscode.CodeAction)[]
            >(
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
              this.#virtualDocs.isVirtualUri(document.uri)
            ) {
              return undefined;
            }
            const regions = getRegionsInRange(
              this.#virtualDocs.getRegions(document),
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
              const entry = await this.#virtualDocs.ensureVirtualDocument(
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

              const hints = await this.#executeProvider<vscode.InlayHint[]>(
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

  async #resolveAtPosition(
    document: vscode.TextDocument,
    position: vscode.Position,
  ): Promise<
    | { entry: VirtualDocumentEntry; virtualPosition: vscode.Position }
    | undefined
  > {
    if (this.#virtualDocs.isVirtualUri(document.uri)) {
      return undefined;
    }

    const regions = this.#virtualDocs.getRegions(document);
    const region = getRegionAtPosition(regions, {
      line: position.line,
      character: position.character,
    });
    if (!region) {
      return undefined;
    }

    const entry = await this.#virtualDocs.ensureVirtualDocument(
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

  async #resolveRange(
    document: vscode.TextDocument,
    range: vscode.Range,
  ): Promise<
    { entry: VirtualDocumentEntry; virtualRange: vscode.Range } | undefined
  > {
    if (this.#virtualDocs.isVirtualUri(document.uri)) {
      return undefined;
    }

    const regions = this.#virtualDocs.getRegions(document);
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

    const entry = await this.#virtualDocs.ensureVirtualDocument(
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

  async #executeProvider<T>(
    feature: string,
    entry: VirtualDocumentEntry,
    command: string,
    ...args: unknown[]
  ): Promise<T | undefined> {
    try {
      return await vscode.commands.executeCommand<T>(command, ...args);
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      this.#outputChannel.appendLine(
        `[${feature}] ${command} failed for ${entry.hostUriString} -> ${entry.virtualUriString} (${entry.region.languageId}): ${message}`,
      );
      return undefined;
    }
  }

  #scheduleDiagnosticSync(document: vscode.TextDocument) {
    if (!this.#config.enabled || !this.#config.diagnostics) {
      return;
    }

    const key = document.uri.toString();
    const existing = this.#syncTimers.get(key);
    if (existing) {
      clearTimeout(existing);
    }

    const timer = setTimeout(async () => {
      this.#syncTimers.delete(key);
      if (
        document.isClosed ||
        !this.#config.enabled ||
        !this.#config.diagnostics
      ) {
        return;
      }
      try {
        const entries = await this.#virtualDocs.syncHostDocument(document);
        this.#refreshHostDiagnostics(document.uri, entries);
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        this.#outputChannel.appendLine(
          `[diagnostics] syncHostDocument failed for ${key}: ${message}`,
        );
        this.#diagnosticCollection.delete(document.uri);
      }
    }, 350);

    this.#syncTimers.set(key, timer);
  }

  #handleDiagnosticsChange(uris: readonly vscode.Uri[]) {
    const affectedHosts = new Map<string, vscode.Uri>();
    for (const uri of uris) {
      const entry = this.#virtualDocs.getEntryByVirtualUri(uri);
      if (entry) {
        affectedHosts.set(entry.hostUriString, entry.hostUri);
      }
    }

    for (const hostUri of affectedHosts.values()) {
      const doc = vscode.workspace.textDocuments.find(
        (d) => d.uri.toString() === hostUri.toString(),
      );
      if (!doc || doc.isClosed) {
        this.#diagnosticCollection.delete(hostUri);
        continue;
      }
      const entries = this.#virtualDocs.getEntriesForHost(hostUri);
      this.#refreshHostDiagnostics(hostUri, entries);
    }
  }

  #refreshHostDiagnostics(
    hostUri: vscode.Uri,
    entries: VirtualDocumentEntry[],
  ) {
    if (entries.length === 0) {
      this.#diagnosticCollection.delete(hostUri);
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

    this.#diagnosticCollection.set(hostUri, mappedDiagnostics);
  }

  #disposeFeatures() {
    for (const disposable of this.#featureDisposables) {
      disposable.dispose();
    }
    this.#featureDisposables = [];
  }

  #disposeSemanticTokenProviders() {
    for (const disposable of this.#semanticTokenDisposables) {
      disposable.dispose();
    }
    this.#semanticTokenDisposables = [];
  }

  #registerSemanticTokenProviders() {
    this.#disposeSemanticTokenProviders();
    const legend = new vscode.SemanticTokensLegend(
      this.#legendRegistry.tokenTypes,
      this.#legendRegistry.tokenModifiers,
    );

    this.#semanticTokenDisposables.push(
      vscode.languages.registerDocumentRangeSemanticTokensProvider(
        HOST_SELECTOR,
        {
          onDidChangeSemanticTokens: this.#semanticTokensChangedEmitter.event,
          provideDocumentRangeSemanticTokens: (document, range, token) =>
            this.#provideSemanticTokens(document, range, legend, token),
        },
        legend,
      ),
      vscode.languages.registerDocumentSemanticTokensProvider(
        HOST_SELECTOR,
        {
          onDidChangeSemanticTokens: this.#semanticTokensChangedEmitter.event,
          provideDocumentSemanticTokens: (document, token) =>
            this.#provideSemanticTokens(document, undefined, legend, token),
        },
        legend,
      ),
    );
  }

  async #provideSemanticTokens(
    document: vscode.TextDocument,
    range: vscode.Range | undefined,
    legend: vscode.SemanticTokensLegend,
    token: vscode.CancellationToken,
  ): Promise<vscode.SemanticTokens | undefined> {
    if (
      token.isCancellationRequested ||
      this.#virtualDocs.isVirtualUri(document.uri)
    ) {
      return undefined;
    }

    const allRegions = this.#virtualDocs.getRegions(document);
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
      if (token.isCancellationRequested) {
        return undefined;
      }

      const entry = await this.#virtualDocs.ensureVirtualDocument(
        document,
        region,
      );
      if (!entry || token.isCancellationRequested) {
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
        sourceLegend = await this.#executeProvider<vscode.SemanticTokensLegend>(
          "semanticTokensLegend",
          entry,
          "vscode.provideDocumentRangeSemanticTokensLegend",
          entry.virtualUri,
          virtualRange,
        );
        if (sourceLegend) {
          sourceTokens = await this.#executeProvider<vscode.SemanticTokens>(
            "semanticTokens",
            entry,
            "vscode.provideDocumentRangeSemanticTokens",
            entry.virtualUri,
            virtualRange,
          );
        }
      }

      if (!sourceLegend || !sourceTokens) {
        sourceLegend = await this.#executeProvider<vscode.SemanticTokensLegend>(
          "semanticTokensLegend",
          entry,
          "vscode.provideDocumentSemanticTokensLegend",
          entry.virtualUri,
        );
        if (sourceLegend) {
          sourceTokens = await this.#executeProvider<vscode.SemanticTokens>(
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
        token.isCancellationRequested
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
        if (this.#config.enabled && this.#config.semanticTokens) {
          this.#registerSemanticTokenProviders();
          this.#semanticTokensChangedEmitter.fire();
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

  dispose() {
    for (const timer of this.#syncTimers.values()) {
      clearTimeout(timer);
    }
    this.#syncTimers.clear();
    this.#disposeFeatures();
    this.#disposeSemanticTokenProviders();
    for (const disposable of this.#persistentDisposables) {
      disposable.dispose();
    }
  }
}
