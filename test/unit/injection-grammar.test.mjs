import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { describe, it } from "node:test";

const require = createRequire(import.meta.url);
require("ts-node/register/transpile-only");
require("tsconfig-paths/register");

const { LANGUAGES } = require("../../src/constants");
const {
  MarkdownInjectionGrammar,
  YamlInjectionGrammar,
} = require("../../src/injection-grammar");
const { Package } = require("../../src/package");
const { parseLanguages } = require("../../src/utils");

const parsedLanguages = parseLanguages(LANGUAGES);

describe("Injection grammar generation", () => {
  it("generates YAML and Markdown grammars using embedded-languages directives", () => {
    const yamlGrammar = new YamlInjectionGrammar(
      "source.yaml",
      parsedLanguages,
    );
    const mdGrammar = new MarkdownInjectionGrammar(
      "text.html.markdown",
      parsedLanguages,
    );

    const yamlObj = yamlGrammar.valueOf();
    const mdObj = mdGrammar.valueOf();

    assert.equal(yamlObj.scopeName, "source.yaml.injection");
    assert.equal(yamlObj.patterns[0].begin, "#\\s*embedded-languages\\s*$");
    assert.equal(mdObj.scopeName, "text.html.markdown.injection");
    assert.ok(
      mdObj.injectionSelector.includes("L:meta.embedded.block.markdown"),
    );
    assert.equal(
      mdObj.patterns[1].match,
      "(^|\\G)(?:[ ]{0,3}(?:>[ ]?)+)?\\s*(<!--\\s*embedded-languages\\s*-->)",
    );
    assert.ok(mdObj.patterns[1].captures[2]);

    const fencedPattern = mdObj.repository["fenced-code-blocks"].patterns[0];
    assert.ok(fencedPattern.end.includes("(?<=`)`*"));
    assert.ok(fencedPattern.end.includes("(?<=~)~*"));
  });

  it("builds package.json grammars with embeddedLanguages mappings", () => {
    const grammars = [
      new YamlInjectionGrammar("source.yaml", parsedLanguages),
      new YamlInjectionGrammar(
        "source.github-actions-workflow",
        parsedLanguages,
      ),
      new MarkdownInjectionGrammar("text.html.markdown", parsedLanguages),
    ];

    const pkg = new Package(grammars).valueOf();
    assert.equal(pkg.contributes.grammars.length, 3);
    assert.equal(
      pkg.contributes.grammars[0].embeddedLanguages[
        "meta.embedded.inline.typescript"
      ],
      "typescript",
    );
    assert.equal(
      pkg.contributes.grammars[2].embeddedLanguages["meta.embedded.block.cpp"],
      "cpp",
    );
    assert.equal(
      pkg.contributes.grammars[0].embeddedLanguages[
        "meta.embedded.inline.c\\+\\+"
      ],
      undefined,
    );
  });
});
