// A schedule's "check first" command. The owner sets one shell command on a schedule trigger in Bot Studio; when Mini's host
// delivers a window for that schedule the worker runs it before anything that costs tokens or a run-limit slot:
//
//   exit 0                                    the bot runs as it would have
//   exit 1 to 125                             nothing to do: no run, the window is settled
//   126, 127, a signal, a timeout, an error   the check itself failed: no run, counted and shown as a failure
//
// A broken check fails closed (it spends nothing) but is never mistaken for "nothing to do".
//
// The command is kept beside the bot, not on its triggers: `bot-precheck:<bot>` is written by Bot Studio only, so nothing
// that can write a trigger (an app or agent through agent.bot.create.v1, an imported pack) can plant a command, and a pack
// never carries one. `bot-precheck-last:<bot>` holds the last result per trigger, written by the worker, for Bot Studio.
import { evaluatePermissionRules } from "./permissions";
import { updateKv, updateKvAtomic } from "./store";
import type { KvStore, PermissionRule } from "./types";

/** `setAt`: when Bot Studio saved this command; a `last` result is shown only against the save it ran under. */
export interface BotPrecheck { command: string; timeoutSec: number; setAt: number }
export function sameSavedCheck(left: BotPrecheck | null | undefined, right: BotPrecheck | null | undefined): boolean {
  if (!left || !right) return !left && !right;
  return left.setAt === right.setAt && left.command === right.command && left.timeoutSec === right.timeoutSec;
}

/** `perBot` equals the manifest's cap on a bot's triggers. */
export const PRECHECK_LIMITS = { command: 2000, defaultTimeoutSec: 10, maxTimeoutSec: 60, detail: 600, perBot: 16 } as const;
/** Time kept back from the action's deadline for the run itself. */
export const PRECHECK_RESERVE_MS = 60_000;

export type PrecheckOutcome = "run" | "nothing" | "failed";
export interface PrecheckResult {
  outcome: PrecheckOutcome;
  /** Exit code, when the process exited. */
  code?: number;
  timedOut?: boolean;
  durationMs: number;
  /** Tail of stderr (else stdout), or the error message; at most `PRECHECK_LIMITS.detail` characters. */
  detail?: string;
}
export interface PrecheckLast extends PrecheckResult {
  /** When the check finished. */
  at: number;
  /** The `setAt` of the check that ran; readers drop a result whose check has since changed. */
  checkSetAt: number;
  /** The window it gated. */
  scheduledAt?: number;
  /** Consecutive `failed` outcomes, reset by `run` or `nothing`. */
  failures: number;
  /** Consecutive `nothing` outcomes, reset by `run`. */
  skipped: number;
}

export const botPrecheckKey = (botId: string) => `bot-precheck:${botId}`;
export const botPrecheckLastKey = (botId: string) => `bot-precheck-last:${botId}`;

type Parsed<T> = { ok: true; value: T } | { ok: false; error: string };
const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
const finite = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);
const count = (v: unknown): number => (finite(v) && v > 0 ? Math.floor(v) : 0);
// C0 except tab, and DEL: the editor is one line, and a second line must not hide behind the ellipsis of the collapsed row
// biome-ignore lint/suspicious/noControlCharactersInRegex: control characters are what this rejects
const CONTROL = /[\u0000-\u0008\u000a-\u001f\u007f]/;

/**
 * A check as typed in Bot Studio or as stored. `undefined`, `null` or a blank command is "no check"
 * (`{ ok: true, value: undefined }`). `setAt` is kept when it is a number (a stored check) and 0 otherwise: `setPrecheck`
 * stamps it.
 */
