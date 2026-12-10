import {
  EmbeddedRegion,
  Range,
  TextEdit,
  getRegionAtPosition,
  reindentInsertedText,
  virtualEditToHost,
  virtualRangeToHost,
  virtualToHost,
} from "./regions";
import {
  STANDARD_SEMANTIC_TOKEN_MODIFIERS,
  STANDARD_SEMANTIC_TOKEN_TYPES,
  VIRTUAL_DOCUMENT_SCHEME,
} from "./constants";

const BLOCKED_NAVIGATION_SCHEMES = new Set([
  "command",
  "javascript",
  "data",
  "vbscript",
  VIRTUAL_DOCUMENT_SCHEME,
]);

export interface UriLike {
  scheme: string;
  toString(): string;
}

export interface CommandLike {
  arguments?: readonly unknown[];
}

export const isAllowedNavigationUri = (
  uri: UriLike,
  virtualUriString: string,
): boolean => {
  if (uri.toString() === virtualUriString) {
    return true;
  }
  return !BLOCKED_NAVIGATION_SCHEMES.has(uri.scheme.toLowerCase());
};

export const commandReferencesVirtualUri = (
  command: CommandLike | undefined,
  virtualUriString: string,
): boolean => {
  if (!command?.arguments || command.arguments.length === 0) {
    return false;
  }

  const containsVirtualUri = (value: unknown, depth: number): boolean => {
    if (depth > 4 || value == null) {
      return false;
    }
    if (typeof value === "string") {
      return value === virtualUriString || value.includes(virtualUriString);
    }
    if (Array.isArray(value)) {
      return value.some((item) => containsVirtualUri(item, depth + 1));
    }
    if (typeof value === "object") {
      const maybeUri = value as { toString?: () => string };
      if (
        typeof maybeUri.toString === "function" &&
        maybeUri.toString !== Object.prototype.toString &&
        maybeUri.toString() === virtualUriString
      ) {
        return true;
      }
      return Object.values(value).some((prop) =>
        containsVirtualUri(prop, depth + 1),
      );
    }
    return false;
  };

  return containsVirtualUri(command.arguments, 0);
};

export interface RawCodeActionEditEntry {
  uriString: string;
  edits: readonly TextEdit[];
}

export interface MappedCodeActionEdit {
  hostEdits: TextEdit[];
  hasUnsupportedOperations: boolean;
}

export const mapCodeActionEditEntries = (
  entries: readonly RawCodeActionEditEntry[],
  editSize: number,
  region: EmbeddedRegion,
  virtualUriString: string,
  hostUriString: string,
): MappedCodeActionEdit => {
  const hostEdits: TextEdit[] = [];
  let hasUnsupportedOperations = editSize > entries.length;

  for (const entry of entries) {
    if (entry.uriString === virtualUriString) {
      for (const edit of entry.edits) {
        hostEdits.push(virtualEditToHost(region, edit));
      }
    } else if (entry.uriString === hostUriString) {
      for (const edit of entry.edits) {
        if (
          edit.range.start.line < region.startLine ||
          edit.range.end.line > region.endLine
        ) {
          hasUnsupportedOperations = true;
          continue;
        }
        hostEdits.push(edit);
      }
    } else if (entry.edits.length > 0) {
      hasUnsupportedOperations = true;
    }
  }

  return { hostEdits, hasUnsupportedOperations };
};

export interface CompletionRangeInput {
  single?: Range;
  inserting?: Range;
  replacing?: Range;
}

export interface CompletionMappingResult {
  range?: CompletionRangeInput;
  insertText?: string;
  additionalTextEdits?: TextEdit[];
  stripCommand: boolean;
}

export const mapCompletionData = (
  region: EmbeddedRegion,
  fallbackVirtualLine: number,
  range: CompletionRangeInput | undefined,
  insertText: string | undefined,
  additionalTextEdits: readonly TextEdit[] | undefined,
  command: CommandLike | undefined,
  virtualUriString: string,
): CompletionMappingResult => {
  let virtualInsertLine = fallbackVirtualLine;
  let mappedRange: CompletionRangeInput | undefined;

  if (range?.single) {
    virtualInsertLine = range.single.start.line;
    mappedRange = {
      single: virtualRangeToHost(region, range.single),
    };
  } else if (range?.inserting && range?.replacing) {
    virtualInsertLine = range.inserting.start.line;
    mappedRange = {
      inserting: virtualRangeToHost(region, range.inserting),
      replacing: virtualRangeToHost(region, range.replacing),
    };
  }

  const mappedInsertText =
    insertText !== undefined && insertText.includes("\n")
      ? reindentInsertedText(region, virtualInsertLine, insertText)
      : insertText;

  const mappedAdditional = additionalTextEdits?.map((edit) =>
    virtualEditToHost(region, edit),
  );

  return {
    range: mappedRange,
    insertText: mappedInsertText,
    additionalTextEdits: mappedAdditional,
    stripCommand: commandReferencesVirtualUri(command, virtualUriString),
  };
};

const MAX_SEMANTIC_TOKEN_MODIFIERS = 32;

