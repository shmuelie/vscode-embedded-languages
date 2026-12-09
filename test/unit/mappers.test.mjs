import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { describe, it } from "node:test";

const require = createRequire(import.meta.url);
require("ts-node/register/transpile-only");
require("tsconfig-paths/register");

const { LANGUAGES } = require("../../src/constants");
const { parseRegions } = require("../../src/regions");
const { parseLanguages } = require("../../src/utils");
const {
  commandReferencesVirtualUri,
  isAllowedNavigationUri,
  mapCodeActionEditEntries,
  mapCompletionData,
} = require("../../src/mappers");

const parsedLanguages = parseLanguages(LANGUAGES);
const virtualUri = "file:///tmp/region-0-typescript.ts";
const hostUri = "file:///repo/example.yaml";

describe("Language feature mappers", () => {
  it("re-indents multi-line completion text and strips virtual-URI commands", () => {
    const [region] = parseRegions(
      "code: | # ts\n  const x = 1;",
      "yaml",
      parsedLanguages,
    );

    const result = mapCompletionData(
      region,
      0,
      {
        single: {
          start: { line: 0, character: 0 },
          end: { line: 0, character: 5 },
        },
      },
      "if (true) {\n  return $0;\n}",
      [
        {
          range: {
            start: { line: 0, character: 0 },
            end: { line: 0, character: 0 },
          },
          newText: "import x;\n",
        },
      ],
      { arguments: [{ toString: () => virtualUri }] },
      virtualUri,
    );

    assert.deepEqual(result.range.single, {
      start: { line: 1, character: 2 },
      end: { line: 1, character: 7 },
    });
    assert.equal(result.insertText, "if (true) {\n    return $0;\n  }");
    assert.deepEqual(result.additionalTextEdits[0].range, {
      start: { line: 1, character: 2 },
      end: { line: 1, character: 2 },
    });
    assert.equal(result.stripCommand, true);
  });

  it("maps virtual-URI code action edits to host and flags resource/external ops", () => {
    const [region] = parseRegions(
      "code: | # ts\n  const x = 1;",
      "yaml",
      parsedLanguages,
    );

    const ok = mapCodeActionEditEntries(
      [
        {
          uriString: virtualUri,
          edits: [
            {
              range: {
                start: { line: 0, character: 0 },
                end: { line: 0, character: 5 },
              },
              newText: "let",
            },
          ],
        },
      ],
      1,
      region,
      virtualUri,
      hostUri,
    );
    assert.equal(ok.hasUnsupportedOperations, false);
    assert.equal(ok.hostEdits.length, 1);
    assert.deepEqual(ok.hostEdits[0].range, {
      start: { line: 1, character: 2 },
      end: { line: 1, character: 7 },
    });

    const resourceOp = mapCodeActionEditEntries(
      [{ uriString: virtualUri, edits: [] }],
      2,
      region,
      virtualUri,
      hostUri,
    );
    assert.equal(resourceOp.hasUnsupportedOperations, true);

    const externalOp = mapCodeActionEditEntries(
      [
        {
          uriString: "file:///other.ts",
          edits: [
            {
              range: {
                start: { line: 0, character: 0 },
                end: { line: 0, character: 1 },
              },
              newText: "x",
            },
          ],
        },
      ],
      1,
      region,
      virtualUri,
      hostUri,
    );
    assert.equal(externalOp.hasUnsupportedOperations, true);
    assert.equal(externalOp.hostEdits.length, 0);
  });

  it("validates navigation URI schemes and detects virtual-URI command args", () => {
    assert.equal(
      isAllowedNavigationUri(
        { scheme: "embedded-languages", toString: () => virtualUri },
        virtualUri,
      ),
      true,
    );
    assert.equal(
      isAllowedNavigationUri(
        { scheme: "file", toString: () => "file:///a.ts" },
        virtualUri,
      ),
      true,
    );
    assert.equal(
      isAllowedNavigationUri(
        { scheme: "command", toString: () => "command:bad" },
        virtualUri,
      ),
      false,
    );
    assert.equal(
      commandReferencesVirtualUri({ arguments: ["safe"] }, virtualUri),
      false,
    );
    assert.equal(
      commandReferencesVirtualUri(
        { arguments: [{ nested: [virtualUri] }] },
        virtualUri,
      ),
      true,
    );
  });
});
