// What each of a bot's newest versions did, from the stamps of its runs. Pure arithmetic plus one guarded batched read.
import { numberedVersions, type BotVersion } from "./bot-history";
import type { RunStamp } from "./run-health";
import { runStampKey } from "./run-health-records";
import { instrHashOf } from "./run-health-versions";
import type { KvStore } from "./types";

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null;
const usable = (v: unknown): v is RunStamp => isObject(v) && typeof v.status === "string" && Array.isArray(v.signals);
const isHit = (h: unknown): h is { level: string } => isObject(h) && typeof h.level === "string";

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

/** What each of the bot's newest versions did. Descriptive: it says what happened, not what was better. Total: it runs inside a render, so malformed stored JSON gives fewer rows, never a throw. */
export function versionStrip(stamps: readonly RunStamp[], versions: readonly BotVersion[], max = 3): VersionStripRow[] {
  try {
    const numbered = numberedVersions(versions);
    const numberOf = new Map(numbered.map((v) => [v.at, v.n]));
    // Runs from before the first save carry no version time, only the hash of the instructions they ran with: those are v1's.
    const v1 = numbered.find((v) => v.n === 1);
    const v1Hash = v1 ? instrHashOf(v1.settings?.botInstructions ?? "") : undefined;
    const groups = new Map<number, RunStamp[]>();
    for (const s of stamps) {
      if (!usable(s)) continue;
      const n = typeof s.botVersionAt === "number" ? numberOf.get(s.botVersionAt)
        : s.botVersionAt === undefined && v1Hash !== undefined && s.instrHash === v1Hash ? 1 : undefined;
      if (n !== undefined) groups.set(n, [...(groups.get(n) ?? []), s]);
    }
    return [...groups.entries()].sort((a, b) => b[0] - a[0]).slice(0, max).map(([n, list]) => {
      const priced = list.filter((s): s is RunStamp & { costUsd: number } => typeof s.costUsd === "number" && Number.isFinite(s.costUsd));
      const row: VersionStripRow = {
        n, runs: list.length, problems: list.filter((s) => s.signals.some((h) => isHit(h) && h.level === "bad")).length,
        estimated: priced.some((s) => s.costEstimated === true),
      };
      if (priced.length) row.avgUsd = priced.reduce((sum, s) => sum + s.costUsd, 0) / priced.length;
      return row;
    });
  } catch {
    return [];
  }
}
