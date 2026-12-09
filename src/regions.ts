import packageJson from "@package";
import { Languages } from "./constants";

export interface Position {
  line: number;
  character: number;
}

export interface Range {
  start: Position;
  end: Position;
}

export interface TextEdit {
  range: Range;
  newText: string;
}

export type LineEnding = "\r\n" | "\n";

export interface EmbeddedRegion {
  key: string;
  id: string;
  languageId: string;
  startLine: number;
  endLine: number;
  prefixes: string[];
  content: string;
  eol: LineEnding;
}

interface CompiledLanguage {
  id: string;
  languageId: string;
  stripIndent: boolean;
  exactRegex: RegExp;
}

const sanitizeSegment = (value: string) =>
  value.replace(/[^a-zA-Z0-9._-]/g, "_");

const escapeRegExp = (value: string) =>
  value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

const compileLanguages = (languages: Languages): CompiledLanguage[] => {
  const compiled: CompiledLanguage[] = [];
  for (const [id, entry] of Object.entries(languages)) {
    try {
      compiled.push({
        id,
        languageId: entry.languageId ?? entry.name,
        stripIndent: entry.stripIndent,
        exactRegex: new RegExp(`^(?:${id})$`, "i"),
      });
    } catch {
      // Ignore invalid user-configured regex identifiers
    }
  }
  return compiled;
};

const matchLanguageId = (
  token: string,
  compiled: CompiledLanguage[],
): CompiledLanguage | undefined => {
  for (const entry of compiled) {
    if (entry.exactRegex.test(token)) {
      return entry;
    }
  }
  return undefined;
};

const isNestedHostLanguage = (languageId: string) =>
  languageId === "yaml" ||
  languageId === "github-actions-workflow" ||
  languageId === "markdown";

const adjustNestedRegions = (
  nested: EmbeddedRegion[],
  parent: EmbeddedRegion,
): EmbeddedRegion[] =>
  nested.map((child) => {
    const startOffset = child.startLine;
    const adjustedPrefixes = child.prefixes.map(
      (innerPrefix, index) =>
        (parent.prefixes[startOffset + index] ?? "") + innerPrefix,
    );
    return {
      ...child,
      startLine: parent.startLine + child.startLine,
      endLine: parent.startLine + child.endLine,
      prefixes: adjustedPrefixes,
      eol: parent.eol,
    };
  });

