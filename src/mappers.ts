import {
  EmbeddedRegion,
  Range,
  TextEdit,
  reindentInsertedText,
  virtualEditToHost,
  virtualRangeToHost,
} from "./regions";

const SAFE_NAVIGATION_SCHEMES = new Set(["file", "untitled", "http", "https"]);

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
  return SAFE_NAVIGATION_SCHEMES.has(uri.scheme);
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
      hostEdits.push(...entry.edits);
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
