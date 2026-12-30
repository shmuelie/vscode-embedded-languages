---
title: Troubleshooting & Limitations
description: Diagnose missing language tooling, understand virtual document tradeoffs, and review known limitations for Embedded Languages.
---

# Troubleshooting & Limitations

## Quick Checks

1. Verify an extension providing the embedded language (for example, Python, TypeScript, Go, or PowerShell) is installed and active in VS Code.
2. Open the **Output** panel and select **Embedded Languages** to inspect rejected custom language patterns, strategy fallbacks, or provider errors.
3. If a language server does not attach under `"inMemory"`, switch `embedded-languages.virtualDocumentStrategy` to `"tempFiles"`.

## Known Limitations

- **Installed providers required:** Embedded Languages forwards requests to language extensions already installed in VS Code; it does not bundle language servers itself.
- **Built-in vs. custom highlighting:** Built-in TextMate grammars are generated at package build time. Entries added via `embedded-languages.include` enable runtime language tooling (including LSP semantic highlighting if supported by the target provider), not dynamic TextMate highlighting.
- **Disk persistence under `tempFiles`:** Embedded code regions (including unsaved edits and any secrets inside those regions) are written to extension global storage on disk and cleaned up best-effort on exit or expiration. Switch `embedded-languages.virtualDocumentStrategy` to `"inMemory"` to avoid disk writes.
- **Workspace isolation:** Virtual documents do not live next to the host file, so relative imports (such as `./module`) and workspace project configs (such as `tsconfig.json` or `pyproject.toml`) may not resolve relative to the host document's directory.
- **Code actions and edits:** Code actions that invoke commands referencing internal virtual URIs, target external files, or edit outside the embedded block are filtered out. Non-virtual commands returned by installed providers pass through.
- **Diagnostics:** Diagnostic mirroring listens to `onDidChangeDiagnostics` for open virtual documents. Providers that emit diagnostics only for visible editor tabs or pull-only diagnostics may not mirror diagnostics in the background while interactive features still work.
- **Remote, VS Code Web, and Workspace Trust:** Remote hosts run with local extension storage; VS Code Web (`browser` entry) automatically uses `inMemory` because local `file://` storage is unavailable. `embedded-languages.include` and `embedded-languages.virtualDocumentStrategy` are application-scoped settings.
