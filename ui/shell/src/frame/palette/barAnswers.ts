// "The bar knows the pane" (Labs: labs.bar), next step: recent answers from the pane. An action the person runs from the
// bar answers into a toast that is gone in a few seconds, and a read-only action's answer (the notes a search found, a
// count) is lost with it. The bar keeps the last few answers per app, in memory for this session only (never on disk,
// never sent anywhere), and with nothing typed over that app's pane lists them under "Recent answers in Notes". Return
// copies an answer; the detail shows it whole, and "Ask again" runs the same read-only question again on the person's
// own press. Pure, but for the one in-memory signal at the end.
import { headOf } from "../../state/headOf";
import { signal } from "@preact/signals";
import type { ActionInfo } from "@mini/types";
import type { PaletteItem } from "../../state/rank";
import { BROWSER_APPS, hasCardNumberIn, isSensitiveField } from "../../state/recdo";
import { formatRelativeTime } from "./system";

export const ANSWER_PREFIX = "answer:";
export const ANSWERS_GROUP_KEY = "bar:answers";
/** Answers kept per app; one more drops the oldest. */
export const ANSWER_KEEP = 5;
/** Answers listed in the bar per pane, newest first. */
export const ANSWER_SHOW = 3;
/** How long an answer is kept: long enough to come back to, short enough not to linger. */
export const ANSWER_TTL_MS = 30 * 60_000;
/** The longest summary line kept, and the most detail lines. */
export const ANSWER_MAX = 600;
export const ANSWER_LINES = 8;
const LINE_MAX = 80;

type Act = Pick<ActionInfo, "id" | "appId" | "title" | "sideEffect" | "input"> & { appName?: string };

export interface BarAnswer {
  id: string;
  appId: string;
  appName: string;
  workspace: string;
  action: Act;
  /** One line: what the action answered. */
  text: string;
  /** What the detail lists under it (the items a list answer found, or its fields). */
  lines: string[];
  at: number;
  /** The input to ask the same question again: only for a read-only action with no secret in its input, else null. */
  again: Record<string, unknown> | null;
}

// The Browser can act on a private tab while another tab has focus. The invocation response does
// not identify the target's privacy. Keep its immediate answer, but do not retain it in this Lab.
// The retired Chromium spike (`dev.mini.browser-chromium`, now the engine pack `dev.mini.engine.chromium`,
// which has no actions) had tabs of its own and may still be installed on a computer, so its answers stay unkept too.
const UNKEPT_ANSWER_APPS: readonly string[] = [...BROWSER_APPS, "dev.mini.browser-chromium"];
const canKeepAppAnswer = (appId: string) => !!appId && !UNKEPT_ANSWER_APPS.includes(appId);
const canUseAnswer = (answer: BarAnswer) => answer.appId === answer.action.appId && canKeepAppAnswer(answer.appId);

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
const oneLine = (s: string, max = LINE_MAX): string => {
  const t = s.replace(/\s+/g, " ").trim();
  return t.length > max ? `${headOf(t, max - 1)}…` : t;
};

/** The label of one item in a list answer: its title, name, text or the like, else null. */
function itemLabel(v: unknown): string | null {
  if (typeof v === "string") return v.trim() ? oneLine(v) : null;
  if (typeof v === "number" || typeof v === "boolean") return String(v);
  if (!isObj(v)) return null;
  for (const k of ["title", "name", "label", "subject", "text", "snippet", "path", "url"]) {
    const x = v[k];
    if (typeof x === "string" && x.trim()) return oneLine(x.split("\n").find((l) => l.trim()) ?? x);
  }
  return null;
}

/** "3 notes", "1 note" for a list under `key` (a plural English key loses its s for one). */
function countOf(n: number, key: string): string {
  const word = key.replace(/([a-z])([A-Z])/g, "$1 $2").toLowerCase();
  return `${n} ${n === 1 && word.endsWith("s") && !word.endsWith("ss") ? word.slice(0, -1) : word}`;
}

