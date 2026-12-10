// @ts-check
import fs from "fs";
import { pathToFileURL } from "url";

const TAG_RE = /^v(\d+\.\d+\.\d+)(?:-([0-9A-Za-z.-]+))?$/;

const escapeRegExp = (value) => value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/**
 * @param {string} tag
 */
export const parseReleaseTag = (tag) => {
  const match = TAG_RE.exec(tag);
  if (!match) {
    throw new Error(
      `Invalid release tag '${tag}'. Expected vX.Y.Z or vX.Y.Z-prerelease.`,
    );
  }
  return {
    tag,
    version: match[1],
    prerelease: Boolean(match[2]),
  };
};

/**
 * @param {string} markdown
 * @param {string} version
 */
export const extractChangelogSection = (markdown, version) => {
  const lines = markdown.split(/\r?\n/);
  const headingRe = new RegExp(
    `^##\\s+\\[${escapeRegExp(version)}\\](?:\\s+-.*)?$`,
    "i",
  );
  const nextSectionRe = /^##\s+\[/;
  const refLinkRe = /^\[[^\]]+\]:\s+/;

  let collecting = false;
  const collected = [];

  for (const line of lines) {
    if (!collecting) {
      if (headingRe.test(line.trim())) {
        collecting = true;
      }
      continue;
    }

    if (nextSectionRe.test(line) || refLinkRe.test(line)) {
      break;
    }
    collected.push(line);
  }

  return collected.join("\n").trim();
};

/**
 * @param {{ tag: string; changelog: string; requireChangelogForStable?: boolean }} options
 */
export const resolveReleaseNotes = ({
  tag,
  changelog,
  requireChangelogForStable = false,
}) => {
  const parsed = parseReleaseTag(tag);
  const notes = extractChangelogSection(changelog, parsed.version);
  const hasChangelog = notes.length > 0;

  if (requireChangelogForStable && !parsed.prerelease && !hasChangelog) {
    throw new Error(
      `Missing or empty CHANGELOG.md section for stable release '${parsed.version}'.`,
    );
  }

  return {
    ...parsed,
    hasChangelog,
    notes,
  };
};

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  const args = process.argv.slice(2);
  const getArg = (flag) => {
    const idx = args.indexOf(flag);
    return idx >= 0 ? args[idx + 1] : undefined;
  };

  const tag = getArg("--tag");
  if (!tag) {
    throw new Error("Missing required --tag argument");
  }
  const outPath = getArg("--out");
  const changelogPath = getArg("--changelog") ?? "CHANGELOG.md";
  const shellMode = args.includes("--shell");
  const requireChangelogForStable = args.includes(
    "--require-changelog-for-stable",
  );

  const changelog = fs.existsSync(changelogPath)
    ? fs.readFileSync(changelogPath, "utf8")
    : "";
  const resolved = resolveReleaseNotes({
    tag,
    changelog,
    requireChangelogForStable,
  });

  if (outPath) {
    fs.writeFileSync(
      outPath,
      resolved.notes ? `${resolved.notes}\n` : "",
      "utf8",
    );
  }

  if (shellMode) {
    process.stdout.write(`tag_version=${resolved.version}\n`);
    process.stdout.write(`prerelease=${resolved.prerelease}\n`);
    process.stdout.write(`has_changelog=${resolved.hasChangelog}\n`);
  } else {
    process.stdout.write(JSON.stringify(resolved) + "\n");
  }
}
