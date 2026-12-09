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
  reindentInsertedText,
  virtualEditToHost,
  virtualRangeToHost,
  virtualToHost,
} from "./regions";
import { parseLanguageFeaturesConfig } from "./utils";
import {
  VirtualDocumentEntry,
  VirtualDocumentManager,
} from "./virtual-documents";

const HOST_LANGUAGES = ["yaml", "github-actions-workflow", "markdown"] as const;
const HOST_SCHEMES = ["file", "untitled"] as const;

const HOST_SELECTOR: vscode.DocumentSelector = HOST_LANGUAGES.flatMap(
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
  (HOST_LANGUAGES as readonly string[]).includes(document.languageId) &&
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
): vscode.Location => {
  if (loc.uri.toString() !== entry.virtualUriString) {
    return loc;
  }
  return new vscode.Location(
    entry.hostUri,
    toVscodeRange(virtualRangeToHost(entry.region, toRegionRange(loc.range))),
  );
};

const mapLocationOrLink = (
  item: vscode.Location | vscode.LocationLink,
  entry: VirtualDocumentEntry,
): vscode.Location | vscode.LocationLink => {
  if (isLocationLink(item)) {
    const isSelf = item.targetUri.toString() === entry.virtualUriString;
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
): vscode.CompletionItem => {
  let virtualInsertLine = fallbackVirtualLine;

  if (item.range instanceof vscode.Range) {
    virtualInsertLine = item.range.start.line;
    item.range = toVscodeRange(
      virtualRangeToHost(region, toRegionRange(item.range)),
    );
  } else if (item.range) {
    virtualInsertLine = item.range.inserting.start.line;
    item.range = {
      inserting: toVscodeRange(
        virtualRangeToHost(region, toRegionRange(item.range.inserting)),
      ),
      replacing: toVscodeRange(
        virtualRangeToHost(region, toRegionRange(item.range.replacing)),
      ),
    };
  }

  if (typeof item.insertText === "string" && item.insertText.includes("\n")) {
    item.insertText = reindentInsertedText(
      region,
      virtualInsertLine,
      item.insertText,
    );
  } else if (
    item.insertText instanceof vscode.SnippetString &&
    item.insertText.value.includes("\n")
  ) {
    item.insertText = new vscode.SnippetString(
      reindentInsertedText(region, virtualInsertLine, item.insertText.value),
    );
  }

  if (item.additionalTextEdits) {
    item.additionalTextEdits = item.additionalTextEdits.map((edit) => {
      const mapped = virtualEditToHost(region, {
        range: toRegionRange(edit.range),
        newText: edit.newText,
      });
      return new vscode.TextEdit(toVscodeRange(mapped.range), mapped.newText);
    });
  }

  return item;
};

const mapCodeAction = (
  action: vscode.Command | vscode.CodeAction,
  entry: VirtualDocumentEntry,
): vscode.Command | vscode.CodeAction => {
  if (!("title" in action) || !("edit" in action)) {
    return action;
  }

  if (action.edit) {
    const newEdit = new vscode.WorkspaceEdit();
    for (const [uri, edits] of action.edit.entries()) {
      if (uri.toString() === entry.virtualUriString) {
        for (const edit of edits) {
          const mapped = virtualEditToHost(entry.region, {
            range: toRegionRange(edit.range),
            newText: edit.newText,
          });
          newEdit.replace(
            entry.hostUri,
            toVscodeRange(mapped.range),
            mapped.newText,
          );
        }
      } else {
        for (const edit of edits) {
          newEdit.replace(uri, edit.range, edit.newText);
        }
      }
    }
    action.edit = newEdit;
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
      if (!part.location) {
        return part;
      }
      const cloned = new vscode.InlayHintLabelPart(part.value);
      cloned.tooltip = part.tooltip;
      cloned.command = part.command;
      cloned.location = mapLocation(part.location, entry);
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
  readonly #diagnosticCollection: vscode.DiagnosticCollection;
  readonly #syncTimers = new Map<string, ReturnType<typeof setTimeout>>();
  readonly #persistentDisposables: vscode.Disposable[] = [];
  #featureDisposables: vscode.Disposable[] = [];
  #config: LanguageFeaturesConfig;

  constructor(virtualDocs: VirtualDocumentManager) {
    this.#virtualDocs = virtualDocs;
    this.#diagnosticCollection = vscode.languages.createDiagnosticCollection(
      packageJson.name,
    );
    this.#config = readLanguageFeaturesConfig();

    this.#persistentDisposables.push(
      this.#diagnosticCollection,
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
          this.#virtualDocs.invalidateDocument(doc.uri);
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
        this.#virtualDocs.releaseHostDocument(doc.uri);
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
              const list =
                await vscode.commands.executeCommand<vscode.CompletionList>(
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
            const hovers = await vscode.commands.executeCommand<vscode.Hover[]>(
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
              return vscode.commands.executeCommand<vscode.SignatureHelp>(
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
              const edits = await vscode.commands.executeCommand<
                vscode.TextEdit[]
              >(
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
            const results = await vscode.commands.executeCommand<
              (vscode.Location | vscode.LocationLink)[]
            >(
              "vscode.executeDefinitionProvider",
              resolved.entry.virtualUri,
              resolved.virtualPosition,
            );
            if (!results || results.length === 0) {
              return undefined;
            }
            return results.map((loc) =>
              mapLocationOrLink(loc, resolved.entry),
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
            const highlights = await vscode.commands.executeCommand<
              vscode.DocumentHighlight[]
            >(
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
            const actions = await vscode.commands.executeCommand<
              (vscode.Command | vscode.CodeAction)[]
            >(
              "vscode.executeCodeActionProvider",
              resolved.entry.virtualUri,
              resolved.virtualRange,
              context.only?.value,
              20,
            );
            if (!actions || actions.length === 0) {
              return undefined;
            }
            return actions.map((action) =>
              mapCodeAction(action, resolved.entry),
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

              const hints = await vscode.commands.executeCommand<
                vscode.InlayHint[]
              >(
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
      const entries = await this.#virtualDocs.syncHostDocument(document);
      this.#refreshHostDiagnostics(document.uri, entries);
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
          mapped.relatedInformation = diag.relatedInformation.map((info) => {
            const loc = mapLocation(info.location, entry);
            return new vscode.DiagnosticRelatedInformation(loc, info.message);
          });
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

  dispose() {
    for (const timer of this.#syncTimers.values()) {
      clearTimeout(timer);
    }
    this.#syncTimers.clear();
    this.#disposeFeatures();
    for (const disposable of this.#persistentDisposables) {
      disposable.dispose();
    }
  }
}
