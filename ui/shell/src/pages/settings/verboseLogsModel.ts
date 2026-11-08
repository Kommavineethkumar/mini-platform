// Pure parts of the verbose-logs switch (VerboseLogs.tsx).
export interface VerboseState { verbose: boolean; until: number | null }

export function parseVerbose(raw: unknown): VerboseState {
  const r = (raw ?? {}) as { verbose?: unknown; until?: unknown };
  const until = typeof r.until === "number" && Number.isFinite(r.until) ? r.until : null;
  return { verbose: r.verbose === true && until !== null, until: r.verbose === true ? until : null };
}

/** The line under the switch: what it does, and when it ends. */
export function verboseNote(s: VerboseState, now: number): string {
  if (!s.verbose || s.until === null) return "Writes more detail about what Mini is doing. Turns itself off after 24 hours or when Mini quits. Secrets are still removed.";
  const mins = Math.max(1, Math.round((s.until - now) / 60000));
  const left = mins >= 60 ? `${Math.round(mins / 60)} h` : `${mins} min`;
  return `On for about ${left} more, or until Mini quits. Turn it off when you have what you need.`;
}
