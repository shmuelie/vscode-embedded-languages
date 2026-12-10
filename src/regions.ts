import packageJson from "@package";
import { Languages, getHostLanguageSpec } from "./constants";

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

const MAX_LANGUAGE_PATTERN_LENGTH = 128;
const MAX_LANGUAGE_TOKEN_LENGTH = 64;
const MAX_GROUP_DEPTH = 3;

const validateLanguagePattern = (pattern: string): string | undefined => {
  if (pattern.length === 0 || pattern.length > MAX_LANGUAGE_PATTERN_LENGTH) {
    return `pattern length must be between 1 and ${MAX_LANGUAGE_PATTERN_LENGTH}`;
  }

  const stack: Array<{ hasAlt: boolean; hasQuant: boolean }> = [];
  let inClass = false;
  let prevWasQuantifier = false;

  for (let i = 0; i < pattern.length; i++) {
    const ch = pattern[i];
    if (ch === "\\") {
      if (i + 1 >= pattern.length) {
        return "trailing escape";
      }
      const next = pattern[i + 1];
      if (!inClass && next >= "1" && next <= "9") {
        return "backreferences are not allowed";
      }
      i++;
      prevWasQuantifier = false;
      continue;
    }

    if (inClass) {
      if (ch === "]") {
        inClass = false;
      }
      continue;
    }

    if (ch === "[") {
      inClass = true;
      prevWasQuantifier = false;
      continue;
    }

    if (ch === "(") {
      if (
        pattern.startsWith("(?=", i) ||
        pattern.startsWith("(?!", i) ||
        pattern.startsWith("(?<=", i) ||
        pattern.startsWith("(?<!", i)
      ) {
        return "lookarounds are not allowed";
      }
      stack.push({ hasAlt: false, hasQuant: false });
      if (stack.length > MAX_GROUP_DEPTH) {
        return `group nesting exceeds ${MAX_GROUP_DEPTH}`;
      }
      prevWasQuantifier = false;
      continue;
    }

    if (ch === "|") {
      if (stack.length > 0) {
        stack[stack.length - 1].hasAlt = true;
      }
      prevWasQuantifier = false;
      continue;
    }

    if (ch === ")") {
      const group = stack.pop();
      if (!group) {
        return "unmatched closing parenthesis";
      }
      const next = pattern[i + 1];
      const quantified =
        next === "+" || next === "*" || next === "?" || next === "{";
      if (quantified) {
        if (group.hasQuant || group.hasAlt) {
          return "nested quantifier or quantified alternation";
        }
        if (stack.length > 0) {
          stack[stack.length - 1].hasQuant = true;
        }
      } else if (group.hasQuant && stack.length > 0) {
        stack[stack.length - 1].hasQuant = true;
      }
      prevWasQuantifier = false;
      continue;
    }

    if (ch === "+" || ch === "*" || ch === "?") {
      if (prevWasQuantifier) {
        return "adjacent quantifiers";
      }
      if (stack.length > 0) {
        stack[stack.length - 1].hasQuant = true;
      }
      prevWasQuantifier = true;
      continue;
    }

    if (ch === "{") {
      const braceMatch = /^\{\d+(?:,\d*)?\}/.exec(pattern.slice(i));
      if (braceMatch) {
        if (prevWasQuantifier) {
          return "adjacent quantifiers";
        }
        if (stack.length > 0) {
          stack[stack.length - 1].hasQuant = true;
        }
        i += braceMatch[0].length - 1;
        prevWasQuantifier = true;
        continue;
      }
    }

    prevWasQuantifier = false;
  }

  try {
    new RegExp(`^(?:${pattern})$`, "i");
  } catch (err) {
    return err instanceof Error ? err.message : String(err);
  }

  return undefined;
};

export interface LanguagePatternWarning {
  id: string;
  reason: string;
}

export const validateLanguagePatterns = (
  languages: Languages,
): LanguagePatternWarning[] => {
  const warnings: LanguagePatternWarning[] = [];
  for (const id of Object.keys(languages)) {
    const reason = validateLanguagePattern(id);
    if (reason) {
      warnings.push({ id, reason });
    }
  }
  return warnings;
};