export interface MappedSemanticToken {
  line: number;
  character: number;
  length: number;
  tokenTypeIndex: number;
  tokenModifiersBitmask: number;
}

export class SemanticTokenLegendRegistry {
  readonly #tokenTypes: string[] = [...STANDARD_SEMANTIC_TOKEN_TYPES];
  readonly #tokenModifiers: string[] = [...STANDARD_SEMANTIC_TOKEN_MODIFIERS];
  readonly #typeIndex = new Map<string, number>(
    this.#tokenTypes.map((name, idx) => [name, idx]),
  );
  readonly #modifierIndex = new Map<string, number>(
    this.#tokenModifiers.map((name, idx) => [name, idx]),
  );

  get tokenTypes(): string[] {
    return [...this.#tokenTypes];
  }

  get tokenModifiers(): string[] {
    return [...this.#tokenModifiers];
  }

  getTypeIndex(name: string): number | undefined {
    return this.#typeIndex.get(name);
  }

  getModifierIndex(name: string): number | undefined {
    return this.#modifierIndex.get(name);
  }

  ensureLegend(
    types: readonly string[],
    modifiers: readonly string[],
  ): boolean {
    let expanded = false;
    for (const typeName of types) {
      if (!this.#typeIndex.has(typeName)) {
        this.#typeIndex.set(typeName, this.#tokenTypes.length);
        this.#tokenTypes.push(typeName);
        expanded = true;
      }
    }
    for (const modifierName of modifiers) {
      if (
        !this.#modifierIndex.has(modifierName) &&
        this.#tokenModifiers.length < MAX_SEMANTIC_TOKEN_MODIFIERS
      ) {
        this.#modifierIndex.set(modifierName, this.#tokenModifiers.length);
        this.#tokenModifiers.push(modifierName);
        expanded = true;
      }
    }
    return expanded;
  }
}

export const decodeAndRemapSemanticTokens = (
  data: ArrayLike<number>,
  sourceTypes: readonly string[],
  sourceModifiers: readonly string[],
  registry: SemanticTokenLegendRegistry,
  region: EmbeddedRegion,
  allRegions: readonly EmbeddedRegion[],
  filterRange?: Range,
): MappedSemanticToken[] => {
  const mapped: MappedSemanticToken[] = [];
  let vLine = 0;
  let vChar = 0;

  for (let i = 0; i + 4 < data.length; i += 5) {
    const deltaLine = data[i];
    const deltaStart = data[i + 1];
    const length = data[i + 2];
    const srcTypeIdx = data[i + 3];
    const srcModMask = data[i + 4];

    if (deltaLine > 0) {
      vLine += deltaLine;
      vChar = deltaStart;
    } else {
      vChar += deltaStart;
    }

    if (length <= 0) {
      continue;
    }

    const typeName = sourceTypes[srcTypeIdx];
    if (!typeName) {
      continue;
    }
    const targetTypeIdx = registry.getTypeIndex(typeName);
    if (targetTypeIdx === undefined) {
      continue;
    }

    const hostPos = virtualToHost(region, { line: vLine, character: vChar });
    const owner = getRegionAtPosition([...allRegions], hostPos);
    if (owner && owner.key !== region.key) {
      continue;
    }

    if (filterRange) {
      if (
        hostPos.line < filterRange.start.line ||
        hostPos.line > filterRange.end.line
      ) {
        continue;
      }
      if (
        hostPos.line === filterRange.start.line &&
        hostPos.character + length <= filterRange.start.character
      ) {
        continue;
      }
      if (
        hostPos.line === filterRange.end.line &&
        hostPos.character >= filterRange.end.character
      ) {
        continue;
      }
    }

    let targetModMask = 0;
    let remaining = srcModMask >>> 0;
    let bit = 0;
    while (remaining !== 0 && bit < sourceModifiers.length) {
      if ((remaining & 1) !== 0) {
        const targetBit = registry.getModifierIndex(sourceModifiers[bit]);
        if (
          targetBit !== undefined &&
          targetBit < MAX_SEMANTIC_TOKEN_MODIFIERS
        ) {
          targetModMask |= 1 << targetBit;
        }
      }
      remaining >>>= 1;
      bit++;
    }

    mapped.push({
      line: hostPos.line,
      character: hostPos.character,
      length,
      tokenTypeIndex: targetTypeIdx,
      tokenModifiersBitmask: targetModMask >>> 0,
    });
  }

  return mapped;
};

export const sortSemanticTokens = (
  tokens: readonly MappedSemanticToken[],
): MappedSemanticToken[] => {
  const sorted = [...tokens].sort((a, b) => {
    if (a.line !== b.line) {
      return a.line - b.line;
    }
    if (a.character !== b.character) {
      return a.character - b.character;
    }
    return a.length - b.length;
  });

  const deduped: MappedSemanticToken[] = [];
  for (const token of sorted) {
    const prev = deduped[deduped.length - 1];
    if (
      prev &&
      prev.line === token.line &&
      token.character < prev.character + prev.length
    ) {
      continue;
    }
    deduped.push(token);
  }
  return deduped;
};
