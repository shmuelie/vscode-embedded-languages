import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { describe, it } from "node:test";

const require = createRequire(import.meta.url);
require("ts-node/register/transpile-only");
require("tsconfig-paths/register");

const { LANGUAGES } = require("../../src/constants");
const { parseLanguages } = require("../../src/utils");
const {
  getRegionAtPosition,
  getRegionsInRange,
  hostToVirtual,
  parseRegions,
  reindentInsertedText,
  validateLanguagePatterns,
  virtualEditToHost,
  virtualRangeToHost,
  virtualToHost,
} = require("../../src/regions");

const parsedLanguages = parseLanguages(LANGUAGES);

describe("YAML embedded regions", () => {
  it("detects inline block-scalar languages and strips base indentation", () => {
    const doc = [
      "name: test",
      "script: | # python",
      "  def greet():",
      "    return 'hi'",
      "other: value",
    ].join("\n");

    const regions = parseRegions(doc, "yaml", parsedLanguages);
    assert.equal(regions.length, 1);
    assert.equal(regions[0].languageId, "python");
    assert.equal(regions[0].key, "0-python");
    assert.equal(regions[0].startLine, 2);
    assert.equal(regions[0].endLine, 3);
    assert.equal(regions[0].content, "def greet():\n  return 'hi'");
    assert.deepEqual(regions[0].prefixes, ["  ", "  "]);
  });

  it("handles directive start, inline override, and stop comments", () => {
    const doc = [
      "# embedded-languages: python",
      "a: |",
      "  print(1)",
      "b: | # js",
      "  console.log(2);",
      "# embedded-languages",
      "c: |",
      "  plain text",
    ].join("\n");

    const regions = parseRegions(
      doc,
      "github-actions-workflow",
      parsedLanguages,
    );
    assert.equal(regions.length, 2);
    assert.equal(regions[0].languageId, "python");
    assert.equal(regions[0].key, "0-python");
    assert.equal(regions[0].startLine, 2);
    assert.equal(regions[1].languageId, "javascript");
    assert.equal(regions[1].key, "0-javascript");
    assert.equal(regions[1].startLine, 4);
  });

  it("does not match legacy yaml-embedded-languages directives", () => {
    const doc = [
      "# yaml-embedded-languages: python",
      "a: |",
      "  print(1)",
    ].join("\n");

    const regions = parseRegions(doc, "yaml", parsedLanguages);
    assert.equal(regions.length, 0);
  });

  it("assigns stable ordinal keys when lines are inserted above a block", () => {
    const docA = ["script: | # python", "  print(1)"].join("\n");
    const docB = ["", "", "script: | # python", "  print(1)"].join("\n");

    const [regionA] = parseRegions(docA, "yaml", parsedLanguages);
    const [regionB] = parseRegions(docB, "yaml", parsedLanguages);
    assert.equal(regionA.key, "0-python");
    assert.equal(regionB.key, "0-python");
    assert.equal(regionA.startLine, 1);
    assert.equal(regionB.startLine, 3);
  });

  it("computes explicit indentation relative to sequence entry markers", () => {
    const doc = [
      "- |2 # python",
      "    def greet():",
      "      return 1",
      "- - |2 # js",
      "      const x = 1;",
    ].join("\n");

    const regions = parseRegions(doc, "yaml", parsedLanguages);
    assert.equal(regions.length, 2);
    assert.equal(regions[0].languageId, "python");
    assert.equal(regions[0].content, "def greet():\n  return 1");
    assert.deepEqual(regions[0].prefixes, ["    ", "    "]);
    assert.equal(regions[1].languageId, "javascript");
    assert.equal(regions[1].content, "const x = 1;");
    assert.deepEqual(regions[1].prefixes, ["      "]);
  });
});

