import packageJson from "@package";
import { Languages } from "./constants";
import { Writable } from "./writable";

export const getEmbeddedScopeSuffix = (name: string): string =>
  name.replace(/[^a-zA-Z0-9._-]/g, "-");

export abstract class InjectionGrammar extends Writable {
  abstract readonly embeddedScopeNamePrefix: string;
  readonly scopeName: string;
  readonly injectionScopeName: string;
  readonly languages: Languages;

  constructor(injectionScopeName: string, languages: Languages) {
    super(`./syntaxes/${injectionScopeName}.injection.tmLanguage.json`);
    this.scopeName = `${injectionScopeName}.injection`;
    this.injectionScopeName = injectionScopeName;
    this.languages = languages;
  }
}

export class YamlInjectionGrammar extends InjectionGrammar {
  readonly embeddedScopeNamePrefix = "meta.embedded.inline";

  #getPatterns() {
    const entries = Object.entries(this.languages);
    return [
      {
        begin: `#\\s*${packageJson.name}\\s*$`,
        beginCaptures: {
          0: { name: "entity.name.type.yaml" },
        },
        patterns: [{ include: this.injectionScopeName }],
      },
      ...entries.map(([id, { name, scopeName, stripIndent }]) => ({
        begin: `#\\s*${packageJson.name}\\s*:\\s*${id}\\s*$`,
        beginCaptures: {
          0: { name: "entity.name.type.yaml" },
        },
        patterns: [
          {
            begin: `(?i)(?:(\\|)|(>))([1-9])?([-+])?(.*)\\s*$`,
            beginCaptures: {
              1: { name: "keyword.control.flow.block-scalar.literal.yaml" },
              2: { name: "keyword.control.flow.block-scalar.folded.yaml" },
              3: { name: "constant.numeric.indentation-indicator.yaml" },
              4: { name: "storage.modifier.chomping-indicator.yaml" },
              5: {
                patterns: [
                  { include: `${this.injectionScopeName}#comment` },
                  {
                    match: ".+",
                    name: "invalid.illegal.expected-comment-or-newline.yaml",
                  },
                ],
              },
            },
            end: "^(?=\\S)|(?!\\G)",
            patterns: [
              {
                begin: "(?>^|\\G)([ ]+)(?! )",
                end: "^(?!\\1|\\s*$)",
                while: stripIndent ? "^$|\\1" : undefined,
                name: `${this.embeddedScopeNamePrefix}.${getEmbeddedScopeSuffix(name)}`,
                patterns: [{ include: scopeName }],
              },
            ],
          },
          { include: this.injectionScopeName },
        ],
      })),
      ...entries.map(([id, { name, scopeName, stripIndent }]) => ({
        begin: `(?i)(?:(\\|)|(>))([1-9])?([-+])?\\s+(#\\s*(?:${id})\\s*)$`,
        beginCaptures: {
          1: { name: "keyword.control.flow.block-scalar.literal.yaml" },
          2: { name: "keyword.control.flow.block-scalar.folded.yaml" },
          3: { name: "constant.numeric.indentation-indicator.yaml" },
          4: { name: "storage.modifier.chomping-indicator.yaml" },
          5: { name: "entity.name.type.yaml" },
        },
        end: "^(?=\\S)|(?!\\G)",
        patterns: [
          {
            begin: "(?>^|\\G)([ ]+)(?! )",
            end: "^(?!\\1|\\s*$)",
            while: stripIndent ? "^$|\\1" : undefined,
            name: `${this.embeddedScopeNamePrefix}.${getEmbeddedScopeSuffix(name)}`,
            patterns: [{ include: scopeName }],
          },
        ],
      })),
    ];
  }

  valueOf() {
    return {
      scopeName: this.scopeName,
      injectionSelector: `L:${this.injectionScopeName} -comment -string`,
      patterns: this.#getPatterns(),
    };
  }
}

export class MarkdownInjectionGrammar extends InjectionGrammar {
  readonly embeddedScopeNamePrefix = "meta.embedded.block";

  #getFencedCodeBlockPatterns() {
    const entries = Object.entries(this.languages);
    return entries.map(([id, { name, scopeName }]) => ({
      begin: `(^|\\G)(\\s*)(\`{3,}|~{3,})\\s*((?i:(?:${id})))((?:\\s+|:|,|\\{|\\?)[^\`]*)?$`,
      beginCaptures: {
        3: { name: "punctuation.definition.markdown" },
        4: { name: "fenced_code.block.language.markdown" },
        5: { name: "fenced_code.block.language.attributes.markdown" },
      },
      end: "(^|\\G)(\\2|\\s{0,3})(\\3(?:(?<=`)`*|(?<=~)~*))\\s*$",
      endCaptures: {
        3: { name: "punctuation.definition.markdown" },
      },
      name: "markup.fenced_code.block.markdown",
      contentName: `${this.embeddedScopeNamePrefix}.${getEmbeddedScopeSuffix(name)}`,
      patterns: [{ include: scopeName }],
    }));
  }

  #getDirectivePatterns() {
    const entries = Object.entries(this.languages);
    const quotePrefix = "(?:[ ]{0,3}(?:>[ ]?)+)?";
    return [
      {
        match: `(^|\\G)${quotePrefix}\\s*(<!--\\s*${packageJson.name}\\s*-->)`,
        captures: {
          2: { name: "entity.name.type.markdown" },
        },
      },
      ...entries.map(([id, { name, scopeName }]) => ({
        begin: `(^|\\G)${quotePrefix}\\s*(<!--\\s*${packageJson.name}\\s*:\\s*(?i:${id})\\s*-->)`,
        beginCaptures: {
          2: { name: "entity.name.type.markdown" },
        },
        end: `(?=(?:^|\\G)${quotePrefix}\\s*<!--\\s*${packageJson.name}(?:\\s*:|\\s*-->))`,
        patterns: [
          { include: "#fenced-code-blocks" },
          {
            begin: `(^|\\G)${quotePrefix}(\\s*)(\`{3,}|~{3,})\\s*$`,
            beginCaptures: {
              3: { name: "punctuation.definition.markdown" },
            },
            end: `(^|\\G)${quotePrefix}(\\2|\\s{0,3})(\\3(?:(?<=\`)\`*|(?<=~)~*))\\s*$`,
            endCaptures: {
              3: { name: "punctuation.definition.markdown" },
            },
            name: "markup.fenced_code.block.markdown",
            contentName: `${this.embeddedScopeNamePrefix}.${getEmbeddedScopeSuffix(name)}`,
            patterns: [{ include: scopeName }],
          },
          {
            begin: `(^|\\G)${quotePrefix}([ ]{4}|\\t)`,
            while: `(^|\\G)${quotePrefix}([ ]{4}|\\t|[ \\t]*$)`,
            name: "markup.raw.block.markdown",
            contentName: `${this.embeddedScopeNamePrefix}.${getEmbeddedScopeSuffix(name)}`,
            patterns: [{ include: scopeName }],
          },
          { include: this.injectionScopeName },
        ],
      })),
    ];
  }

  valueOf() {
    const exclusions =
      "-markup.fenced_code.block.markdown -markup.raw.block.markdown -markup.inline.raw -comment.block.html";
    return {
      scopeName: this.scopeName,
      injectionSelector: `L:${this.injectionScopeName} ${exclusions}, L:meta.embedded.block.markdown ${exclusions}`,
      patterns: [
        { include: "#fenced-code-blocks" },
        ...this.#getDirectivePatterns(),
      ],
      repository: {
        "fenced-code-blocks": {
          patterns: this.#getFencedCodeBlockPatterns(),
        },
      },
    };
  }
}
