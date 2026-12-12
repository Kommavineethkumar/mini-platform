// A bot's run ledger: one bounded list per bot (`bot-runs:<botId>`, newest first) of what each of its runs was fired by,
// how it ended, what it cost and where it handed off, plus the exact trigger payload of its recent runs
// (`bot-payload:<runId>`) so a run can be replayed as it was. Health rollups (durations, tokens, escalations) are
// computed from the ledger. Pure apart from the KvStore it is given.
import { updateKv } from "./store";
import { workSteps } from "./work-step";
import type { BotHealth, BotRunEntry, KvStore, Run, RunStatus, Usage } from "./types";

/** Entries kept per bot. */
export const MAX_BOT_RUN_ENTRIES = 200;
/** Runs per bot whose trigger payload is kept for exact replay; older payloads are deleted as the ledger moves on. */
export const MAX_STORED_PAYLOADS = 50;
/** Largest payload kept for replay (a trigger payload is never larger). */
export const MAX_LEDGER_PAYLOAD_BYTES = 16 * 1024;
const PREVIEW_CHARS = 300;
const SUMMARY_CHARS = 500;
const ERROR_CHARS = 1000;

export const botRunsKey = (botId: string) => `bot-runs:${botId}`;
export const botPayloadKey = (runId: string) => `bot-payload:${runId}`;

/** What `bot-payload:<runId>` holds. */
export interface StoredBotPayload {
  runId: string;
  botId: string;
  at: number;
  /** The payload as JSON text, exactly as the run got it. */
  payload: string;
}

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
const byteLength = (s: string) => new TextEncoder().encode(s).byteLength;
const cut = (s: string | undefined, n: number) => (s === undefined ? undefined : s.length > n ? `${s.slice(0, n - 1)}…` : s);
const isEntry = (e: unknown): e is BotRunEntry => isObj(e) && typeof e.runId === "string" && typeof e.conversationId === "string" && typeof e.at === "number";
const entriesOf = (v: unknown): BotRunEntry[] => (Array.isArray(v) ? v.filter(isEntry) : []);

async function del(store: KvStore, key: string): Promise<void> {
  if (store.delete) await store.delete(key);
  else await store.set(key, undefined);
}

/** A payload as JSON text, or undefined when there is none or it is too large to keep. */
export function serializeLedgerPayload(raw: unknown): string | undefined {
  if (raw === undefined || raw === null) return undefined;
  let text: string;
  if (typeof raw === "string") text = raw.trim();
  else {
    try {
      text = JSON.stringify(raw) ?? "";
    } catch {
      return undefined;
    }
  }
  if (!text || byteLength(text) > MAX_LEDGER_PAYLOAD_BYTES) return undefined;
  return text;
}

/** The plain text of a run's answer. */
export function runAnswerText(run: Pick<Run, "segments">): string {
  return (run.segments ?? []).filter((s): s is { type: "text"; text: string } => s.type === "text").map((s) => s.text).join("\n\n").trim();
}

/** A ledger entry for a finished run. */
export function ledgerEntryFromRun(
  run: Run,
  o: { source: string; triggerId?: string; payloadPreview?: string; handoffs?: BotRunEntry["handoffs"]; deadLetterId?: string; text?: string; escalated?: boolean } ,
): BotRunEntry {
  const endedAt = run.endedAt;
  const text = o.text ?? runAnswerText(run);
  return {
    runId: run.id,
    conversationId: run.conversationId,
    at: run.startedAt,
    ...(endedAt ? { endedAt, durationMs: Math.max(0, endedAt - run.startedAt) } : {}),
    ...(o.triggerId ? { triggerId: o.triggerId } : {}),
    source: o.source,
    ...(o.payloadPreview ? { payloadPreview: o.payloadPreview } : {}),
    status: run.status,
    ...(run.reason ? { reason: run.reason } : {}),
    steps: workSteps(run),
    tokens: { inputTokens: run.tokens?.inputTokens ?? 0, outputTokens: run.tokens?.outputTokens ?? 0 },
    ...(run.model ? { model: run.model } : {}),
    ...((o.escalated ?? !!run.escalatedAt) ? { escalated: true } : {}),
    ...(run.dryRun ? { dryRun: true } : {}),
    ...(text ? { summary: text } : {}),
    ...(run.error ? { error: run.error } : {}),
    ...(o.handoffs?.length ? { handoffs: o.handoffs } : {}),
    ...(o.deadLetterId ? { deadLetterId: o.deadLetterId } : {}),
  };
}

function normalize(entry: BotRunEntry): BotRunEntry {
  const tokens: Usage = { inputTokens: Math.max(0, entry.tokens?.inputTokens ?? 0), outputTokens: Math.max(0, entry.tokens?.outputTokens ?? 0) };
  const summary = cut(entry.summary, SUMMARY_CHARS);
  const error = cut(entry.error, ERROR_CHARS);
  const payloadPreview = cut(entry.payloadPreview, PREVIEW_CHARS);
  const { summary: _s, error: _e, payloadPreview: _p, ...rest } = entry;
  return {
    ...rest,
    steps: Math.max(0, Math.floor(entry.steps ?? 0)),
    tokens,
    ...(summary ? { summary } : {}),
    ...(error ? { error } : {}),
    ...(payloadPreview ? { payloadPreview } : {}),
    ...(entry.handoffs?.length ? { handoffs: entry.handoffs.slice(0, 8) } : {}),
  };
}

