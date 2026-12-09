import vscode from "vscode";
import packageJson from "@package";
import {
  INCLUDE_CONFIG,
  LANGUAGES,
  LANGUAGE_FEATURES_CONFIG,
  SUB_INCLUDE_CONFIG,
  SUB_VIRTUAL_DOCUMENT_STRATEGY_CONFIG,
  VERSION_STATE,
  VIRTUAL_DOCUMENT_STRATEGY_CONFIG,
  VirtualDocumentStrategy,
} from "./constants";
import { generateFiles } from "./generate";
import { EmbeddedLanguageFeatures } from "./language-features";
import { parseLanguages, parseVirtualDocumentStrategy } from "./utils";
import { VirtualDocumentManager } from "./virtual-documents";

const getConfiguredLanguages = () => {
  const settings = vscode.workspace.getConfiguration(packageJson.name);
  const includeLanguages = settings.get<Record<string, unknown>>(
    SUB_INCLUDE_CONFIG,
    {},
  );
  return { ...LANGUAGES, ...includeLanguages };
};

const getConfiguredStrategy = (): VirtualDocumentStrategy => {
  const settings = vscode.workspace.getConfiguration(packageJson.name);
  return parseVirtualDocumentStrategy(
    settings.get(SUB_VIRTUAL_DOCUMENT_STRATEGY_CONFIG),
  );
};

const updateExtension = (notifyOnReadOnlyFailure: boolean) => {
  const allLanguages = getConfiguredLanguages();
  const result = generateFiles(allLanguages);

  if (result.failed && notifyOnReadOnlyFailure) {
    vscode.window.showWarningMessage(
      "Unable to update generated TextMate grammars because the extension directory is read-only. Language tooling forwarding will still use the updated configuration.",
    );
    return;
  }

  if (result.changed) {
    const message = "Reload window to allow grammar changes to take effect?";
    const items = ["Yes", "No"];
    vscode.window.showInformationMessage(message, ...items).then((item) => {
      if (item === items[0]) {
        vscode.commands.executeCommand("workbench.action.reloadWindow");
      }
    });
  }
};

export const activate = (context: vscode.ExtensionContext) => {
  const currentVersion = packageJson.version;
  const previousVersion = context.globalState.get(VERSION_STATE);

  if (previousVersion !== currentVersion) {
    updateExtension(false);
    context.globalState.update(VERSION_STATE, currentVersion);
  }

  const virtualDocs = new VirtualDocumentManager(
    context,
    parseLanguages(getConfiguredLanguages()),
    getConfiguredStrategy(),
  );
  const languageFeatures = new EmbeddedLanguageFeatures(virtualDocs);

  const configDisposable = vscode.workspace.onDidChangeConfiguration(
    (event) => {
      if (event.affectsConfiguration(INCLUDE_CONFIG)) {
        updateExtension(true);
        virtualDocs.updateLanguages(parseLanguages(getConfiguredLanguages()));
        languageFeatures.reconfigure();
      } else if (event.affectsConfiguration(VIRTUAL_DOCUMENT_STRATEGY_CONFIG)) {
        virtualDocs.setStrategy(getConfiguredStrategy());
        languageFeatures.reconfigure();
      } else if (event.affectsConfiguration(LANGUAGE_FEATURES_CONFIG)) {
        languageFeatures.reconfigure();
      }
    },
  );

  context.subscriptions.push(virtualDocs, languageFeatures, configDisposable);
};

export const deactivate = () => {};