const compileLanguages = (languages: Languages): CompiledLanguage[] => {
  const compiled: CompiledLanguage[] = [];
  for (const [id, entry] of Object.entries(languages)) {
    if (validateLanguagePattern(id)) {
      continue;
    }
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
  if (token.length === 0 || token.length > MAX_LANGUAGE_TOKEN_LENGTH) {
    return undefined;
  }
  for (const entry of compiled) {
    if (entry.exactRegex.test(token)) {
      return entry;
    }
  }
  return undefined;
};

const isNestedHostLanguage = (languageId: string) =>
  getHostLanguageSpec(languageId) !== undefined;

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
  `^\\s*#\\s*${escapeRegExp(packageJson.name)}\\s*:\\s*([^\\s]+(?:[ \\t]+[^\\s]+)*)\\s*$`,
);
const YAML_SCALAR_TAIL_RE = /^([|>])([1-9])?([-+])?(?:[ \t]+(#.*))?[ \t]*$/;
const YAML_INLINE_COMMENT_ID_RE = /^#[ \t]*(\S+(?:[ \t]+\S+)*)[ \t]*$/;

const leadingSpaces = (line: string): number => {
  let count = 0;
  while (count < line.length && line[count] === " ") {
    count++;
  }
  return count;
};

const stripYamlKeyAndTag = (input: string): string => {
  let s = input;
  if (s.startsWith('"')) {
    const m = /^"[^"\r\n]*"[ \t]*:[ \t]*/.exec(s);
    if (m) {
      s = s.slice(m[0].length);
    }
  } else if (s.startsWith("'")) {
    const m = /^'[^'\r\n]*'[ \t]*:[ \t]*/.exec(s);
    if (m) {
      s = s.slice(m[0].length);
    }
  } else if (
    !s.startsWith("|") &&
    !s.startsWith(">") &&
    !s.startsWith("#") &&
    !s.startsWith("!")
  ) {
    const colonIdx = s.indexOf(":");
    if (colonIdx > 0) {
      const keyPart = s.slice(0, colonIdx);
      if (
        !keyPart.includes("#") &&
        !keyPart.includes("'") &&
        !keyPart.includes('"')
      ) {
        const afterColon = s.slice(colonIdx + 1);
        if (
          afterColon.length === 0 ||
          afterColon[0] === " " ||
          afterColon[0] === "\t"
        ) {
          s = afterColon.replace(/^[ \t]+/, "");
        }
      }
    }
  }

  if (s.startsWith("!")) {
    const m = /^!\S+[ \t]+/.exec(s);
    if (m) {
      s = s.slice(m[0].length);
    }
  }
  return s;
};

const parseYamlBlockHeader = (
  line: string,
):
  | {
      headerIndent: number;
      effectiveIndent: number;
      indentDigit?: number;
      trailingComment?: string;
    }
  | undefined => {
  const headerIndent = leadingSpaces(line);
  let rest = line.slice(headerIndent);
  if (rest.startsWith("\t")) {
    return undefined;
  }

  let effectiveIndent = headerIndent;
  while (rest.startsWith("-")) {
    const afterDash = rest.slice(1);
    if (afterDash.length === 0) {
      rest = "";
      break;
    }
    if (afterDash[0] !== " " && afterDash[0] !== "\t") {
      break;
    }
    const wsMatch = /^[ \t]+/.exec(afterDash);
    const wsLen = wsMatch ? wsMatch[0].length : 0;
    effectiveIndent += 1 + wsLen;
    rest = afterDash.slice(wsLen);
  }

  rest = stripYamlKeyAndTag(rest);
  const tailMatch = YAML_SCALAR_TAIL_RE.exec(rest);
  if (!tailMatch) {
    return undefined;
  }

  return {
    headerIndent,
    effectiveIndent,
    indentDigit: tailMatch[2] ? Number(tailMatch[2]) : undefined,
    trailingComment: tailMatch[4],
  };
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

    const headerMatch = parseYamlBlockHeader(line);
    if (!headerMatch) {
      i++;
      continue;
    }

    const { headerIndent, effectiveIndent, indentDigit, trailingComment } =
      headerMatch;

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
      indentDigit !== undefined ? effectiveIndent + indentDigit : undefined;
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
  `^<!--\\s*${escapeRegExp(packageJson.name)}\\s*-->$`,
);
const MD_DIRECTIVE_COMMENT = new RegExp(
  `^<!--\\s*${escapeRegExp(packageJson.name)}\\s*:\\s*([^\\s]+(?:[ \\t]+[^\\s]+)*)\\s*-->$`,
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
    const trimmedRest = rest.trim();

    if (trimmedRest.startsWith("<!--") && trimmedRest.endsWith("-->")) {
      if (MD_STOP_COMMENT.test(trimmedRest)) {
        activeDirective = undefined;
        i++;
        continue;
      }

      const directiveMatch = MD_DIRECTIVE_COMMENT.exec(trimmedRest);
      if (directiveMatch) {
        const matched = matchLanguageId(directiveMatch[1], compiled);
        if (matched) {
          activeDirective = matched;
        }
        i++;
        continue;
      }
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

const HOST_PARSERS: Record<
  "yaml" | "markdown",
  (
    lines: string[],
    compiled: CompiledLanguage[],
    eol: LineEnding,
  ) => EmbeddedRegion[]
> = {
  yaml: parseYamlLines,
  markdown: parseMarkdownLines,
};

const parseRegionLines = (
  lines: string[],
  hostLanguageId: string,
  compiled: CompiledLanguage[],
  eol: LineEnding,
): EmbeddedRegion[] => {
  const spec = getHostLanguageSpec(hostLanguageId);
  if (!spec) {
    return [];
  }
  return HOST_PARSERS[spec.parserFamily](lines, compiled, eol);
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
