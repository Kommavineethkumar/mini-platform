// One look, in order (core/bot-looks.ts says what each part is): the person's terms and hours, the apps' own lists compared with
// the last look (no model), one short question to the model they agreed to, and, when it is worth it, one run that only reads
// and may bring them an update. Each model call is held against the one daily limit every background call of Mini shares
// (core/background-spend.ts) before it goes, and settled with what it cost.
import { approxTokensOf } from "./background-digest";
import { type BackgroundModel, type NoModelReason, resolveBackground } from "./background-model";
import { BgCapReached, type BgReservation, releaseBackground, reserveBackground, settleBackground, toMicros } from "./background-spend";
import {
  type BotLooks, comingUp, compareLook, gather, isQuiet, localClock, fitLookQuestion, lookHoursOpen, lookPrompt, looksOf, nextOpenAt, readLookAnswer, type Seen,
} from "./bot-looks";
import { jobDueNow, jobNow, readBotJobs } from "./bot-jobs";
import { type Added, addBotUpdate, type BotUpdate, parseUpdate, giveBackUpdates, readBotUpdates, takeDueUpdates } from "./bot-updates";
import { askDiagnosis } from "./diagnose";
import type { AgentSettings } from "./settings";
import { updateKvAtomic } from "./store";
import type { CompleteRequest, Conversation, KvStore, ModelChunk, ModelInfo } from "./types";

/**
 * The most each call may use. The short question is small on purpose: it is asked for every change. A step is held at the most
 * it could cost before it goes (a token a byte, core/pricing.ts), so `runIn` is what the reads take and room for that hold.
 */
export const LOOK_TOKENS = { askIn: 4_000, askOut: 200, runIn: 45_000, runOut: 3_000, runSteps: 10 } as const;
const ASK_MS = 45_000;
/** How many times a day a bot goes on with its own jobs when nothing changed; a change can always bring one on. */
const JOB_TURNS = 4;
/** `Run.triggerSource` of the closer look, by which the views tell it from a turn somebody asked for. */
export const LOOK_SOURCE = "look";

/** Why a look ended as it did, kept for the bot's own screen. */
export type LookOutcome =
  | "off" | "quiet" | "closed" | "busy" | "stopped" | "unreadable"
  | "nothing_new" | "not_worth" | "brought" | "looked"
  | "limit" | "no_model" | "failed";

export interface LookState {
  v: 1;
  /** The person's day the counts are for. */
  day: string;
  /** Looks that day, how many asked the model, and what they cost (millionths of a dollar). */
  looks: number;
  asked: number;
  micros: number;
  lastAt: number;
  last: LookOutcome;
  /** With `no_model`: what is wrong with the model they chose. */
  why?: NoModelReason;
  seen?: Seen;
  /** The day the first, wider glance was made: dates come closer though nothing changed. */
  wide?: string;
  /** Times that day it went on with a job by itself, though nothing changed. */
  jobTurns?: number;
  /** What was worth a closer look that could not be made (the day's limit was used up, or the look failed): taken up at the next question. */
  left?: string;
}

export const lookStateKey = (botId: string) => `bot-look:${botId}`;
export function lookStateOf(raw: unknown): LookState | undefined {
  const s = raw as Partial<LookState> | null | undefined;
  return s && typeof s === "object" && s.v === 1 && typeof s.day === "string" && [s.looks, s.asked, s.micros, s.lastAt].every((n) => typeof n === "number" && Number.isFinite(n)) ? (s as LookState) : undefined;
}

export interface LookRun { runId: string; ok: boolean; usd?: number }
export interface LookDeps {
  kv: KvStore;
  now: () => number;
  /** Minutes east of UTC on the person's device. */
  offset: () => Promise<number>;
  settings: Pick<AgentSettings, "backgroundDailyBudgetUsd" | "modelPrices">;
  models: () => Promise<readonly ModelInfo[]>;
  /** One of `LOOK_READS`' actions, as the Agent, under the person's rules. Rejects when it could not be read. */
  read: (action: string, input: Record<string, unknown>) => Promise<unknown>;
  complete: (req: CompleteRequest, signal?: AbortSignal) => AsyncIterable<ModelChunk>;
  /** The closer look: a run of the bot that only reads the apps it was given, and stops at `usd` (absent: a free model) and `tokens`. */
  run: (o: { prompt: string; payload: Record<string, unknown>; model: BackgroundModel; looks: BotLooks; usd?: number; tokens: number; bring: (input: unknown, runId: string) => Promise<Added> }) => Promise<LookRun>;
  /** What the bot may do in an ordinary turn, by name, so it offers no answer it could not carry out. */
  laterYouCan?: () => Promise<string[]>;
  /** Whether they may be told something now (Do Not Disturb is off). What waits is told by the first look after it. */
  mayTell: () => Promise<boolean>;
  /** Updates that came due: they come to the person now, together. */
  tell: (due: readonly BotUpdate[]) => Promise<void>;
  newId: (prefix: string) => string;
  signal?: AbortSignal;
}

