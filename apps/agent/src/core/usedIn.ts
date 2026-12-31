// "Used in", the Agent's part (docs/design/sources.md): the chats with an answer that rests on a page or a PDF, for Notes' panel,
// through the shared `kept.items` contract (`agent.kept.about.v1` with a `source`). "Rests on" is what the answer itself shows as
// its sources: what the run read, and what the person attached (sources.ts `shownSources`). A page that was only found, linked to
// or opened is not listed.
//
// The worker asks only for Notes' own call for the person (kept.ts `readsMemory`). A run walled in a Room, or one that touched a
// private tab, is left out as it is everywhere a run may be named outside its chat (`runMayShare`), and so is a chat being deleted.
//
// Runs are read newest first, a few at a time, and nothing is written. Past `RUNS_MOST` or `LOOK_MS` it answers what it has and says
// there may be more. Pure apart from the reads.
import { atKeptPlace, keptPlain, parseKeptPlace, type KeptPlace } from "@mini/sdk/kept";
import type { KeptItem, KeptSection } from "./kept";
import { redactSecrets } from "./memory/safety";
import { runMayShare } from "./run-card";
import { shownSources } from "./sources";
import { K, tombstoneKey } from "./store";
import type { Conversation, KvStore, Run, RunSummary } from "./types";

export const RUNS_MOST = 240;
export const LOOK_MS = 1500;
const AT_ONCE = 12;
const EXCERPT = 160;

type Reads = Pick<KvStore, "get"> & Partial<Pick<KvStore, "getMany">>;
const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

async function many(kv: Reads, keys: readonly string[]): Promise<unknown[]> {
  if (kv.getMany && keys.length > 1) try { return await kv.getMany(keys); } catch { /* one at a time */ }
  return Promise.all(keys.map((k) => kv.get<unknown>(k).catch(() => undefined)));
}

/** The first words of what a run answered: its last words to the person, else none. */
function answerWords(run: Run): string {
  for (let i = run.segments.length - 1; i >= 0; i--) {
    const s = run.segments[i];
    if (s?.type === "text" && s.text.trim()) return keptPlain(redactSecrets(s.text.slice(0, 2000)).text.replace(/^#{1,6} +/gm, "").replace(/\*\*|`/g, ""), EXCERPT);
  }
  return "";
}

/** Whether what this run answered rests on the place. */
export function restsOn(run: Run, place: KeptPlace): boolean {
  return shownSources(run).read.some((s) => atKeptPlace(s.ref ?? { kind: "page", url: s.url }, place));
}

/**
 * The chats with an answer that rests on `source` (a `sourceKey`), the newest answer first, each opening at that answer. `partial`
 * when older answers were not looked at.
 */
export async function chatsUsing(kv: Reads, source: unknown, limit: number, now: () => number = Date.now): Promise<{ section?: KeptSection & { uses: true }; partial: boolean }> {
  const place = parseKeptPlace(source);
  if (!place) return { partial: false };
  const end = now() + LOOK_MS;
  const index = await kv.get<unknown>(K.runIndex).catch(() => undefined);
  const runs = (Array.isArray(index) ? index : [])
    // A sub-agent's findings reach the person in its lead's answer, which has a row of its own when it rests on them.
    .filter((r): r is RunSummary => isRecord(r) && typeof r.id === "string" && typeof r.conversationId === "string" && !r.parentRunId && !r.dryRun)
    .sort((a, b) => (b.startedAt ?? 0) - (a.startedAt ?? 0));
  const chats = new Map<string, Run[]>();
  let looked = 0;
  while (looked < runs.length && looked < RUNS_MOST && now() <= end) {
    const batch = runs.slice(looked, looked + AT_ONCE);
    looked += batch.length;
    for (const raw of await many(kv, batch.map((r) => K.run(r.id)))) {
      const run = raw as Run | null | undefined;
      if (!isRecord(run) || !Array.isArray(run.segments) || !Array.isArray(run.steps) || typeof run.conversationId !== "string") continue;
      if (!runMayShare(run) || !restsOn(run, place) || !answerWords(run)) continue;
      const had = chats.get(run.conversationId);
      if (had) had.push(run); else chats.set(run.conversationId, [run]);
    }
  }
  const partial = looked < runs.length;
  const ids = [...chats.keys()];
  const [convs, gone] = await Promise.all([many(kv, ids.map(K.conv)), many(kv, ids.map(tombstoneKey))]);
  const items = ids.flatMap((id, i): KeptItem[] => {
    const conv = convs[i] as Conversation | null | undefined;
    if (!isRecord(conv) || conv.id !== id || conv.leaving || !Array.isArray(conv.items) || (gone[i] !== undefined && gone[i] !== null)) return [];
    // An answer on a branch that was set aside is not in the thread: the chat counts only for the answers a person can go to.
    const at = (chats.get(id) ?? []).flatMap((run) => { const item = conv.items.find((x) => x.kind === "run" && x.runId === run.id); return item ? [{ run, item: item.id }] : []; });
    const newest = at[0];
    if (!newest) return [];
    return [{
      id, source: "chats", title: keptPlain(conv.title, 200) || "A chat", snippet: answerWords(newest.run),
      ...(at.length > 1 ? { badge: `${at.length} answers` } : {}),
      ...(Number.isFinite(newest.run.startedAt) ? { updatedAt: newest.run.startedAt } : {}),
      open: { view: "main", params: { conversationId: id, answer: newest.item } },
    }];
  });
  return { partial, ...(items.length ? { section: { id: "chats", label: "Chats", total: items.length, items: items.slice(0, limit), uses: true as const } } : {}) };
}

/** The answer a chat is opened at (view params `conversationId` and `answer`, an item of that chat), or undefined. Untrusted. */
export function answerParam(params: unknown): { chat: string; item: string } | undefined {
  if (!isRecord(params)) return undefined;
  const { conversationId: chat, answer: item } = params;
  const ok = (v: unknown): v is string => typeof v === "string" && /^[A-Za-z0-9_.:-]{1,200}$/.test(v);
  return ok(chat) && ok(item) ? { chat, item } : undefined;
}
