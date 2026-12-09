# Contributing

## Development Workflow

1. Run `npm install`
2. Implement changes under `src/`
3. Run `npm run generate` to update `package.json` and `syntaxes/`
4. Run `npm run type`, `npm run lint`, `npm run format`, `npm test`, and `npm run build`
5. Run `npm run test:integration` to execute VS Code Extension Host integration tests
6. Use F5 in VS Code to launch an Extension Development Host window

## Release Workflow

Releases are published by `.github/workflows/release.yml`:

1. Update `version` in `package.json` and `package-lock.json` (`npm version <major|minor|patch> --no-git-tag-version`).
2. Move release notes under `## [<version>] - YYYY-MM-DD` in `CHANGELOG.md`.
3. Merge the version bump to `main` via a pull request.
4. Push a matching tag (`git tag v<version> && git push origin v<version>`, or `v<version>-pre.<n>` for a pre-release), or run **Actions -> Release -> Run workflow** (`workflow_dispatch`) from `main`.
   - The workflow runs CI (`verify` + `windows-test`), validates tag-to-`package.json` alignment and `main` reachability, packages the `.vsix` (with `--pre-release` when applicable) and `.sha256` checksum, and publishes the GitHub Release combining `CHANGELOG.md` notes with auto-generated notes.
   - If configured in repository secrets, it also publishes the packaged `.vsix` to the VS Code Marketplace (`VSCE_PAT`) and Open VSX (`OVSX_PAT`), skipping any registry whose secret is unset.