const usdOf = (m: BackgroundModel, tin: number, tout: number): number => (tin * m.input + tout * m.output) / 1e6;
/** What one short question and one closer look can cost at most, for the words beside Start. */
export const lookAskUsd = (m: BackgroundModel): number => usdOf(m, LOOK_TOKENS.askIn, LOOK_TOKENS.askOut);
export const lookRunUsd = (m: BackgroundModel): number => usdOf(m, LOOK_TOKENS.runIn, LOOK_TOKENS.runOut);

/** The bot was busy, so the run never started and no model was called. A run that did start says so on its error (core/loop.ts `keptClaimOf`). */
const neverStarted = (e: unknown): boolean => {
  const x = e as { code?: string; botClaimKept?: unknown } | undefined;
  return x?.code === "conflict" && !x.botClaimKept;
};

/** When an update may come: now when the hours are open and the day's own limit has room, else the first moment both hold. */
export function showTime(l: BotLooks, list: readonly Pick<BotUpdate, "showAt">[], now: number, offset: number): number {
  let at = nextOpenAt(l, isQuiet(l, now) ? (l.quiet?.until ?? now) : now, offset);
  if (l.perDay === undefined) return at;
  for (let i = 0; i < 14; i++) {
    const day = localClock(at, offset).day;
    if (list.filter((u) => localClock(u.showAt, offset).day === day).length < l.perDay) return at;
    const midnight = at - (at + offset * 60_000) % 86_400_000 + 86_400_000;
    at = nextOpenAt(l, midnight, offset);
  }
  return at;
}

export interface LookResult { outcome: LookOutcome; runId?: string; updates: BotUpdate[] }

/**
 * One look of one bot. `asked`: the person pressed Look now, so its hours and quiet do not hold it, and it looks closer even
 * when nothing changed. Never throws for a look that could not be made: it says why, and the next one tries again.
 */