export function parsePrecheck(v: unknown): Parsed<BotPrecheck | undefined> {
  if (v === undefined || v === null) return { ok: true, value: undefined };
  if (!isObj(v)) return { ok: false, error: "The check must be a command and a time limit." };
  if (v.command === undefined || v.command === null) return { ok: true, value: undefined };
  if (typeof v.command !== "string") return { ok: false, error: "The command must be text." };
  const command = v.command.trim();
  if (!command) return { ok: true, value: undefined };
  if (CONTROL.test(command)) return { ok: false, error: "The command must be one line, with no control characters." };
  if (command.length > PRECHECK_LIMITS.command) return { ok: false, error: `The command is too long (${PRECHECK_LIMITS.command} characters at most).` };
  const timeoutSec = finite(v.timeoutSec) ? Math.max(1, Math.min(PRECHECK_LIMITS.maxTimeoutSec, Math.floor(v.timeoutSec))) : PRECHECK_LIMITS.defaultTimeoutSec;
  return { ok: true, value: { command, timeoutSec, setAt: finite(v.setAt) ? v.setAt : 0 } };
}

/**
 * A record by trigger id with no inherited properties. A trigger id is letters, digits and `. _ : -` (core/bot-limits.ts)
 * and an app or a pack can choose it, so it can be `constructor` or `__proto__`: read off an ordinary object, such an id
 * would find a "check" that nobody set (and its schedule would fail closed for good), and `__proto__` could not be kept.
 */
const byId = <T>(entries: Iterable<readonly [string, T]> = []): Record<string, T> => {
  const out: Record<string, T> = Object.create(null);
  for (const [id, value] of entries) out[id] = value;
  return out;
};
/** `record` as a plain object to store: every id an own property, `__proto__` included. */
const stored = <T>(record: Record<string, T>): Record<string, T> => Object.fromEntries(Object.entries(record));

/** What is stored under `bot-precheck:<bot>`, without what does not parse. Never throws on a malformed value. */
function validChecks(raw: unknown): Record<string, BotPrecheck> {
  const out = byId<BotPrecheck>();
  if (!isObj(raw)) return out;
  for (const [id, entry] of Object.entries(raw)) {
    const parsed = parsePrecheck(entry);
    if (parsed.ok && parsed.value) out[id] = parsed.value;
  }
  return out;
}

export async function readPrechecks(kv: KvStore, botId: string): Promise<Record<string, BotPrecheck>> {
  return validChecks(await kv.get(botPrecheckKey(botId)));
}

/** A copy of `record` (callers change it), without the entries of ids not in `keepIds` when that is given. */
const kept = <T>(record: Record<string, T>, keepIds: readonly string[] | undefined): Record<string, T> =>
  byId(Object.entries(record).filter(([id]) => !keepIds || keepIds.includes(id)));

/**
 * Set (or, with `value` undefined, remove) the check of one trigger. `keepIds`: the bot's current trigger ids; entries for
 * other ids are pruned in the same write. Compare-and-swap only: this record decides whether a schedule runs.
 *
 * Removing the last check writes `{}`, never nothing: an updater that returns `undefined` leaves the stored value as it is
 * (core/store.ts), which would keep the removed command gating runs. The last result is not touched here: it is hidden by
 * its `checkSetAt` no longer matching (`currentLast`), which also covers a check that was running while this one was saved.
 */
export async function setPrecheck(kv: KvStore, botId: string, triggerId: string, value: BotPrecheck | undefined, keepIds?: readonly string[], now = Date.now(), reviewed?: BotPrecheck | null): Promise<void> {
  await updateKvAtomic<Record<string, BotPrecheck>>(kv, botPrecheckKey(botId), (cur) => {
    const was = validChecks(cur);
    if (reviewed !== undefined && !sameSavedCheck(was[triggerId], reviewed)) {
      throw new Error("The saved check changed. Review the current check before saving or removing it.");
    }
    const next = kept(was, keepIds);
    delete next[triggerId];
    if (value) {
      if (Object.keys(next).length >= PRECHECK_LIMITS.perBot) throw new Error(`A bot can have at most ${PRECHECK_LIMITS.perBot} checks.`);
      // always later than the save it replaces, so a result of the old command can never pass for one of the new
      next[triggerId] = { command: value.command, timeoutSec: value.timeoutSec, setAt: Math.max(now, (was[triggerId]?.setAt ?? 0) + 1) };
    }
    return stored(next);
  });
}

/**
 * Drop the checks, and their last results, of triggers a bot no longer has. Writes nothing when there is nothing to drop.
 * An orphan is inert (lookups are by trigger id), so callers treat this as best effort.
 */