describe("Markdown embedded regions", () => {
  it("detects fenced code blocks with attributes, tilde fences, and special ids", () => {
    const doc = [
      "# Title",
      "",
      '~~~ts title="demo"',
      "const x: number = 1;",
      "~~~",
      "",
      "```c++",
      "int main() { return 0; }",
      "```",
      "",
      "```c",
      "int c = 1;",
      "```",
    ].join("\n");

    const regions = parseRegions(doc, "markdown", parsedLanguages);
    assert.equal(regions.length, 3);
    assert.equal(regions[0].languageId, "typescript");
    assert.equal(regions[0].content, "const x: number = 1;");
    assert.equal(regions[1].languageId, "cpp");
    assert.equal(regions[2].languageId, "c");
  });

  it("handles Markdown HTML comment directives for unlabeled and indented blocks", () => {
    const doc = [
      "<!-- embedded-languages: python -->",
      "",
      "```",
      "print(1)",
      "```",
      "",
      "    def f():",
      "        return 2",
      "",
      "```js",
      "console.log(3);",
      "```",
      "",
      "<!-- embedded-languages -->",
      "",
      "```",
      "plain",
      "```",
      "",
      "    plain",
    ].join("\n");

    const regions = parseRegions(doc, "markdown", parsedLanguages);
    assert.equal(regions.length, 3);
    assert.equal(regions[0].languageId, "python");
    assert.equal(regions[0].key, "0-python");
    assert.equal(regions[0].content, "print(1)");
    assert.equal(regions[1].languageId, "python");
    assert.equal(regions[1].key, "1-python");
    assert.equal(regions[1].content, "def f():\n    return 2");
    assert.equal(regions[2].languageId, "javascript");
    assert.equal(regions[2].content, "console.log(3);");
  });

  it("strips blockquote prefixes and resolves nested YAML-in-Markdown regions", () => {
    const doc = [
      "> ```sql",
      "> SELECT 1;",
      "> ```",
      "",
      "```yaml",
      "run: | # python",
      "  print('nested')",
      "```",
    ].join("\n");

    const regions = parseRegions(doc, "markdown", parsedLanguages);
    assert.equal(regions.length, 3);
    assert.equal(regions[0].languageId, "sql");
    assert.equal(regions[0].content, "SELECT 1;");
    assert.deepEqual(regions[0].prefixes, ["> "]);

    const inner = getRegionAtPosition(regions, { line: 6, character: 4 });
    assert.ok(inner);
    assert.equal(inner.languageId, "python");
    assert.equal(inner.content, "print('nested')");

    const overlapping = getRegionsInRange(regions, {
      start: { line: 0, character: 0 },
      end: { line: 2, character: 0 },
    });
    assert.equal(overlapping.length, 1);
    assert.equal(overlapping[0].languageId, "sql");
  });

  it("parses YAML frontmatter embedded regions", () => {
    const doc = [
      "---",
      "script: | # js",
      "  const a = 1;",
      "---",
      "",
      "# Body",
    ].join("\n");

    const regions = parseRegions(doc, "markdown", parsedLanguages);
    assert.equal(regions.length, 1);
    assert.equal(regions[0].languageId, "javascript");
    assert.equal(regions[0].startLine, 2);
    assert.equal(regions[0].content, "const a = 1;");
  });
});

describe("Coordinate mapping and re-indentation", () => {
  it("maps positions, ranges, and multi-line formatting edits accurately", () => {
    const doc = ["data: | # json", '  {"a":1,', '  "b":2}'].join("\n");

    const [region] = parseRegions(doc, "yaml", parsedLanguages);
    assert.deepEqual(hostToVirtual(region, { line: 1, character: 4 }), {
      line: 0,
      character: 2,
    });
    assert.deepEqual(virtualToHost(region, { line: 1, character: 3 }), {
      line: 2,
      character: 5,
    });
    assert.deepEqual(
      virtualRangeToHost(region, {
        start: { line: 0, character: 0 },
        end: { line: 1, character: 6 },
      }),
      {
        start: { line: 1, character: 2 },
        end: { line: 2, character: 8 },
      },
    );

    const mappedEdit = virtualEditToHost(region, {
      range: {
        start: { line: 0, character: 0 },
        end: { line: 1, character: 6 },
      },
      newText: '{\n  "a": 1,\n  "b": 2\n}',
    });
    assert.deepEqual(mappedEdit.range, {
      start: { line: 1, character: 2 },
      end: { line: 2, character: 8 },
    });
    assert.equal(mappedEdit.newText, '{\n    "a": 1,\n    "b": 2\n  }');
  });

  it("preserves CRLF host line endings and reindents multi-line completion text", () => {
    const doc = ["script: | # ts", "  const x = 1;"].join("\r\n");
    const [region] = parseRegions(doc, "yaml", parsedLanguages);
    assert.equal(region.eol, "\r\n");

    const indented = reindentInsertedText(
      region,
      0,
      "function demo() {\n  return 42;\n}",
    );
    assert.equal(indented, "function demo() {\r\n    return 42;\r\n  }");
  });
});

describe("Parser safety and pathological inputs", () => {
  it("ignores unsafe nested-quantifier and alternating custom language patterns", () => {
    const unsafeLanguages = parseLanguages({
      "(a+)+": "source.unsafe",
      "(a|aa)+": "source.alt",
      "(?=look)a": "source.look",
      safe: "source.safe",
    });

    const warnings = validateLanguagePatterns(unsafeLanguages);
    assert.deepEqual(
      warnings.map((w) => w.id),
      ["(a+)+", "(a|aa)+", "(?=look)a"],
    );

    const doc = [
      "a: | # aaaaaaaaaaaaaaaaaaaaaaaaaaaaa!",
      "  hello",
      "b: | # safe",
      "  ok",
    ].join("\n");

    const regions = parseRegions(doc, "yaml", unsafeLanguages);
    assert.equal(regions.length, 1);
    assert.equal(regions[0].languageId, "safe");
  });

  it("handles long malformed YAML headers and unclosed Markdown comments in linear time", () => {
    const longYaml = `${"- ".repeat(5000)}key: not-a-scalar`;
    const longMd = `<!-- embedded-languages: ${" ".repeat(10000)}python`;

    assert.equal(parseRegions(longYaml, "yaml", parsedLanguages).length, 0);
    assert.equal(parseRegions(longMd, "markdown", parsedLanguages).length, 0);
  });
});