export async function runLook(d: LookDeps, bot: Conversation, o: { asked?: boolean } = {}): Promise<LookResult> {
  const l = looksOf(bot.botLooks);
  const none = (outcome: LookOutcome): LookResult => ({ outcome, updates: [] });
  if (!bot.bot || bot.archived || !l) return none("off");
  if (bot.botHealth?.circuitOpen) return none("stopped");
  const at = d.now();
  const offset = await d.offset();
  if (!o.asked && isQuiet(l, at)) return none("quiet");
  if (!o.asked && !lookHoursOpen(l, at, offset)) return none("closed");
  const { day } = localClock(at, offset);
  const key = lookStateKey(bot.id);
  const was = lookStateOf(await d.kv.get<unknown>(key));

  /** Written once, at the end: what this look adds to the day, and what the next one compares with. */
  const spent = { asked: 0, micros: 0, jobTurns: 0 };
  const end = async (outcome: LookOutcome, p: Partial<Pick<LookState, "seen" | "wide" | "left" | "why">> = {}, more: Partial<LookResult> = {}): Promise<LookResult> => {
    await updateKvAtomic<LookState>(d.kv, key, (raw) => {
      const cur = lookStateOf(raw);
      const same = cur?.day === day ? cur : undefined;
      const left = "left" in p ? p.left : cur?.left;
      const seen = p.seen ?? cur?.seen, wide = p.wide ?? cur?.wide;
      const jobTurns = (same?.jobTurns ?? 0) + spent.jobTurns;
      return {
        v: 1, day, looks: (same?.looks ?? 0) + 1, asked: (same?.asked ?? 0) + spent.asked, micros: (same?.micros ?? 0) + spent.micros, lastAt: at, last: outcome,
        ...(p.why ? { why: p.why } : {}), ...(seen ? { seen } : {}), ...(wide ? { wide } : {}), ...(jobTurns ? { jobTurns } : {}), ...(left ? { left } : {}),
      };
    });
    return { outcome, updates: [], ...more };
  };

  // what waited for the hours to open, for tomorrow or for "later" comes first; it needs no look
  // (a look the person asked for comes to them where they asked: the view that pressed it shows it)
  const tellDue = async () => {
    if (!o.asked && !(await d.mayTell())) return;
    const taken = d.now(), due = await takeDueUpdates(d.kv, bot.id, taken).catch(() => []);
    if (due.length && !o.asked) await d.tell(due).catch(() => giveBackUpdates(d.kv, bot.id, due, taken).catch(() => undefined));
  };
  await tellDue();

  const got = await gather(l.apps, day, d.read);
  if (!got.read.length) return end("unreadable");
  const { changes, seen } = compareLook(was?.seen, got);
  // the first glance of a day is made though nothing changed: dates came a day closer
  const wide = was?.wide !== day;
  // a longer job goes on when its day came or its own step is next, a few times a day at most: no question is needed for it
  const jobs = (await readBotJobs(d.kv, bot.id).catch(() => [])).filter((j) => j.state === "going");
  const turns = was?.day === day ? was.jobTurns ?? 0 : 0;
  const goOn = o.asked || turns >= JOB_TURNS ? undefined : jobs.find((j) => jobDueNow(j, day) && (wide || jobNow(j)?.who === "me"));
  if (!changes.length && !wide && !o.asked && !goOn) return end("nothing_new", { seen });

  const found = resolveBackground({ setting: l.model, models: await d.models(), modelPrices: d.settings.modelPrices });
  if (found.kind === "none") return end("no_model", { why: found.reason });
  const model = found.model;
  const cap = d.settings.backgroundDailyBudgetUsd;
  /** One call under the day's limit; undefined when there is no room for it. */
  const held = async <T>(usd: number, call: () => Promise<{ out: T; usd?: number; sent: boolean }>): Promise<{ out: T } | undefined> => {
    let hold: BgReservation;
    try {
      hold = await reserveBackground(d.kv, { usd, capUsd: cap, now: d.now() });
    } catch (e) {
      if (e instanceof BgCapReached) return undefined;
      throw e;
    }
    try {
      const r = await call();
      if (r.sent) {
        spent.asked++;
        spent.micros += toMicros(r.usd ?? usd);
        await settleBackground(d.kv, hold, r.usd);
      } else await releaseBackground(d.kv, hold);
      return { out: r.out };
    } catch (e) {
      if (neverStarted(e)) {
        await releaseBackground(d.kv, hold);
        throw e;
      }
      // whether it went out is not known: charged in full
      spent.micros += toMicros(usd);
      await settleBackground(d.kv, hold);
      throw e;
    }
  };

  const told = await readBotUpdates(d.kv, bot.id);
  /** What a closer look that could not be made leaves: changes nobody judged stay unseen; judged ones are kept in words. */
  const undone = (): Partial<Pick<LookState, "seen" | "wide" | "left">> => (o.asked ? {} : goOn ? { wide: day, ...(changes.length ? {} : { seen }) } : { seen, wide: day, ...(about ? { left: about } : {}) });
  let about = goOn ? `Go on with the job "${goOn.title}": ${jobNow(goOn)?.text ?? "look at it again"}.` : "";
  if (goOn) spent.jobTurns = 1;
  else if (!o.asked) {
    const q = fitLookQuestion({
      bot, looks: l, day, changes, coming: comingUp(got.items, day), already: told.slice(0, 15).map((u) => u.title), jobs, first: !was?.seen, ...(was?.left ? { follow: was.left } : {}),
    }, LOOK_TOKENS.askIn, approxTokensOf);
    const r = await held(usdOf(model, Math.max(LOOK_TOKENS.askIn, q.tokens), LOOK_TOKENS.askOut), async () => {
      const a = await askDiagnosis(d.complete, { model, system: q.system, user: q.user, signal: d.signal ?? new AbortController().signal, timeoutMs: ASK_MS, maxTokens: LOOK_TOKENS.askOut });
      return { out: a, ...(a.ok || a.why !== "refused" ? { usd: "usd" in a ? a.usd : undefined } : {}), sent: a.ok || a.why !== "refused" };
    });
    // no room today: the changes are not marked as seen, so tomorrow's first look still has them
    if (!r) return end("limit");
    if (!r.out.ok) return end("failed");
    const answer = readLookAnswer(r.out.text);
    // asked afresh once; a model that does not answer plainly twice running is not asked about the same all day
    if (!answer) return end("failed", was?.last !== "failed" ? {} : { seen, wide: day, left: [...(was.left ? [was.left] : []), ...changes.slice(0, 5).map((c) => `${c.title} (${c.how})`)].join("; ").slice(0, 600) || undefined });
    if (!answer.worth) return end("not_worth", { seen, wide: day, left: undefined });
    about = answer.about;
  }

  const updates: BotUpdate[] = [];
  let result: LookRun;
  try {
    const usd = lookRunUsd(model);
    const r = await held(usd, async () => {
      const out = await d.run({
        prompt: lookPrompt(l, { ...(l.perDay !== undefined ? { left: l.perDay } : {}), jobs: jobs.length > 0 }),
        payload: { ...(about ? { lookInto: about } : {}), changed: changes.slice(0, 24), comingUp: comingUp(got.items, day), laterYouCan: (await d.laterYouCan?.().catch(() => [])) ?? [] },
        model, looks: l, ...(model.free ? {} : { usd }), tokens: LOOK_TOKENS.runIn + LOOK_TOKENS.runOut,
        bring: async (input, runId) => {
          const p = parseUpdate(input, { prepare: l.level === "prepare" });
          if ("error" in p) return p;
          const added = await addBotUpdate(d.kv, bot.id, { ...p.update, runId }, d.now(), d.newId, (list) => showTime(l, list, d.now(), offset));
          if ("added" in added) updates.push(added.added);
          return added;
        },
      });
      return { out, usd: out.usd, sent: true };
    });
    if (!r) return end("limit", undone());
    result = r.out;
  } catch (e) {
    // the person, or other work, has the bot: the next look sees the same changes
    if (neverStarted(e)) {
      spent.jobTurns = 0;
      return end("busy");
    }
    return end("failed", updates.length ? { seen, wide: day, left: undefined } : undone(), { updates });
  }
  if (updates.length) await tellDue();
  const failed = !updates.length && !result.ok;
  return end(updates.length ? "brought" : failed ? "failed" : "looked", failed ? undone() : { seen, wide: day, left: undefined }, { runId: result.runId, updates });
}
