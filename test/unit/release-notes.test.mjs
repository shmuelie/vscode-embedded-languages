import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  extractChangelogSection,
  parseReleaseTag,
  resolveReleaseNotes,
} from "../../scripts/release-notes.mjs";

describe("Release notes and tag parsing", () => {
  it("parses stable and prerelease semver tags", () => {
    assert.deepEqual(parseReleaseTag("v0.1.0"), {
      tag: "v0.1.0",
      version: "0.1.0",
      prerelease: false,
    });
    assert.deepEqual(parseReleaseTag("v1.2.3-pre.4"), {
      tag: "v1.2.3-pre.4",
      version: "1.2.3",
      prerelease: true,
    });
    assert.throws(() => parseReleaseTag("0.1.0"), /Invalid release tag/);
    assert.throws(() => parseReleaseTag("v1.2"), /Invalid release tag/);
  });

  it("extracts matching CHANGELOG.md section and stops at next heading or links", () => {
    const changelog = [
      "# Change Log",
      "",
      "## [Unreleased]",
      "",
      "- Pending item",
      "",
      "## [0.2.0] - 2026-12-10",
      "",
      "### Added",
      "",
      "- Feature A",
      "- Feature B",
      "",
      "## [0.1.0] - 2026-12-09",
      "",
      "- Initial release",
      "",
      "[0.2.0]: https://example.com/0.2.0",
    ].join("\n");

    assert.equal(
      extractChangelogSection(changelog, "0.2.0"),
      "### Added\n\n- Feature A\n- Feature B",
    );
    assert.equal(
      extractChangelogSection(changelog, "0.1.0"),
      "- Initial release",
    );
    assert.equal(extractChangelogSection(changelog, "9.9.9"), "");
  });

  it("requires changelog notes for stable releases when enforced while allowing prereleases", () => {
    const changelog = "# Change Log\n\n## [Unreleased]\n\n- Pending\n";
    assert.throws(
      () =>
        resolveReleaseNotes({
          tag: "v0.2.0",
          changelog,
          requireChangelogForStable: true,
        }),
      /Missing or empty CHANGELOG\.md section/,
    );

    const pre = resolveReleaseNotes({
      tag: "v0.2.0-pre.1",
      changelog,
      requireChangelogForStable: true,
    });
    assert.equal(pre.prerelease, true);
    assert.equal(pre.hasChangelog, false);
  });
});
