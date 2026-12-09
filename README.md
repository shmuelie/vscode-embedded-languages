<div align="center">

# Embedded Languages

</div>

## Features

Syntax highlighting (TextMate grammars plus LSP semantic tokens) and interactive language tooling (autocomplete, hover tooltips, signature help, range formatting, go-to-definition, document highlights, code actions, inlay hints, and mirrored diagnostics) within YAML block-scalars and Markdown code blocks for 60+ language aliases (50+ languages) and any custom language configured via `embedded-languages.include`.

### Usage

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

## Extension Settings

| Name                                         | Description                                                                                                                                                                                                                                               |
| -------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `embedded-languages.include`                 | Application-scoped object mapping a language identifier to a TextMate `scopeName` or `{ name, scopeName, stripIndent, languageId }` for runtime language-tooling forwarding.                                                                              |
| `embedded-languages.virtualDocumentStrategy` | `"tempFiles"` (default; writes temporary `file://` files in extension global storage so file-scheme LSPs like TypeScript, Python, C#, Go, and Rust attach) or `"inMemory"` (custom `embedded-languages://` URI scheme, zero disk I/O, fewer LSPs attach). |
| `embedded-languages.languageFeatures`        | Toggle interactive tooling (`enabled`, `completion`, `hover`, `signatureHelp`, `formatting`, `navigation`, `codeActions`, `inlayHints`, `semanticTokens`, `diagnostics`).                                                                                 |

### Limitations & Notes

- **Build-time TextMate grammars & semantic highlighting**: Built-in TextMate syntax highlighting grammars are generated at build time (`npm run generate`). Entries added via `embedded-languages.include` configure runtime language-tooling forwarding dynamically (including LSP semantic highlighting when the embedded language provides semantic tokens) without modifying installed extension files.
- **Workspace isolation**: Virtual documents live in extension global storage (`tempFiles`) or in memory (`inMemory`), not next to the host file on disk. Relative imports (e.g., `./module`) and workspace project configs (e.g., `tsconfig.json`, `pyproject.toml`) may not resolve relative to the host document's directory.
- **Diagnostics**: Diagnostic mirroring forwards diagnostics published by language servers for open virtual documents (`onDidChangeDiagnostics`). Language providers that only compute diagnostics for visible editors or via VS Code pull diagnostics (such as the built-in TypeScript and JSON extensions when files are not open in a visible tab) may not publish background diagnostics, while hover, completion, signature help, formatting, navigation, code actions, and inlay hints continue to work.

## License

MIT — see [LICENSE](LICENSE). Derived from [vscode-yaml-embedded-languages](https://github.com/harrydowning/vscode-yaml-embedded-languages).