export async function prunePrechecks(kv: KvStore, botId: string, keepIds: readonly string[]): Promise<void> {
  const pruned = <T>(valid: (raw: unknown) => Record<string, T>) => (cur: Record<string, T> | undefined) => {
    if (cur === undefined) return undefined;
    const was = valid(cur);
    const next = kept(was, keepIds);
    return Object.keys(next).length === Object.keys(was).length ? undefined : stored(next);
  };
  await updateKvAtomic(kv, botPrecheckKey(botId), pruned(validChecks));
  await updateKv(kv, botPrecheckLastKey(botId), pruned(validLast));
}

export type RunCommand = (input: { command: string; args?: string[]; stdin: string; timeoutMs: number; cwd?: string }) => Promise<unknown>;

const tail = (text: unknown): string | undefined => {
  const t = typeof text === "string" ? text.trim() : "";
  return t ? t.slice(-PRECHECK_LIMITS.detail) : undefined;
};
const failed = (detail: string, durationMs: number): PrecheckResult => ({ outcome: "failed", durationMs, detail: tail(detail) ?? "The check failed." });

/**
 * Pure: a host.process/run result to an outcome. Exit 0 runs; 1 to 125 is "nothing to do"; everything else (126 and 127,
 * which mean "could not execute" and "not found", a signal, a timeout, a result that is not one) is a failed check.
 * Truncated output does not change the outcome: the output is shown, not parsed.
 */
export function classifyPrecheck(output: unknown, durationMs: number): PrecheckResult {
  if (!isObj(output)) return failed("The check returned no result.", durationMs);
  const code = typeof output.code === "number" && Number.isInteger(output.code) ? output.code : undefined;
  const timedOut = output.timedOut === true;
  const outcome: PrecheckOutcome = timedOut || code === undefined ? "failed" : code === 0 ? "run" : code >= 1 && code <= 125 ? "nothing" : "failed";
  const detail = tail(output.stderr) ?? tail(output.stdout);
  return { outcome, ...(code !== undefined ? { code } : {}), ...(timedOut ? { timedOut } : {}), durationMs, ...(detail ? { detail } : {}) };
}

/**
 * Run a check through `run` (host.process/run): `sh -c <command>` in the workspace folder, for at most its own time limit
 * and at most `budgetMs`. Never throws: a missing capability, a rule of the bot that does not allow commands unattended
 * (`rules`, decided as hooks decide it), no time left, and an error from the host are all a failed check.
 */
export async function runPrecheck(run: RunCommand | undefined, check: BotPrecheck, o: { budgetMs?: number; now?: () => number; rules?: PermissionRule[] } = {}): Promise<PrecheckResult> {
  const now = o.now ?? Date.now;
  if (!run) return failed("Mini cannot run commands here.", 0);
  const timeoutMs = Math.floor(Math.min(check.timeoutSec * 1000, o.budgetMs ?? Number.POSITIVE_INFINITY));
  const input = { command: "sh", args: ["-c", check.command], stdin: "", timeoutMs };
  // A check must not be a way round a rule the person wrote for this bot. A rule can be about what a command starts with,
  // so it is asked about the call as made (`sh`) and about the command the person typed, and either can refuse.
  const refused = [input, { command: check.command }].some((asked) => {
    const { decision } = evaluatePermissionRules(o.rules, { action: "host.process.run", input: asked });
    return decision === "deny" || decision === "ask";
  });
  if (refused) return failed("Your rules do not let this bot run commands unattended.", 0);
  if (!(timeoutMs >= 1000)) return failed("No time left to run the check.", 0);
  const started = now();
  try {
    return classifyPrecheck(await run(input), Math.max(0, now() - started));
  } catch (e) {
    return failed(e instanceof Error && e.message ? e.message : String(e), Math.max(0, now() - started));
  }
}

const OUTCOMES: readonly unknown[] = ["run", "nothing", "failed"];

