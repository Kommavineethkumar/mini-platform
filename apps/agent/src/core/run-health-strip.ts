// What each of a bot's newest versions did, from the stamps of its runs. Pure arithmetic plus one guarded batched read.
import { numberedVersions, type BotVersion } from "./bot-history";
import type { RunStamp } from "./run-health";
import { runStampKey } from "./run-health-records";
import type { KvStore } from "./types";

const usable = (v: unknown): v is RunStamp =>
  typeof v === "object" && v !== null && typeof (v as { status?: unknown }).status === "string" && Array.isArray((v as { signals?: unknown }).signals);

/** The stamps of `runIds` that exist and can be trusted, in one batched read where the host has one. Never throws. */
export async function readStamps(kv: KvStore, runIds: readonly string[]): Promise<Map<string, RunStamp>> {
  const out = new Map<string, RunStamp>();
  const ids = [...new Set(runIds)];
  try {
    const keys = ids.map(runStampKey);
    const values = kv.getMany ? await kv.getMany(keys) : await Promise.all(keys.map((k) => kv.get<unknown>(k)));
    ids.forEach((id, i) => {
      const v = values[i];
      if (usable(v)) out.set(id, v);
    });
  } catch {
    // No stamps shown is better than a ledger that does not load.
  }
  return out;
}

export interface VersionStripRow { n: number; runs: number; problems: number; avgUsd?: number; estimated: boolean }

/** What each of the bot's newest versions did. Descriptive: it says what happened, not what was better. */
export function versionStrip(stamps: readonly RunStamp[], versions: readonly BotVersion[], max = 3): VersionStripRow[] {
  const numberOf = new Map(numberedVersions(versions).map((v) => [v.at, v.n]));
  const groups = new Map<number, RunStamp[]>();
  for (const s of stamps) {
    const n = typeof s.botVersionAt === "number" ? numberOf.get(s.botVersionAt) : undefined;
    if (n !== undefined) groups.set(n, [...(groups.get(n) ?? []), s]);
  }
  return [...groups.entries()].sort((a, b) => b[0] - a[0]).slice(0, max).map(([n, list]) => {
    const priced = list.filter((s): s is RunStamp & { costUsd: number } => typeof s.costUsd === "number");
    const row: VersionStripRow = {
      n, runs: list.length, problems: list.filter((s) => s.signals.some((h) => h.level === "bad")).length,
      estimated: priced.some((s) => s.costEstimated === true),
    };
    if (priced.length) row.avgUsd = priced.reduce((sum, s) => sum + s.costUsd, 0) / priced.length;
    return row;
  });
}
