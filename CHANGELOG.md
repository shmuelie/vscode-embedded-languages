# Change Log

All notable changes to this extension will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and this project adheres to [Semantic Versioning](https://semver.org/).

## [Unreleased]

### Changed

- Raise minimum supported VS Code version to `^1.102.0` (Electron 35 / Node 22)

## [0.2.1] - 2026-12-29

### Changed

- Update extension `displayName` to **YAML & Markdown Embedded Languages** for VS Code Marketplace uniqueness

## [0.2.0] - 2026-12-29

### Added

- Forward LSP semantic highlighting tokens into embedded YAML block-scalars and Markdown code blocks (configurable via `embedded-languages.languageFeatures.semanticTokens`)
- Add VS Code Web (`browser`) bundle with automatic fallback to the `inMemory` virtual document strategy when local file storage is unavailable
- Log rejected custom language patterns, strategy switches, and virtual-document failures to the **Embedded Languages** Output Channel
- Contribute YAML directive snippets to `github-actions-workflow` files
- Add DocFX documentation site deployed to GitHub Pages
- Migrate VS Code Marketplace and Open VSX release publishing to GitHub Actions OIDC trusted publishing

### Changed

- Raise minimum supported VS Code version to `^1.96.0`
- Allow go-to-definition targets across remote and virtual workspace URI schemes (such as `vscode-vfs` and `git`), while blocking unsafe or unrelated internal virtual URIs

### Fixed

- Support Markdown blockquote-prefixed directives, unlabeled/indented code blocks, nested YAML-in-Markdown blocks, and closing fences longer than the opening fence
- Compute YAML explicit indentation (`|2`, `>2`) relative to sequence entry markers
- Emit change notifications when recreating an open `inMemory` virtual document, guard async sync/diagnostics against stale document versions, and drain in-flight operations when switching strategies
- Handle simultaneous changes to `include`, `virtualDocumentStrategy`, and `languageFeatures` settings together
- Harden custom language regex validation, enforce region bounds on code-action host edits, verify post-save equality on temporary files, and expire abandoned temp-file sessions even across PID reuse

## [0.1.0] - 2026-12-09

### Added

- TextMate injection grammars for YAML (`source.yaml`, `source.github-actions-workflow`) and Markdown (`text.html.markdown`)
- Comment directives (`# embedded-languages: <lang>` and `<!-- embedded-languages: <lang> -->`) for YAML block-scalars and Markdown code blocks
- Interactive language tooling forwarding (completion, hover, signature help, range formatting, go-to-definition, document highlights, code actions, inlay hints, and mirrored diagnostics)
- Configurable virtual document backing strategy (`tempFiles` and `inMemory`) via `embedded-languages.virtualDocumentStrategy`
- YAML and Markdown directive snippets

[unreleased]: https://github.com/shmuelie/vscode-embedded-languages/compare/v0.2.1...HEAD
[0.2.1]: https://github.com/shmuelie/vscode-embedded-languages/compare/v0.2.0...v0.2.1
[0.2.0]: https://github.com/shmuelie/vscode-embedded-languages/compare/v0.1.0...v0.2.0
[0.1.0]: https://github.com/shmuelie/vscode-embedded-languages/releases/tag/v0.1.0
