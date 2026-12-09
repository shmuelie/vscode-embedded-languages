import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { describe, it } from "node:test";

const require = createRequire(import.meta.url);
require("ts-node/register/transpile-only");
require("tsconfig-paths/register");

const {
  DEFAULT_LANGUAGE_FEATURES_CONFIG,
  DEFAULT_VIRTUAL_DOCUMENT_STRATEGY,
} = require("../../src/constants");
const {
  parseLanguageFeaturesConfig,
  parseLanguages,
  parseVirtualDocumentStrategy,
} = require("../../src/utils");

describe("Config and language utilities", () => {
  it("parses string and object language entries with defaults", () => {
    const parsed = parseLanguages({
      py: "source.python",
      custom: {
        name: "custom-lang",
        scopeName: "source.custom",
        stripIndent: true,
        languageId: "custom-id",
      },
      invalid: {
        name: "missing-scope",
      },
    });

    assert.deepEqual(parsed.py, {
      name: "py",
      scopeName: "source.python",
      stripIndent: false,
      languageId: "py",
    });
    assert.deepEqual(parsed.custom, {
      name: "custom-lang",
      scopeName: "source.custom",
      stripIndent: true,
      languageId: "custom-id",
    });
    assert.equal(parsed.invalid, undefined);
  });

  it("parses virtualDocumentStrategy safely", () => {
    assert.equal(parseVirtualDocumentStrategy("tempFiles"), "tempFiles");
    assert.equal(parseVirtualDocumentStrategy("inMemory"), "inMemory");
    assert.equal(
      parseVirtualDocumentStrategy("invalid"),
      DEFAULT_VIRTUAL_DOCUMENT_STRATEGY,
    );
    assert.equal(
      parseVirtualDocumentStrategy(undefined),
      DEFAULT_VIRTUAL_DOCUMENT_STRATEGY,
    );
  });

  it("parses languageFeatures config with boolean overrides", () => {
    assert.deepEqual(
      parseLanguageFeaturesConfig(null),
      DEFAULT_LANGUAGE_FEATURES_CONFIG,
    );
    assert.deepEqual(
      parseLanguageFeaturesConfig({
        inlayHints: false,
        semanticTokens: false,
        hover: false,
        completion: "invalid",
      }),
      {
        ...DEFAULT_LANGUAGE_FEATURES_CONFIG,
        inlayHints: false,
        semanticTokens: false,
        hover: false,
      },
    );
  });
});
