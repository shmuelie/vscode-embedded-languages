import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { describe, it } from "node:test";

const require = createRequire(import.meta.url);
require("ts-node/register/transpile-only");
require("tsconfig-paths/register");

const {
  parseSessionMetadata,
  shouldCleanupSessionDir,
} = require("../../src/session-cleanup");

const ONE_DAY = 24 * 60 * 60 * 1000;

describe("Session cleanup liveness", () => {
  it("preserves old session directories owned by a live process", () => {
    const now = 1_700_000_000_000;
    const oldStart = now - 3 * ONE_DAY;
    const meta = parseSessionMetadata(
      JSON.stringify({ pid: 12345, startedAt: oldStart }),
    );
    assert.ok(meta);
    assert.equal(
      shouldCleanupSessionDir(meta, oldStart, now, ONE_DAY, () => true),
      false,
    );
  });

  it("cleans up live-PID sessions past the absolute maximum age cap", () => {
    const now = 1_700_000_000_000;
    const ancientStart = now - 8 * ONE_DAY;
    const meta = parseSessionMetadata(
      JSON.stringify({
        pid: 12345,
        startedAt: ancientStart,
        lastActiveAt: ancientStart,
      }),
    );
    assert.ok(meta);
    assert.equal(
      shouldCleanupSessionDir(meta, ancientStart, now, ONE_DAY, () => true),
      true,
    );
  });

  it("cleans up dead-process session directories past startup grace period", () => {
    const now = 1_700_000_000_000;
    const meta = { pid: 99999, startedAt: now - 120_000 };
    assert.equal(
      shouldCleanupSessionDir(meta, now - 120_000, now, ONE_DAY, () => false),
      true,
    );
  });

  it("falls back to mtime age when metadata is missing or invalid", () => {
    const now = 1_700_000_000_000;
    assert.equal(parseSessionMetadata("{bad"), undefined);
    assert.equal(
      shouldCleanupSessionDir(undefined, now - 1000, now, ONE_DAY),
      false,
    );
    assert.equal(
      shouldCleanupSessionDir(undefined, now - ONE_DAY - 1, now, ONE_DAY),
      true,
    );
  });
});