/**
 * What an action answered, in words: its own `message`, a string it returned, the list it returned ("3 notes" with the
 * items' titles), or its plain fields ("words: 341"). Null when there is nothing to say beyond "done", or when the answer
 * holds a secret or a card number (it is then never kept).
 */
export function answerOf(output: unknown): { text: string; lines: string[] } | null {
  if (typeof output === "string") {
    const t = output.trim();
    if (!t || hasCardNumberIn(t)) return null;
    const lines = t.split("\n").map((l) => l.trim()).filter(Boolean);
    return { text: oneLine(t, ANSWER_MAX), lines: lines.length > 1 ? lines.slice(0, ANSWER_LINES).map((l) => oneLine(l)) : [] };
  }
  if (!isObj(output)) return null;
  if (Object.values(output).some((v) => typeof v === "string" && hasCardNumberIn(v))) return null;
  if (typeof output.message === "string" && output.message.trim()) return { text: oneLine(output.message, ANSWER_MAX), lines: [] };
  // A field whose name reads as a secret (a token, a password) is never shown, whatever it holds.
  const shown = Object.fromEntries(Object.entries(output).filter(([k]) => !isSensitiveField(k, undefined, undefined)));
  const lists = Object.entries(shown).filter(([, v]) => Array.isArray(v)) as [string, unknown[]][];
  const [only] = lists;
  if (lists.length === 1 && only) {
    const [key, list] = only;
    const labels = list.map(itemLabel).filter((x): x is string => !!x && !hasCardNumberIn(x));
    const count = countOf(list.length, key);
    if (!list.length) return { text: `No ${key.replace(/([a-z])([A-Z])/g, "$1 $2").toLowerCase()}`, lines: [] };
    const head = labels.slice(0, 3).join(", ");
    return { text: oneLine(head ? `${count}: ${head}${labels.length > 3 ? ", …" : ""}` : count, ANSWER_MAX), lines: labels.slice(0, ANSWER_LINES) };
  }
  // An id is for programs: "id: n_myafl3dm8eq8" tells a person nothing, so an answer made only of ids has nothing to say.
  const plain = Object.entries(shown).filter(([k]) => !/(^id|[a-z]Ids?|_ids?)$/.test(k)).filter(([, v]) => typeof v === "string" || typeof v === "number" || typeof v === "boolean")
    .filter(([, v]) => String(v).trim()) as [string, string | number | boolean][];
  if (!plain.length || lists.length) return null;
  const parts = plain.slice(0, ANSWER_LINES).map(([k, v]) => `${k.replace(/([a-z])([A-Z])/g, "$1 $2").toLowerCase()}: ${oneLine(String(v), 60)}`);
  return { text: oneLine(parts.slice(0, 3).join(", "), ANSWER_MAX), lines: parts.length > 3 ? parts : [] };
}

/** The input kept to ask again: a read-only action whose input holds no secret, else null. */
export function againInput(a: Act, input: Record<string, unknown>): Record<string, unknown> | null {
  if (a.sideEffect !== "none" || !canKeepAppAnswer(a.appId)) return null;
  const props = isObj(a.input) && isObj((a.input as Record<string, unknown>).properties) ? (a.input as { properties: Record<string, unknown> }).properties : {};
  for (const [k, v] of Object.entries(input)) {
    if (isSensitiveField(k, props[k], v)) return null;
    if (typeof v === "string" && hasCardNumberIn(v)) return null;
    if (v !== null && typeof v === "object") return null;
  }
  for (const [k, p] of Object.entries(props)) if (isSensitiveField(k, p, undefined)) return null;
  return { ...input };
}

/**
 * The list after `a` answered `output`. Nothing is kept for an answer with nothing to say, nor for an action whose input
 * holds a secret. The same answer from the same action moves to the top instead of being listed twice; each app keeps
 * `ANSWER_KEEP`, and answers older than `ANSWER_TTL_MS` drop off.
 */
