---
title: Guides Overview
description: Learn how Embedded Languages provides TextMate syntax highlighting and forwards VS Code language server features inside YAML and Markdown files.
---

# Guides Overview

Embedded Languages combines build-time TextMate grammar injections with runtime virtual documents so embedded code inside YAML and Markdown gets both syntax highlighting and full editor intelligence.

## Supported Host Languages

The extension activates automatically for three VS Code host languages:

| Host Language ID          | TextMate Scope                   | Embedding Style                                                            |
| ------------------------- | -------------------------------- | -------------------------------------------------------------------------- |
| `yaml`                    | `source.yaml`                    | Block-scalar inline comments and `# embedded-languages` directives         |
| `github-actions-workflow` | `source.github-actions-workflow` | Block-scalar inline comments and `# embedded-languages` directives         |
| `markdown`                | `text.html.markdown`             | Fenced code blocks, HTML directives, indented blocks, and YAML frontmatter |

## How Interactive Tooling Works

Because VS Code language servers expect standalone documents with their own language IDs, Embedded Languages extracts each embedded region into a hidden stand-in **virtual document**, executes VS Code's built-in language feature providers against that stand-in, and maps coordinates back into your host file.

Forwarded features include:

- Autocomplete (`completion`)
- Hover tooltips (`hover`)
- Signature help (`signatureHelp`)
- Range formatting (`formatting`)
- Go-to-definition and document highlights (`navigation`)
- Code actions (`codeActions`)
- Inlay hints (`inlayHints`)
- Semantic highlighting tokens (`semanticTokens`)
- Mirrored diagnostics (`diagnostics`)

## Next Steps

- Start with [YAML & GitHub Actions](yaml-and-github-actions.md) or [Markdown](markdown.md) syntax.
- Tune [Configuration & Strategies](configuration.md) to choose between `tempFiles` and `inMemory` virtual documents.
- Check [Supported Languages](languages.md) for all built-in aliases and custom language mappings.
