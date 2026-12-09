import { LANGUAGES } from "./constants";
import {
  MarkdownInjectionGrammar,
  YamlInjectionGrammar,
} from "./injection-grammar";
import { Package } from "./package";
import { parseLanguages } from "./utils";
import { WriteResult } from "./writable";

export const generateFiles = (languages = LANGUAGES): WriteResult => {
  const parsedLanguages = parseLanguages(languages);
  const grammars = [
    new YamlInjectionGrammar("source.yaml", parsedLanguages),
    new YamlInjectionGrammar("source.github-actions-workflow", parsedLanguages),
    new MarkdownInjectionGrammar("text.html.markdown", parsedLanguages),
  ];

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