const YAML_STOP_COMMENT = new RegExp(
  `^\\s*#\\s*${escapeRegExp(packageJson.name)}\\s*$`,
);
const YAML_DIRECTIVE_COMMENT = new RegExp(
  `^\\s*#\\s*${escapeRegExp(packageJson.name)}\\s*:\\s*(.+?)\\s*$`,
);
const YAML_BLOCK_HEADER_RE =
  /^(\s*)(?:-\s+)*(?:(?:[^#'":\s][^#'":]*|"[^"]*"|'[^']*')\s*:\s*)?(?:!\S+\s+)?([|>])([1-9])?([-+])?(?:\s+(#.*))?\s*$/;
const YAML_INLINE_COMMENT_ID_RE = /^#\s*(.+?)\s*$/;

const leadingSpaces = (line: string): number => {
  let count = 0;
  while (count < line.length && line[count] === " ") {
    count++;
  }
  return count;
};

const parseYamlLines = (
  lines: string[],
  compiled: CompiledLanguage[],
  eol: LineEnding,
): EmbeddedRegion[] => {
  const regions: EmbeddedRegion[] = [];
  let activeDirective: CompiledLanguage | undefined;

  let i = 0;
  while (i < lines.length) {
    const line = lines[i];

    if (YAML_STOP_COMMENT.test(line)) {
      activeDirective = undefined;
      i++;
      continue;
    }

    const directiveMatch = YAML_DIRECTIVE_COMMENT.exec(line);
    if (directiveMatch) {
      const matched = matchLanguageId(directiveMatch[1], compiled);
      if (matched) {
        activeDirective = matched;
      }
      i++;
      continue;
    }

    const headerMatch = YAML_BLOCK_HEADER_RE.exec(line);
    if (!headerMatch) {
      i++;
      continue;
    }

    const headerIndent = headerMatch[1].length;
    const indentDigit = headerMatch[3] ? Number(headerMatch[3]) : undefined;
    const trailingComment = headerMatch[5];

    let targetLanguage: CompiledLanguage | undefined;
    if (trailingComment) {
      const idMatch = YAML_INLINE_COMMENT_ID_RE.exec(trailingComment);
      if (idMatch) {
        targetLanguage = matchLanguageId(idMatch[1], compiled);
      }
    }
    if (!targetLanguage) {
      targetLanguage = activeDirective;
    }

    let baseIndentLen =
      indentDigit !== undefined ? headerIndent + indentDigit : undefined;
    let j = i + 1;

    if (baseIndentLen === undefined) {
      while (j < lines.length && /^[ \t]*$/.test(lines[j])) {
        j++;
      }
      if (j < lines.length) {
        const firstIndent = leadingSpaces(lines[j]);
        if (firstIndent > headerIndent && firstIndent > 0) {
          baseIndentLen = firstIndent;
        }
      }
    }

    if (baseIndentLen === undefined) {
      i++;
      continue;
    }

    const startLine = i + 1;
    let k = i + 1;
    while (k < lines.length) {
      const current = lines[k];
      if (/^[ \t]*$/.test(current)) {
        k++;
        continue;
      }
      if (leadingSpaces(current) >= baseIndentLen) {
        k++;
        continue;
      }
      break;
    }

    let endLine = k - 1;
    while (
      endLine >= startLine &&
      /^[ \t]*$/.test(lines[endLine]) &&
      leadingSpaces(lines[endLine]) < baseIndentLen
    ) {
      endLine--;
    }

    if (endLine >= startLine && targetLanguage) {
      const prefixes: string[] = [];
      const contentLines: string[] = [];
      for (let lineIdx = startLine; lineIdx <= endLine; lineIdx++) {
        const current = lines[lineIdx];
        const prefixLen = Math.min(baseIndentLen, leadingSpaces(current));
        prefixes.push(current.slice(0, prefixLen));
        contentLines.push(current.slice(prefixLen));
      }

      const region: EmbeddedRegion = {
        key: "",
        id: targetLanguage.id,
        languageId: targetLanguage.languageId,
        startLine,
        endLine,
        prefixes,
        content: contentLines.join("\n"),
        eol,
      };
      regions.push(region);

      if (isNestedHostLanguage(region.languageId)) {
        const nested = parseRegionLines(
          contentLines,
          region.languageId,
          compiled,
          eol,
        );
        regions.push(...adjustNestedRegions(nested, region));
      }
    }

    i = Math.max(i + 1, endLine + 1);
  }

  return regions;
};

const MD_STOP_COMMENT = new RegExp(
  `^\\s*<!--\\s*${escapeRegExp(packageJson.name)}\\s*-->$`,
);
const MD_DIRECTIVE_COMMENT = new RegExp(
  `^\\s*<!--\\s*${escapeRegExp(packageJson.name)}\\s*:\\s*(.+?)\\s*-->$`,
);
const MD_BLOCKQUOTE_RE = /^([ ]{0,3}(?:>[ ]?)+)/;
const MD_FENCE_OPEN_RE = /^(\s*)(`{3,}|~{3,})\s*(.*)$/;
const MD_FENCE_INFO_TOKEN_RE = /^([^\s:,{?]+)/;
const MD_RAW_LINE_RE = /^([ ]{4}|\t)/;

const stripBlockquote = (line: string): { prefix: string; rest: string } => {
  const match = MD_BLOCKQUOTE_RE.exec(line);
  if (!match) {
    return { prefix: "", rest: line };
  }
  return { prefix: match[1], rest: line.slice(match[1].length) };
};

const parseMarkdownLines = (
  lines: string[],
  compiled: CompiledLanguage[],
  eol: LineEnding,
): EmbeddedRegion[] => {
  const regions: EmbeddedRegion[] = [];
  let activeDirective: CompiledLanguage | undefined;
  let i = 0;

  if (lines.length > 1 && /^-{3,}\s*$/.test(lines[0])) {
    let fmEnd = 1;
    while (fmEnd < lines.length && !/^(?:-{3,}|\.{3})\s*$/.test(lines[fmEnd])) {
      fmEnd++;
    }
    if (fmEnd < lines.length) {
      if (fmEnd > 1) {
        const fmLines = lines.slice(1, fmEnd);
        const fmRegion: EmbeddedRegion = {
          key: "",
          id: "yaml",
          languageId: "yaml",
          startLine: 1,
          endLine: fmEnd - 1,
          prefixes: fmLines.map(() => ""),
          content: fmLines.join("\n"),
          eol,
        };
        const nested = parseYamlLines(fmLines, compiled, eol);
        regions.push(...adjustNestedRegions(nested, fmRegion));
      }
      i = fmEnd + 1;
    }
  }

  while (i < lines.length) {
    const { prefix: quotePrefix, rest } = stripBlockquote(lines[i]);

    if (MD_STOP_COMMENT.test(rest)) {
      activeDirective = undefined;
      i++;
      continue;
    }

    const directiveMatch = MD_DIRECTIVE_COMMENT.exec(rest);
    if (directiveMatch) {
      const matched = matchLanguageId(directiveMatch[1], compiled);
      if (matched) {
        activeDirective = matched;
      }
      i++;
      continue;
    }

    const fenceMatch = MD_FENCE_OPEN_RE.exec(rest);
    if (fenceMatch) {
      const fenceIndent = fenceMatch[1];
      const fence = fenceMatch[2];
      const fenceChar = fence[0];
      const fenceLen = fence.length;
      const info = fenceMatch[3];

      if (!(fenceChar === "`" && info.includes("`"))) {
        const trimmedInfo = info.trim();
        let targetLanguage: CompiledLanguage | undefined;
        if (trimmedInfo.length > 0) {
          const tokenMatch = MD_FENCE_INFO_TOKEN_RE.exec(trimmedInfo);
          if (tokenMatch) {
            targetLanguage = matchLanguageId(tokenMatch[1], compiled);
          }
        } else {
          targetLanguage = activeDirective;
        }

        const closeRe = new RegExp(
          `^(?:${escapeRegExp(fenceIndent)}|[ ]{0,3})${escapeRegExp(fenceChar)}{${fenceLen},}\\s*$`,
        );
        const startLine = i + 1;
        let closeLine = startLine;
        while (closeLine < lines.length) {
          const inner = stripBlockquote(lines[closeLine]).rest;
          if (closeRe.test(inner)) {
            break;
          }
          closeLine++;
        }

        const endLine = closeLine - 1;
        if (endLine >= startLine && targetLanguage) {
          const prefixes: string[] = [];
          const contentLines: string[] = [];
          for (let lineIdx = startLine; lineIdx <= endLine; lineIdx++) {
            const { prefix: lineQuotePrefix, rest: lineRest } = stripBlockquote(
              lines[lineIdx],
            );
            let innerIndent = "";
            if (fenceIndent.length > 0 && lineRest.startsWith(fenceIndent)) {
              innerIndent = fenceIndent;
            }
            prefixes.push(lineQuotePrefix + innerIndent);
            contentLines.push(lineRest.slice(innerIndent.length));
          }

          const region: EmbeddedRegion = {
            key: "",
            id: targetLanguage.id,
            languageId: targetLanguage.languageId,
            startLine,
            endLine,
            prefixes,
            content: contentLines.join("\n"),
            eol,
          };
          regions.push(region);

          if (isNestedHostLanguage(region.languageId)) {
            const nested = parseRegionLines(
              contentLines,
              region.languageId,
              compiled,
              eol,
            );
            regions.push(...adjustNestedRegions(nested, region));
          }
        }

        i = closeLine < lines.length ? closeLine + 1 : lines.length;
        continue;
      }
    }

    if (activeDirective && MD_RAW_LINE_RE.test(rest)) {
      const startLine = i;
      let k = i;
      while (k < lines.length) {
        const inner = stripBlockquote(lines[k]).rest;
        if (MD_RAW_LINE_RE.test(inner) || /^[ \t]*$/.test(inner)) {
          k++;
          continue;
        }
        break;
      }

      let endLine = k - 1;
      while (
        endLine >= startLine &&
        /^[ \t]*$/.test(stripBlockquote(lines[endLine]).rest)
      ) {
        endLine--;
      }

      if (endLine >= startLine) {
        const prefixes: string[] = [];
        const contentLines: string[] = [];
        for (let lineIdx = startLine; lineIdx <= endLine; lineIdx++) {
          const { prefix: lineQuotePrefix, rest: lineRest } = stripBlockquote(
            lines[lineIdx],
          );
          const rawMatch = MD_RAW_LINE_RE.exec(lineRest);
          const indentPrefix = rawMatch
            ? rawMatch[1]
            : lineQuotePrefix
              ? ""
              : quotePrefix;
          prefixes.push(lineQuotePrefix + indentPrefix);
          contentLines.push(lineRest.slice(indentPrefix.length));
        }

        const region: EmbeddedRegion = {
          key: "",
          id: activeDirective.id,
          languageId: activeDirective.languageId,
          startLine,
          endLine,
          prefixes,
          content: contentLines.join("\n"),
          eol,
        };
        regions.push(region);

        if (isNestedHostLanguage(region.languageId)) {
          const nested = parseRegionLines(
            contentLines,
            region.languageId,
            compiled,
            eol,
          );
          regions.push(...adjustNestedRegions(nested, region));
        }
      }

      i = Math.max(i + 1, endLine + 1);
      continue;
    }

    i++;
  }

  return regions;
};

const parseRegionLines = (
  lines: string[],
  hostLanguageId: string,
  compiled: CompiledLanguage[],
  eol: LineEnding,
): EmbeddedRegion[] => {
  if (
    hostLanguageId === "yaml" ||
    hostLanguageId === "github-actions-workflow"
  ) {
    return parseYamlLines(lines, compiled, eol);
  }
  if (hostLanguageId === "markdown") {
    return parseMarkdownLines(lines, compiled, eol);
  }
  return [];
};

export const parseRegions = (
  text: string,
  hostLanguageId: string,
  languages: Languages,
): EmbeddedRegion[] => {
  const eol: LineEnding = text.includes("\r\n") ? "\r\n" : "\n";
  const lines = text.split(/\r?\n/);
  const compiled = compileLanguages(languages);
  const regions = parseRegionLines(lines, hostLanguageId, compiled, eol);

  const counts = new Map<string, number>();
  for (const region of regions) {
    const safeLang = sanitizeSegment(region.languageId);
    const ordinal = counts.get(safeLang) ?? 0;
    counts.set(safeLang, ordinal + 1);
    region.key = `${ordinal}-${safeLang}`;
  }

  return regions;
};

export const getRegionAtPosition = (
  regions: EmbeddedRegion[],
  position: Position,
): EmbeddedRegion | undefined => {
  let best: EmbeddedRegion | undefined;
  let bestSpan = Infinity;

  for (const region of regions) {
    if (position.line >= region.startLine && position.line <= region.endLine) {
      const span = region.endLine - region.startLine;
      if (span <= bestSpan) {
        best = region;
        bestSpan = span;
      }
    }
  }

  return best;
};

export const getRegionsInRange = (
  regions: EmbeddedRegion[],
  range: Range,
): EmbeddedRegion[] =>
  regions.filter(
    (region) =>
      region.endLine >= range.start.line && region.startLine <= range.end.line,
  );

export const hostToVirtual = (
  region: EmbeddedRegion,
  position: Position,
): Position => {
  const vLine = Math.max(
    0,
    Math.min(region.prefixes.length - 1, position.line - region.startLine),
  );
  const prefixLen = region.prefixes[vLine]?.length ?? 0;
  return {
    line: vLine,
    character: Math.max(0, position.character - prefixLen),
  };
};

export const virtualToHost = (
  region: EmbeddedRegion,
  position: Position,
): Position => {
  const vLine = Math.max(
    0,
    Math.min(region.prefixes.length - 1, position.line),
  );
  const prefixLen = region.prefixes[vLine]?.length ?? 0;
  return {
    line: region.startLine + vLine,
    character: Math.max(0, position.character + prefixLen),
  };
};

export const virtualRangeToHost = (
  region: EmbeddedRegion,
  range: Range,
): Range => ({
  start: virtualToHost(region, range.start),
  end: virtualToHost(region, range.end),
});

export const reindentInsertedText = (
  region: EmbeddedRegion,
  virtualStartLine: number,
  text: string,
): string => {
  if (!text.includes("\n")) {
    return text;
  }

  const vStartLine = Math.max(
    0,
    Math.min(region.prefixes.length - 1, virtualStartLine),
  );
  const basePrefix =
    region.prefixes[vStartLine] ??
    region.prefixes.find((p) => p.length > 0) ??
    "";
  const parts = text.split(/\r?\n/);
  return parts
    .map((line, index) => {
      if (index === 0 || line.length === 0) {
        return line;
      }
      return `${basePrefix}${line}`;
    })
    .join(region.eol);
};

export const virtualEditToHost = (
  region: EmbeddedRegion,
  edit: TextEdit,
): TextEdit => ({
  range: virtualRangeToHost(region, edit.range),
  newText: reindentInsertedText(region, edit.range.start.line, edit.newText),
});
