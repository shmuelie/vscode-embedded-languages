import {
  DEFAULT_LANGUAGE_FEATURES_CONFIG,
  DEFAULT_VIRTUAL_DOCUMENT_STRATEGY,
  LanguageFeaturesConfig,
  Languages,
  VirtualDocumentStrategy,
} from "./constants";

export function isObject(value: unknown): value is object {
  return typeof value === "object" && value !== null;
}

export function isString(value: unknown): value is string {
  return typeof value === "string";
}

export function isBoolean(value: unknown): value is boolean {
  return typeof value === "boolean";
}

type Index = string | number | symbol;

function _hasKey<K extends Index>(
  obj: object,
  key: K,
): obj is { [P in K]: unknown } {
  return key in obj;
}

export function hasKey<K extends Index, T>(
  obj: object,
  key: K,
  isType: (value: unknown) => value is T,
): obj is { [P in K]: T } {
  return _hasKey(obj, key) && isType(obj[key]);
}

export function parseLanguages(languages: {
  [key: string]: unknown;
}): Languages {
  const parsedLanguages: Languages = {};
  for (const id in languages) {
    let language = languages[id];
    if (isString(language)) {
      language = { scopeName: language };
    }

    if (isObject(language)) {
      if (!hasKey(language, "scopeName", isString)) {
        continue;
      }

      const name = hasKey(language, "name", isString) ? language.name : id;
      parsedLanguages[id] = {
        name,
        scopeName: language.scopeName,
        stripIndent: hasKey(language, "stripIndent", isBoolean)
          ? language.stripIndent
          : false,
        languageId: hasKey(language, "languageId", isString)
          ? language.languageId
          : name,
      };
    }
  }
  return parsedLanguages;
}

export function parseVirtualDocumentStrategy(
  raw: unknown,
): VirtualDocumentStrategy {
  if (raw === "tempFiles" || raw === "inMemory") {
    return raw;
  }
  return DEFAULT_VIRTUAL_DOCUMENT_STRATEGY;
}

export function parseLanguageFeaturesConfig(
  raw: unknown,
): LanguageFeaturesConfig {
  if (!isObject(raw)) {
    return { ...DEFAULT_LANGUAGE_FEATURES_CONFIG };
  }

  const record = raw as Record<string, unknown>;
  const pick = (key: keyof LanguageFeaturesConfig) =>
    isBoolean(record[key])
      ? (record[key] as boolean)
      : DEFAULT_LANGUAGE_FEATURES_CONFIG[key];

  return {
    enabled: pick("enabled"),
    completion: pick("completion"),
    hover: pick("hover"),
    signatureHelp: pick("signatureHelp"),
    formatting: pick("formatting"),
    navigation: pick("navigation"),
    codeActions: pick("codeActions"),
    inlayHints: pick("inlayHints"),
    semanticTokens: pick("semanticTokens"),
    diagnostics: pick("diagnostics"),
  };
}
