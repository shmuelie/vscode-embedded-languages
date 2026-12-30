# Contributing

## Prerequisites

- **Node.js 22** (matching CI in `.github/workflows/ci.yml`) and npm

## Development Workflow

1. Install exact lockfile dependencies with `npm ci`
2. Implement changes under `src/`
3. Run `npm run generate` and commit any updates to `package.json` and `syntaxes/` (CI fails if `git diff --exit-code package.json syntaxes/` is non-empty)
4. Run formatting and validation checks:
   - `npm run format` checks formatting; run `npx prettier . --write` to fix formatting issues
   - `npm run type`, `npm run lint`, `npm test`, and `npm run build`
5. Run `npm run test:integration` to execute VS Code Extension Host integration tests (on headless Linux, wrap with `xvfb-run -a npm run test:integration`)
6. Run `npm run package` to verify `.vsix` packaging
7. Use F5 in VS Code to launch an Extension Development Host window

## Release Workflow (Maintainers Only)

Releases are published by `.github/workflows/release.yml` using separate `build`, `github-release`, `publish-marketplace`, and `publish-openvsx` jobs:

1. Update `version` in `package.json` and `package-lock.json` (`npm version <major|minor|patch> --no-git-tag-version`).
   - Pre-release tags (`v<version>-pre.<n>`) must advance from a higher `<version>` than the last published stable version if publishing to registries that do not allow reusing numeric versions.
2. Move release notes under `## [<version>] - YYYY-MM-DD` in `CHANGELOG.md`.
   - Stable releases (`v<version>`) **require** a non-empty matching `## [<version>]` section (`scripts/release-notes.mjs --require-changelog-for-stable`).
   - Pre-release tags (`v<version>-pre.<n>`) strip the `-pre.<n>` suffix when looking up `## [<version>]` and fall back to GitHub generated notes if that section is not written yet.
3. Merge the version bump to `main` via a pull request.
4. Push a matching tag (`git tag v<version> && git push origin v<version>`, or `v<version>-pre.<n>` for a pre-release), or run **Actions -> Release -> Run workflow** (`workflow_dispatch`) from `main`.
   - The read-only `build` job runs CI (`verify` + `windows-test`), validates tag-to-`package.json` alignment and `main` reachability, packages the `.vsix` (with `--pre-release` when applicable) and `.sha256` checksum, and uploads release artifacts.
   - `github-release` creates the GitHub Release (in the `github-release` environment), combining extracted `CHANGELOG.md` notes with auto-generated notes.
   - `publish-marketplace` (`marketplace` environment, gated by `vars.ENABLE_MARKETPLACE_PUBLISH == 'true'`) and `publish-openvsx` (`openvsx` environment, gated by `vars.ENABLE_OPENVSX_PUBLISH == 'true'`) publish the verified `.vsix` artifact via GitHub Actions OIDC trusted publishing (`id-token: write`, `vsce publish --oidc` and `ovsx publish --trusted-publishing`) with zero stored publish secrets.

### Recovering from a Failed Release

- **GitHub Release failed or needs re-upload:** Delete the incomplete GitHub Release (and tag if it was a bad tag), fix the issue on `main`, and re-push or re-run the workflow.
- **GitHub Release succeeded, but Marketplace or Open VSX failed:** Re-run only the failed publish job in GitHub Actions once the Trusted Publisher configuration or transient registry error is resolved (both publish steps pass `--skip-duplicate`, so an already-published registry is skipped safely).