export function keepAnswer(list: readonly BarAnswer[], a: Act, input: Record<string, unknown>, output: unknown, ctx: { workspace: string; now: number; id: string }): BarAnswer[] {
  const fresh = list.filter((x) => canUseAnswer(x) && ctx.now - x.at < ANSWER_TTL_MS);
  if (!canKeepAppAnswer(a.appId)) return fresh;
  const props = isObj(a.input) && isObj((a.input as Record<string, unknown>).properties) ? (a.input as { properties: Record<string, unknown> }).properties : {};
  if (Object.entries(input).some(([k, v]) => isSensitiveField(k, props[k], v))) return fresh;
  const said = answerOf(output);
  if (!said) return fresh;
  const ans: BarAnswer = {
    id: ctx.id, appId: a.appId, appName: a.appName ?? a.appId, workspace: ctx.workspace,
    action: { id: a.id, appId: a.appId, title: a.title, sideEffect: a.sideEffect, input: a.input, appName: a.appName },
    text: said.text, lines: said.lines, at: ctx.now, again: againInput(a, input),
  };
  const rest = fresh.filter((x) => !(x.appId === a.appId && x.workspace === ctx.workspace && x.action.id === a.id && x.text === ans.text));
  const out: BarAnswer[] = [ans];
  const perApp = new Map<string, number>([[`${ans.workspace}\n${ans.appId}`, 1]]);
  for (const x of rest) {
    const k = `${x.workspace}\n${x.appId}`;
    const n = perApp.get(k) ?? 0;
    if (n >= ANSWER_KEEP) continue;
    perApp.set(k, n + 1);
    out.push(x);
  }
  return out;
}

/** The answers the bar lists over a pane of `appId` in `workspace`, newest first, at most `ANSWER_SHOW`. */
export function answersFor(list: readonly BarAnswer[], appId: string, workspace: string, now: number): BarAnswer[] {
  return list.filter((x) => canUseAnswer(x) && x.appId === appId && x.workspace === workspace && now - x.at < ANSWER_TTL_MS).slice(0, ANSWER_SHOW);
}

/** The answers as bar rows: the answer as the title, which action gave it and when as the second line. */
export function answerItems(list: readonly BarAnswer[], now: number): PaletteItem[] {
  return list.filter(canUseAnswer).map((x) => ({
    id: `${ANSWER_PREFIX}${x.id}`, kind: "view", icon: "history",
    title: oneLine(x.text),
    sub: `${x.action.title} · ${formatRelativeTime(x.at, now)}`,
    data: { answer: x },
  }));
}

export function answerOfItem(it: PaletteItem | undefined): BarAnswer | null {
  const answer = it?.id.startsWith(ANSWER_PREFIX) ? (it.data as { answer?: BarAnswer } | undefined)?.answer : undefined;
  return answer && canUseAnswer(answer) ? answer : null;
}

/** What the copy puts on the clipboard: the summary, then the detail lines. */
export const answerCopy = (x: BarAnswer): string => (x.lines.length ? `${x.text}\n${x.lines.map((l) => `- ${l}`).join("\n")}` : x.text);

// ---------------------------------------------------------------- this session's answers (memory only)

/** This window's recent answers, newest first. Never written to storage. */
export const barAnswers = signal<BarAnswer[]>([]);
let seq = 0;

/** Keep what `a` answered from the bar (lab on, in-window bar only). */
export function recordBarAnswer(a: Act, input: Record<string, unknown>, output: unknown, workspace: string, now = Date.now()): void {
  barAnswers.value = keepAnswer(barAnswers.peek(), a, input, output, { workspace, now, id: `${now.toString(36)}-${++seq}` });
}

/** Forget one answer (its detail's Forget), or all of them. */
export function forgetBarAnswer(id?: string): void {
  barAnswers.value = id === undefined ? [] : barAnswers.peek().filter((x) => x.id !== id);
}
