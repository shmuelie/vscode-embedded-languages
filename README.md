# Embedded Languages

Get syntax highlighting and interactive language tooling—autocomplete, hover tooltips, signature help, range formatting, go-to-definition, document highlights, code actions, inlay hints, semantic highlighting _(unreleased on `main`)_, and mirrored diagnostics—within YAML block-scalars (`yaml`, `github-actions-workflow`) and Markdown code blocks (`markdown`).

Built-in TextMate grammars cover 60+ language aliases (50+ languages). Interactive tooling forwards requests to whatever compatible VS Code language extension is installed for the embedded language.

## Usage

Try the included [YAML example](example.yaml) or [Markdown example](example.md) in VS Code to test hover, completion, and directives.

#### YAML

To highlight a single block, place a comment with the language identifier next to the block identifier:

```yaml
example: | # python
  print("Hello, World!")
```

To highlight all blocks from a point onwards, place a directive comment:

```yaml
# embedded-languages: python
example: |
  print("Hello, World!")
```

To stop highlighting blocks, place a stop comment:

```yaml
# embedded-languages
example: |
  plain text
```

#### Markdown

To highlight a single fenced code block, place the language identifier after the opening fence (` ``` ` or `~~~`):

````markdown
```ts
console.log("Hello, World!");
```
````

To highlight all unlabeled fenced or indented code blocks from a point onwards, place an HTML directive comment:

````markdown
<!-- embedded-languages: python -->

```
print("Highlighted via directive")
```

    print("Indented block highlighted via directive")
````

To stop highlighting unlabeled blocks, place an HTML stop comment:

````markdown
<!-- embedded-languages -->

```
not highlighted
```
````

## How Language Tooling Works

Because VS Code's built-in language servers expect a standalone document with its own language ID, this extension extracts each embedded region into a hidden stand-in **virtual document**, runs the installed language provider against that stand-in, and maps coordinates back into your YAML or Markdown file.

| Strategy (`virtualDocumentStrategy`) | How it works                                                                         | Tradeoffs                                                                                                                                |
| ------------------------------------ | ------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------- |
| `"tempFiles"` _(default)_            | Writes embedded regions to temporary `file://` files inside extension global storage | Broadest compatibility with file-scheme LSPs (TypeScript, Python, C#, Go, Rust), but writes plaintext copies of embedded regions to disk |
| `"inMemory"`                         | Serves virtual text over a custom `embedded-languages://` URI scheme                 | Zero disk writes, but many language servers only attach to `file://` documents                                                           |

## Extension Settings

| Name                                         | Description                                                                                                                                                                               |
| -------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `embedded-languages.include`                 | Application-scoped map of custom language identifiers/patterns to a `scopeName` string or `{ name, scopeName, stripIndent, languageId }` object for runtime tooling forwarding.           |
| `embedded-languages.virtualDocumentStrategy` | `"tempFiles"` (default; auto-falls back to `"inMemory"` in VS Code Web or when file storage is unavailable) or `"inMemory"`.                                                              |
| `embedded-languages.languageFeatures`        | Toggle forwarding globally (`enabled`) or per feature (`completion`, `hover`, `signatureHelp`, `formatting`, `navigation`, `codeActions`, `inlayHints`, `semanticTokens`, `diagnostics`). |

### Example `settings.json`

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

- **Key (`"pwsh"`):** Identifier matched in `# embedded-languages: pwsh`, `# pwsh`, or ` ```pwsh `.
- **`name`:** Canonical language name (defaults to the entry key).
- **`languageId`:** VS Code language ID used for runtime tooling (defaults to `name`, then the entry key).
- **`scopeName`:** TextMate scope name (used when generating built-in grammars).
- **`stripIndent`:** Build-time YAML grammar option only (defaults to `false`). Runtime region extraction always strips base indentation.

## Limitations & Notes

- **Installed providers required:** This extension forwards requests to language extensions already installed in VS Code; it does not bundle language servers itself.
- **Built-in vs. custom highlighting:** Built-in TextMate grammars are generated at package build time. Adding an entry to `embedded-languages.include` enables runtime language tooling (including LSP semantic highlighting if the target provider supports it), not custom TextMate highlighting.
- **Disk persistence under `tempFiles`:** Embedded code regions (including unsaved edits and any secrets inside those regions) are written to extension global storage on disk and cleaned up best-effort on exit or expiration. Switch `embedded-languages.virtualDocumentStrategy` to `"inMemory"` if you want to avoid writing embedded content to disk.
- **Workspace isolation:** Virtual documents do not live next to the host file, so relative imports (e.g., `./module`) and workspace project configs (e.g., `tsconfig.json`, `pyproject.toml`) may not resolve relative to the host document's directory.
- **Code actions & edits:** Code actions that invoke commands referencing internal virtual URIs, target external files, or edit outside the embedded block are filtered out. Non-virtual commands returned by installed providers pass through.
- **Diagnostics:** Diagnostic mirroring listens to `onDidChangeDiagnostics` for open virtual documents. Providers that only emit diagnostics for visible editor tabs or pull-only diagnostics may not mirror diagnostics in the background while interactive features (hover, completion, formatting, navigation) still work.
- **Remote, VS Code Web, & Workspace Trust:** Remote hosts run with local extension storage; VS Code Web (`browser` entry) automatically uses `inMemory` because local `file://` storage is unavailable. `embedded-languages.include` and `embedded-languages.virtualDocumentStrategy` are application-scoped settings and are not controlled by workspace settings in untrusted workspaces.

### Troubleshooting

1. Verify an extension providing the embedded language (e.g., Python, TypeScript, Go) is installed and active.
2. Open the **Output** panel and select **Embedded Languages** to check for rejected custom language patterns, strategy fallbacks, or provider errors.
3. If an LSP does not attach under `"inMemory"`, switch `embedded-languages.virtualDocumentStrategy` to `"tempFiles"`.

## License

MIT — see [LICENSE](LICENSE). Derived from [vscode-yaml-embedded-languages](https://github.com/harrydowning/vscode-yaml-embedded-languages).
