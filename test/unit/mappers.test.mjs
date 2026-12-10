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
  SemanticTokenLegendRegistry,
  commandReferencesVirtualUri,
  decodeAndRemapSemanticTokens,
  isAllowedNavigationUri,
  mapCodeActionEditEntries,
  mapCompletionData,
  sortSemanticTokens,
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

    const outOfBoundsHostEdit = mapCodeActionEditEntries(
      [
        {
          uriString: hostUri,
          edits: [
            {
              range: {
                start: { line: 0, character: 0 },
                end: { line: 0, character: 4 },
              },
              newText: "bad",
            },
          ],
        },
      ],
      1,
      region,
      virtualUri,
      hostUri,
    );
    assert.equal(outOfBoundsHostEdit.hasUnsupportedOperations, true);
    assert.equal(outOfBoundsHostEdit.hostEdits.length, 0);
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
        {
          scheme: "embedded-languages",
          toString: () => "embedded-languages://other/region-1-ts.ts",
        },
        virtualUri,
      ),
      false,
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
        { scheme: "vscode-vfs", toString: () => "vscode-vfs://github/a.ts" },
        virtualUri,
      ),
      true,
    );
    assert.equal(
      isAllowedNavigationUri(
        { scheme: "git", toString: () => "git:/a.ts" },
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

  it("expands SemanticTokenLegendRegistry dynamically and caps modifiers at 32", () => {
    const registry = new SemanticTokenLegendRegistry();
    const initialTypes = registry.tokenTypes.length;
    assert.equal(registry.ensureLegend(["variable"], ["readonly"]), false);
    assert.equal(registry.ensureLegend(["customType"], ["customMod"]), true);
    assert.equal(registry.tokenTypes.length, initialTypes + 1);
    assert.equal(registry.getTypeIndex("customType"), initialTypes);

    const overflowMods = Array.from({ length: 40 }, (_, i) => `extraMod${i}`);
    registry.ensureLegend([], overflowMods);
    assert.equal(registry.tokenModifiers.length, 32);
  });

  it("decodes, remaps, filters, and sorts semantic tokens across nested regions", () => {
    const doc = ["```yaml", "run: | # ts", "  const val = 1;", "```"].join(
      "\n",
    );
    const regions = parseRegions(doc, "markdown", parsedLanguages);
    const yamlRegion = regions.find((r) => r.languageId === "yaml");
    const tsRegion = regions.find((r) => r.languageId === "typescript");
    assert.ok(yamlRegion && tsRegion);

    const registry = new SemanticTokenLegendRegistry();
    // Token 1 on virtual line 0 col 6 len 3 ("val"): variable (idx 8) + readonly (bit 2 = 4)
    // Token 2 on virtual line 0 col 12 len 1 ("1"): number (idx 19) + 0
    const tsTokens = decodeAndRemapSemanticTokens(
      [0, 6, 3, 0, 1, 0, 6, 1, 1, 0],
      ["variable", "number"],
      ["readonly"],
      registry,
      tsRegion,
      regions,
    );
    assert.equal(tsTokens.length, 2);
    assert.deepEqual(tsTokens[0], {
      line: 2,
      character: 8,
      length: 3,
      tokenTypeIndex: registry.getTypeIndex("variable"),
      tokenModifiersBitmask: 1 << registry.getModifierIndex("readonly"),
    });
    assert.deepEqual(tsTokens[1], {
      line: 2,
      character: 14,
      length: 1,
      tokenTypeIndex: registry.getTypeIndex("number"),
      tokenModifiersBitmask: 0,
    });

    // Token emitted by outer YAML region on line 2 (which belongs to inner tsRegion) is suppressed
    const yamlTokens = decodeAndRemapSemanticTokens(
      [0, 0, 3, 0, 0, 1, 2, 5, 0, 0],
      ["property"],
      [],
      registry,
      yamlRegion,
      regions,
    );
    assert.equal(yamlTokens.length, 1);
    assert.equal(yamlTokens[0].line, 1);

    const sorted = sortSemanticTokens([...tsTokens, ...yamlTokens]);
    assert.deepEqual(
      sorted.map((t) => [t.line, t.character]),
      [
        [1, 0],
        [2, 8],
        [2, 14],
      ],
    );
  });
});
