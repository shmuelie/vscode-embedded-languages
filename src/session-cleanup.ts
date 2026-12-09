export interface SessionMetadata {
  pid: number;
  startedAt: number;
}

export const isProcessAlive = (pid: number): boolean => {
  if (!Number.isInteger(pid) || pid <= 0) {
    return false;
  }
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    const code = (err as NodeJS.ErrnoException).code;
    return code === "EPERM";
  }
};

export const parseSessionMetadata = (
  raw: string,
): SessionMetadata | undefined => {
  try {
    const parsed = JSON.parse(raw) as Partial<SessionMetadata>;
    if (
      typeof parsed.pid === "number" &&
      Number.isInteger(parsed.pid) &&
      parsed.pid > 0 &&
      typeof parsed.startedAt === "number" &&
      Number.isFinite(parsed.startedAt)
    ) {
      return { pid: parsed.pid, startedAt: parsed.startedAt };
    }
  } catch {
    // Ignore malformed metadata
  }
  return undefined;
};

export const shouldCleanupSessionDir = (
  meta: SessionMetadata | undefined,
  statMtimeMs: number,
  nowMs: number,
  maxAgeMs: number,
  checkAlive: (pid: number) => boolean = isProcessAlive,
): boolean => {
  if (meta) {
    if (checkAlive(meta.pid)) {
      return false;
    }
    return nowMs - meta.startedAt > 60_000 || nowMs - statMtimeMs >= maxAgeMs;
  }
  return nowMs - statMtimeMs >= maxAgeMs;
};
