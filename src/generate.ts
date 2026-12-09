import { HOST_LANGUAGES, LANGUAGES } from "./constants";
import {
  InjectionGrammar,
  MarkdownInjectionGrammar,
  YamlInjectionGrammar,
} from "./injection-grammar";
import { Package } from "./package";
import { parseLanguages } from "./utils";
import { WriteResult } from "./writable";

export const generateFiles = (languages = LANGUAGES): WriteResult => {
  const parsedLanguages = parseLanguages(languages);
  const grammars: InjectionGrammar[] = HOST_LANGUAGES.map((host) =>
    host.parserFamily === "markdown"
      ? new MarkdownInjectionGrammar(host.scopeName, parsedLanguages)
      : new YamlInjectionGrammar(host.scopeName, parsedLanguages),
  );

  const writables = [new Package(grammars), ...grammars];
  const results = writables.map((writable) => writable.writeWithStatus());

  return {
    changed: results.some((result) => result.changed),
    failed: results.some((result) => result.failed),
  };
};

if (require.main === module) {
  const result = generateFiles();
  if (result.failed) {
    process.exitCode = 1;
  }
}
