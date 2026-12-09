# Change Log

All notable changes to this extension will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and this project adheres to [Semantic Versioning](https://semver.org/).

## [Unreleased]

## [0.1.0] - 2026-12-09

### Added

- TextMate injection grammars for YAML (`source.yaml`, `source.github-actions-workflow`) and Markdown (`text.html.markdown`)
- Comment directives (`# embedded-languages: <lang>` and `<!-- embedded-languages: <lang> -->`) for YAML block-scalars and Markdown code blocks
- Interactive language tooling forwarding (completion, hover, signature help, range formatting, go-to-definition, document highlights, code actions, inlay hints, and mirrored diagnostics)
- Configurable virtual document backing strategy (`tempFiles` and `inMemory`) via `embedded-languages.virtualDocumentStrategy`
- YAML and Markdown directive snippets

[unreleased]: https://github.com/shmuelie/vscode-embedded-languages/compare/v0.1.0...HEAD
[0.1.0]: https://github.com/shmuelie/vscode-embedded-languages/releases/tag/v0.1.0