/**
 * Record a run in its bot's ledger, newest first (a second record of one run replaces the first). With `rawPayload`
 * (JSON text or an object, at most 16 KB) the payload is kept at `bot-payload:<runId>` for exact replay; only the newest
 * `MAX_STORED_PAYLOADS` runs of a bot keep theirs, and payloads of runs that drop out are deleted.
 */
export async function appendBotRunLedger(store: KvStore, entry: BotRunEntry, rawPayload?: unknown): Promise<BotRunEntry> {
  const payload = serializeLedgerPayload(rawPayload);
  let full = normalize(entry);
  if (payload) {
    const ref = botPayloadKey(full.runId);
    const stored: StoredBotPayload = { runId: full.runId, botId: full.conversationId, at: full.at, payload };
    await store.set(ref, stored);
    full = { ...full, payloadRef: ref, ...(full.payloadPreview ? {} : { payloadPreview: cut(payload, PREVIEW_CHARS) }) };
  }
  let evict: string[] = [];
  await updateKv<BotRunEntry[]>(store, botRunsKey(full.conversationId), (cur) => {
    const prior = entriesOf(cur);
    const replaced = prior.find((e) => e.runId === full.runId);
    const merged = replaced?.payloadRef && !full.payloadRef ? { ...full, payloadRef: replaced.payloadRef } : full;
    const all = [merged, ...prior.filter((e) => e.runId !== full.runId)];
    const kept = all.slice(0, MAX_BOT_RUN_ENTRIES);
    const drop = new Set<string>(all.slice(MAX_BOT_RUN_ENTRIES).flatMap((e) => (e.payloadRef ? [e.payloadRef] : [])));
    let withPayload = 0;
    const next = kept.map((e): BotRunEntry => {
      if (!e.payloadRef) return e;
      if (++withPayload <= MAX_STORED_PAYLOADS) return e;
      drop.add(e.payloadRef);
      const { payloadRef: _r, ...rest } = e;
      return rest;
    });
    evict = [...drop].filter((ref) => ref !== merged.payloadRef);
    if (merged.payloadRef && !next.some((e) => e.payloadRef === merged.payloadRef)) evict.push(merged.payloadRef);
    return next;
  });
  await Promise.all(evict.map((ref) => del(store, ref).catch(() => undefined)));
  return full;
}

/** A bot's ledger, newest first: at most `limit` (default 50, at most 200), of one status, dry runs only when asked. */
export async function listBotRunLedger(store: KvStore, botId: string, opts: { limit?: number; status?: RunStatus; includeDryRun?: boolean } = {}): Promise<BotRunEntry[]> {
  const limit = typeof opts.limit === "number" && Number.isFinite(opts.limit) ? Math.max(1, Math.min(MAX_BOT_RUN_ENTRIES, Math.floor(opts.limit))) : 50;
  return entriesOf(await store.get(botRunsKey(botId)))
    .filter((e) => (!opts.status || e.status === opts.status) && (opts.includeDryRun === true || !e.dryRun))
    .slice(0, limit);
}

/** One ledger entry by run id. */
export async function findBotRunEntry(store: KvStore, botId: string, runId: string): Promise<BotRunEntry | undefined> {
  return entriesOf(await store.get(botRunsKey(botId))).find((e) => e.runId === runId);
}

/** The payload a run was fired with, as JSON text, when it is still kept. */
export async function readBotRunPayload(store: KvStore, runId: string): Promise<string | undefined> {
  const v = await store.get<unknown>(botPayloadKey(runId));
  if (isObj(v) && typeof v.payload === "string") return v.payload;
  return typeof v === "string" ? v : undefined;
}

/** Remove a bot's ledger and every payload it kept (for deleting the bot). */
export async function clearBotRunLedger(store: KvStore, botId: string): Promise<void> {
  const list = entriesOf(await store.get(botRunsKey(botId)));
  await Promise.all(list.flatMap((e) => (e.payloadRef ? [del(store, e.payloadRef).catch(() => undefined)] : [])));
  await del(store, botRunsKey(botId));
}

function percentile(sorted: number[], p: number): number {
  if (!sorted.length) return 0;
  const i = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1));
  return sorted[i]!;
}

/**
 * Health with the ledger's telemetry: when the bot last succeeded, its average and p95 run time, its average tokens per
 * run and how many runs escalated. Dry runs count toward none of it. Counts the health already has are kept.
 */
export function rollupBotHealth(health: BotHealth | undefined, entries: readonly BotRunEntry[]): BotHealth {
  const base: BotHealth = { consecutiveFailures: 0, totalRuns: 0, successRuns: 0, failedRuns: 0, ...health };
  const real = entries.filter((e) => !e.dryRun);
  if (!real.length) return base;
  const durations = real.map((e) => e.durationMs).filter((d): d is number => typeof d === "number" && Number.isFinite(d) && d >= 0).sort((a, b) => a - b);
  const tokens = real.map((e) => (e.tokens?.inputTokens ?? 0) + (e.tokens?.outputTokens ?? 0));
  const lastSuccess = real.filter((e) => e.status === "done").reduce<number | undefined>((m, e) => Math.max(m ?? 0, e.endedAt ?? e.at), undefined);
  return {
    ...base,
    ...(lastSuccess !== undefined ? { lastSuccessAt: Math.max(lastSuccess, base.lastSuccessAt ?? 0) } : {}),
    ...(durations.length ? { avgDurationMs: Math.round(durations.reduce((a, b) => a + b, 0) / durations.length), p95DurationMs: percentile(durations, 95) } : {}),
    avgTokens: Math.round(tokens.reduce((a, b) => a + b, 0) / tokens.length),
    escalationCount: real.filter((e) => e.escalated).length,
  };
}