/** What is stored under `bot-precheck-last:<bot>`, without what is not a result. Never throws on a malformed value. */
function validLast(raw: unknown): Record<string, PrecheckLast> {
  const out = byId<PrecheckLast>();
  if (!isObj(raw)) return out;
  for (const [id, e] of Object.entries(raw)) {
    if (!isObj(e) || !OUTCOMES.includes(e.outcome) || !finite(e.at) || !finite(e.checkSetAt)) continue;
    const detail = tail(e.detail);
    out[id] = {
      outcome: e.outcome as PrecheckOutcome,
      ...(finite(e.code) ? { code: e.code } : {}),
      ...(e.timedOut === true ? { timedOut: true } : {}),
      durationMs: count(e.durationMs),
      ...(detail ? { detail } : {}),
      at: e.at,
      checkSetAt: e.checkSetAt,
      ...(finite(e.scheduledAt) ? { scheduledAt: e.scheduledAt } : {}),
      failures: count(e.failures),
      skipped: count(e.skipped),
    };
  }
  return out;
}

export async function readPrecheckLast(kv: KvStore, botId: string): Promise<Record<string, PrecheckLast>> {
  return validLast(await kv.get(botPrecheckLastKey(botId)));
}

/** The last result of `check`, or nothing when it is the result of a command that has since been changed or removed. */
export function currentLast(check: BotPrecheck | undefined, last: PrecheckLast | undefined): PrecheckLast | undefined {
  return check && last && last.checkSetAt === check.setAt ? last : undefined;
}

/**
 * Keep the result of `check` gating the window `scheduledAt` as the trigger's last one. The counters carry on from the
 * previous result only when it was of the same save of the check. `keepIds` as in `setPrecheck`. A display record, so a
 * plain write where the host has no compare-and-swap (`updateKv`).
 */
export async function recordPrecheck(kv: KvStore, botId: string, triggerId: string, check: BotPrecheck, r: PrecheckResult, scheduledAt: number, now: number, keepIds?: readonly string[]): Promise<void> {
  await updateKv<Record<string, PrecheckLast>>(kv, botPrecheckLastKey(botId), (cur) => {
    const next = kept(validLast(cur), keepIds);
    const prev = currentLast(check, next[triggerId]);
    next[triggerId] = {
      ...r,
      at: now,
      checkSetAt: check.setAt,
      scheduledAt,
      failures: r.outcome === "failed" ? (prev?.failures ?? 0) + 1 : 0,
      skipped: r.outcome === "nothing" ? (prev?.skipped ?? 0) + 1 : r.outcome === "failed" ? prev?.skipped ?? 0 : 0,
    };
    // newest first, so what is dropped past the cap is the stalest
    return Object.fromEntries(Object.entries(next).sort((a, b) => b[1].at - a[1].at).slice(0, PRECHECK_LIMITS.perBot));
  });
}

/** What a result says, e.g. "Nothing to do (exit 1)" (Bot Studio's "Run check now"). */
export function precheckOutcomeWords(r: PrecheckResult): string {
  if (r.outcome === "run") return "Would run";
  if (r.outcome === "nothing") return `Nothing to do (exit ${r.code})`;
  return `Failed: ${r.timedOut ? "timed out" : r.detail ?? (r.code !== undefined ? `exit ${r.code}` : "the check did not run")}`;
}

/**
 * One line for Bot Studio, e.g. "Last check 09:00: nothing to do (exit 1)". Pass the current `check`: the result of a
 * command that has since changed reads as none.
 */
export function precheckLine(last: PrecheckLast | undefined, fmtTime: (ms: number) => string, check?: BotPrecheck): string {
  const shown = check ? currentLast(check, last) : last;
  if (!shown) return "Not checked yet";
  const exit = shown.code !== undefined ? ` (exit ${shown.code})` : "";
  const times = (n: number) => (n > 1 ? `, ${n} times in a row` : "");
  const words =
    shown.outcome === "run" ? "passed"
    : shown.outcome === "nothing" ? `nothing to do${exit}${times(shown.skipped)}`
    : `failed${shown.timedOut ? " (timed out)" : exit}${times(shown.failures)}`;
  return `Last check ${fmtTime(shown.at)}: ${words}`;
}
