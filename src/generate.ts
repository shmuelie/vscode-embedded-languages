import { HOST_LANGUAGES, HostParserFamily, LANGUAGES } from "./constants";
import {
  InjectionGrammar,
  MarkdownInjectionGrammar,
  YamlInjectionGrammar,
} from "./injection-grammar";
import { Package } from "./package";
import { Languages } from "./constants";
import { parseLanguages } from "./utils";
import { WriteResult } from "./writable";

const GRAMMAR_FACTORIES: Record<
  HostParserFamily,
  (scopeName: string, languages: Languages) => InjectionGrammar
> = {
  yaml: (scopeName, languages) =>
    new YamlInjectionGrammar(scopeName, languages),
  markdown: (scopeName, languages) =>
    new MarkdownInjectionGrammar(scopeName, languages),
};

export const generateFiles = (languages = LANGUAGES): WriteResult => {
  const parsedLanguages = parseLanguages(languages);
  const grammars: InjectionGrammar[] = HOST_LANGUAGES.map((host) =>
    GRAMMAR_FACTORIES[host.parserFamily](host.scopeName, parsedLanguages),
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
