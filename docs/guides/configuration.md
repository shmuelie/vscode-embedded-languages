---
title: Configuration & Strategies
description: Configure virtualDocumentStrategy, custom language mappings in embedded-languages.include, and individual language feature toggles.
---

# Configuration & Strategies

All settings live under the `embedded-languages` namespace in VS Code settings.

## Virtual Document Strategy

`embedded-languages.virtualDocumentStrategy` controls how embedded regions are exposed to VS Code language servers (application-scoped).

| Value                     | How It Works                                                                         | Tradeoffs                                                                                                                                |
| ------------------------- | ------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------- |
| `"tempFiles"` _(default)_ | Writes embedded regions to temporary `file://` files inside extension global storage | Broadest compatibility with file-scheme LSPs (TypeScript, Python, C#, Go, Rust), but writes plaintext copies of embedded regions to disk |
| `"inMemory"`              | Serves virtual text over a custom `embedded-languages://` URI scheme                 | Zero disk writes, but many language servers only attach to `file://` documents                                                           |

In VS Code Web (`browser` entry) or whenever local file storage is unavailable, the extension automatically falls back to `"inMemory"`.

## Language Feature Toggles

`embedded-languages.languageFeatures` lets you enable or disable forwarding globally or per feature:

| Property         | Default | Description                                       |
| ---------------- | ------- | ------------------------------------------------- |
| `enabled`        | `true`  | Master toggle for all forwarded language features |
| `completion`     | `true`  | Forward autocomplete suggestions                  |
| `hover`          | `true`  | Forward hover tooltips                            |
| `signatureHelp`  | `true`  | Forward signature help                            |
| `formatting`     | `true`  | Forward range formatting                          |
| `navigation`     | `true`  | Forward go-to-definition and document highlights  |
| `codeActions`    | `true`  | Forward code actions                              |
| `inlayHints`     | `true`  | Forward inlay hints                               |
| `semanticTokens` | `true`  | Forward semantic highlighting tokens              |
| `diagnostics`    | `true`  | Mirror diagnostics into the host document         |

## Custom Language Mappings

`embedded-languages.include` (application-scoped) maps a language identifier or pattern to either a TextMate `scopeName` string or a configuration object:

```json
{
  "embedded-languages.virtualDocumentStrategy": "tempFiles",
  "embedded-languages.include": {
    "pwsh": {
      "name": "powershell",
      "scopeName": "source.powershell",
      "languageId": "powershell"
    }
  },
  "embedded-languages.languageFeatures": {
    "enabled": true,
    "inlayHints": false
  }
}
```

| Field         | Required | Description                                                                                                     |
| ------------- | -------- | --------------------------------------------------------------------------------------------------------------- |
| Entry key     | Yes      | Identifier/pattern matched in `# embedded-languages: <key>`, `# <key>`, or fence info strings                   |
| `scopeName`   | Yes      | TextMate scope name (used when generating built-in grammars at build time)                                      |
| `name`        | No       | Canonical language name (defaults to the entry key)                                                             |
| `languageId`  | No       | VS Code language ID used for runtime tooling (defaults to `name`, then the entry key)                           |
| `stripIndent` | No       | Build-time YAML TextMate grammar option (`false` by default); runtime extraction always strips base indentation |

> [!NOTE]
> `embedded-languages.include` and `embedded-languages.virtualDocumentStrategy` are application-scoped settings and cannot be overridden by untrusted workspace settings.
