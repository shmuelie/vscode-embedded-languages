import vscode from "vscode";
import packageJson from "@package";
import {
  INCLUDE_CONFIG,
  LANGUAGES,
  LANGUAGE_FEATURES_CONFIG,
  SUB_INCLUDE_CONFIG,
  SUB_VIRTUAL_DOCUMENT_STRATEGY_CONFIG,
  VIRTUAL_DOCUMENT_STRATEGY_CONFIG,
  VirtualDocumentStrategy,
} from "./constants";
import { EmbeddedLanguageFeatures } from "./language-features";
import { parseLanguages, parseVirtualDocumentStrategy } from "./utils";
import { VirtualDocumentManager } from "./virtual-documents";

const getConfiguredLanguages = () => {
  const settings = vscode.workspace.getConfiguration(packageJson.name);
  const inspected =
    settings.inspect<Record<string, unknown>>(SUB_INCLUDE_CONFIG);
  const includeLanguages =
    inspected?.globalLanguageValue ??
    inspected?.globalValue ??
    settings.get<Record<string, unknown>>(SUB_INCLUDE_CONFIG, {});
  return { ...LANGUAGES, ...includeLanguages };
};

const getConfiguredStrategy = (): VirtualDocumentStrategy => {
  const settings = vscode.workspace.getConfiguration(packageJson.name);
  return parseVirtualDocumentStrategy(
    settings.get(SUB_VIRTUAL_DOCUMENT_STRATEGY_CONFIG),
  );
};

export const activate = (context: vscode.ExtensionContext) => {
  const outputChannel = vscode.window.createOutputChannel(
    packageJson.displayName,
  );
  const virtualDocs = new VirtualDocumentManager(
    context,
    parseLanguages(getConfiguredLanguages()),
    getConfiguredStrategy(),
    outputChannel,
  );
  const languageFeatures = new EmbeddedLanguageFeatures(
    virtualDocs,
    outputChannel,
  );

  const configDisposable = vscode.workspace.onDidChangeConfiguration(
    (event) => {
      let needsReconfigure = false;
      if (event.affectsConfiguration(INCLUDE_CONFIG)) {
        virtualDocs.updateLanguages(parseLanguages(getConfiguredLanguages()));
        needsReconfigure = true;
      }
      if (event.affectsConfiguration(VIRTUAL_DOCUMENT_STRATEGY_CONFIG)) {
        const rawStrategy = vscode.workspace
          .getConfiguration(packageJson.name)
          .get(SUB_VIRTUAL_DOCUMENT_STRATEGY_CONFIG);
        const parsedStrategy = parseVirtualDocumentStrategy(rawStrategy);
        if (
          typeof rawStrategy === "string" &&
          rawStrategy.length > 0 &&
          rawStrategy !== parsedStrategy
        ) {
          outputChannel.appendLine(
            `[config] Unknown virtualDocumentStrategy "${rawStrategy}"; falling back to "${parsedStrategy}".`,
          );
        }
        virtualDocs.setStrategy(parsedStrategy);
        needsReconfigure = true;
      }
      if (event.affectsConfiguration(LANGUAGE_FEATURES_CONFIG)) {
        needsReconfigure = true;
      }
      if (needsReconfigure) {
        languageFeatures.reconfigure();
      }
    },
  );

  context.subscriptions.push(
    outputChannel,
    virtualDocs,
    languageFeatures,
    configDisposable,
  );
};

export const deactivate = () => {};
