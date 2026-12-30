---
_layout: landing
title: Embedded Languages
description: Syntax highlighting and interactive language tooling forwarded from installed providers inside YAML block-scalars and Markdown code blocks in Visual Studio Code.
---

# Embedded Languages

Get syntax highlighting and interactive language tooling—autocomplete, hover tooltips, signature help, range formatting, go-to-definition, document highlights, code actions, inlay hints, semantic highlighting, and mirrored diagnostics—inside YAML block-scalars (`yaml`, `github-actions-workflow`) and Markdown code blocks (`markdown`).

Built-in TextMate grammars cover 60+ language aliases (50+ languages). Interactive tooling forwards requests to whatever compatible VS Code language extension is installed for the embedded language.

## Install

- Install from the [Visual Studio Code Marketplace](https://marketplace.visualstudio.com/items?itemName=shmuelie.embedded-languages)
- Or run `ext install shmuelie.embedded-languages` in VS Code Quick Open (`Ctrl+P` / `Cmd+P`)

## Quick Start

### YAML and GitHub Actions

Place a language comment next to a block-scalar header, or use a directive comment to apply a language to subsequent blocks:

```yaml
example: | # python
  print("Hello, World!")
```

```yaml
# embedded-languages: shell
steps:
  - name: Run build
    run: |
      echo "Building project"

# embedded-languages
```

### Markdown

Use a language identifier after a fenced code block opener (` ``` ` or `~~~`), or use an HTML directive comment for unlabeled or indented blocks:

````markdown
```ts
const greeting: string = "Hello, World!";
console.log(greeting);
```
````

````markdown
<!-- embedded-languages: python -->

```
print("Highlighted via directive")
```

<!-- embedded-languages -->
````

## Documentation Guides

- [Guides Overview](guides/index.md): Architecture overview and how virtual documents forward LSP requests.
- [YAML & GitHub Actions](guides/yaml-and-github-actions.md): Inline comments, directives, stop comments, explicit indentation, and snippets.
- [Markdown](guides/markdown.md): Fenced code blocks, HTML directives, blockquotes, indented blocks, and YAML frontmatter.
- [Configuration & Strategies](guides/configuration.md): `virtualDocumentStrategy`, `include`, and per-feature `languageFeatures` toggles.
- [Supported Languages](guides/languages.md): Built-in language aliases, TextMate scopes, and custom runtime language mappings.
- [Troubleshooting & Limitations](guides/troubleshooting.md): Common issues, workspace isolation, diagnostics, and remote/web environments.
- [Changelog](../CHANGELOG.md): Release history and notable changes.
