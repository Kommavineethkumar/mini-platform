// Tab for the desk (labs.desktab; docs/design/mini-vision/moonshots.html, "Tab for the desk, finish what you just did across
// apps"). When the person has just done the same move twice (run the same app action from the command bar with one value
// moving on, or opened the next page in the same Browser pane, or a short run of such steps across apps), Mini shows the third
// one as a faint ghost where it would land, with "Tab to finish, Esc to ignore". This is the pure part: what counts as the same
// move, what the next one is, and which steps may never be suggested.
//
// It learns only from the shell's own record of what the person did: the actions Recipes by doing hears from the command bar
// (`tapActionsSeen`) and the desk watcher it records pages from (`createDeskWatch`), both in state/recdoStore.ts, as the same
// `RecEvent`s, already stripped of passwords, card numbers, codes and private tabs. Nothing is kept beyond the session (the store
// holds it in memory only), nothing is guessed by a model, and a value is only ever carried on the way the person's own two
// steps carried it: the same, one step further along a number, a date, a letter or a weekday, or the next row of a list the shell
// already shows.
//
// Never suggested: a step whose action sends, posts, deletes or approves anything, or anything like it (an action marked
// `external` or `destructive`, or whose name or title says send, post, delete, approve, pay and the like), and a page whose
// address reads like one of those. A move with such a step in it is not offered at all.
import { addEvent, recordableUrl, type RecEvent, type Recording } from "./recdo";

/** The most steps the session's log keeps; older ones fall off. */
export const MAX_LOG = 12;
/** The longest move: this many steps done twice in a row. */
export const MAX_MOVE = 3;
/** "Just done": the second time must have finished within this long, or nothing is offered. */
export const FRESH_MS = 5 * 60_000;
/** Both times must fall within this long, start to finish. */
export const SPAN_MS = 15 * 60_000;

/** A step the log keeps: an app action that ran, or a page opened in a Browser pane. */
export type DeskStep = Extract<RecEvent, { kind: "action" } | { kind: "navigate" }>;

/** The session's record, newest last (a recording, so the recorder's own tidying applies: a redirect is one page). */
export interface DeskLog { steps: DeskStep[] }
export const emptyLog = (): DeskLog => ({ steps: [] });

/** Add a step, with the recorder's tidying, keeping only the last MAX_LOG. Opening an app is not a step of a move. */
export function logStep(log: DeskLog, ev: RecEvent): DeskLog {
  if (ev.kind !== "action" && ev.kind !== "navigate") return log;
  const rec: Recording = { startedAt: 0, events: log.steps, left: [] };
  const next = addEvent(rec, ev);
  if (next === rec) return log;
  const steps = (next.events as DeskStep[]).slice(-MAX_LOG);
  return { steps };
}

// ------------------------------------------------------------------ what is never suggested

/**
 * Words of an action or a page that send, post, delete or approve, or do something as final. Deliberately wide, like the remote
 * hand's: a move left unoffered costs a press, a wrong one cannot be taken back. Each word is matched whole, in the forms it
 * takes in a title or an id ("delete", "deletes", "deleted", "deleting", "deletion"; "remove", "removal"; "resend", "unshare").
 */
const NEVER_WORDS = [
  "send", "mail", "email", "message", "dm", "reply", "forward", "share", "post", "publish", "tweet", "toot", "comment",
  "delete", "remove", "erase", "trash", "discard", "destroy", "wipe", "purge", "clear", "empty", "drop", "revoke", "archive", "kill",
  "terminate", "overwrite", "cancel", "unlink", "rm",
  "approve", "allow", "grant", "accept", "agree", "confirm", "authorize", "authorise", "consent", "sign", "submit",
  "pay", "buy", "purchase", "checkout", "order", "subscribe", "transfer", "donate", "invite", "merge", "deploy", "push", "release",
  "install", "logout", "signout", "reset",
];
/** The forms one word takes: plural or third person, past, "-ing", and the noun ("-al", "-ion", "-ation", "-ment") where it has one. */
function formsOf(w: string): string {
  if (w.endsWith("e")) return `${w.slice(0, -1)}(?:e|es|ed|ing|eing|al|ion|ation)`;
  if (w.endsWith("y") && !/[aeiou]y$/.test(w)) return `${w.slice(0, -1)}(?:y|ies|ied|ying)`;
  return `${w}(?:${w.slice(-1)})?(?:s|es|ed|ing|ment|ments)?`;
}
const NEVER = new RegExp(`\\b(?:(?:re|un)?(?:${NEVER_WORDS.map(formsOf).join("|")})|sent|paid|bought|signature)\\b`, "i");

/** Split an id like `mail.sendDraft.v1` or a path like `/items/delete-all` into words. */
export const wordsOf = (s: string): string => s.replace(/([a-z0-9])([A-Z])/g, "$1 $2").replace(/[._\-/?=&+:]+/g, " ");

/** Why a step may never be suggested, or null when it may. */
export function refusal(step: DeskStep): string | null {
  if (step.kind === "action") {
    if (step.sideEffect === "external") return "it reaches outside this device";
    if (step.sideEffect === "destructive") return "it deletes or overwrites";
    // Only what the app itself says stays on this device may be repeated. An action Mini could not look up says nothing, so it is not.
    if (step.sideEffect !== "none" && step.sideEffect !== "local") return "Mini cannot tell what it changes";
    if (NEVER.test(wordsOf(step.action)) || NEVER.test(wordsOf(step.title))) return "it sends, posts, deletes or approves";
    return null;
  }
  let u: URL;
  try { u = new URL(step.url); } catch { return "not a web address"; }
  if (u.protocol !== "https:" && u.protocol !== "http:") return "not a web address";
  if (NEVER.test(wordsOf(`${u.pathname} ${u.search}`))) return "the address reads like it sends, deletes or approves";
  return null;
}

// ------------------------------------------------------------------ carrying a value one step further

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
function same(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (Array.isArray(a) && Array.isArray(b)) return a.length === b.length && a.every((x, i) => same(x, b[i]));
  if (isObj(a) && isObj(b)) {
    const ka = Object.keys(a);
    return ka.length === Object.keys(b).length && ka.every((k) => k in b && same(a[k], b[k]));
  }
  return false;
}

const ISO_DAY = /^(\d{4})-(\d{2})-(\d{2})$/;
const dayNumber = (s: string): number | null => {
  const m = ISO_DAY.exec(s);
  if (!m) return null;
  const t = Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  const d = new Date(t);
  // A date that does not exist (2026-02-31) is not a date.
  if (d.getUTCFullYear() !== Number(m[1]) || d.getUTCMonth() !== Number(m[2]) - 1 || d.getUTCDate() !== Number(m[3])) return null;
  return t / 86_400_000;
};
const dayString = (n: number): string => new Date(n * 86_400_000).toISOString().slice(0, 10);

/** How many decimal places a number is written with (NaN when it is written with an exponent, which is left as it comes). */
const decimalsOf = (n: number): number => { const t = String(n); return /e/i.test(t) ? Number.NaN : (t.split(".")[1] ?? "").length; };
/** Text cut into runs of digits, runs of letters and runs of everything else. */
const runs = (s: string): string[] => s.match(/\d+|\p{L}+|[^\d\p{L}]+/gu) ?? [];

const WEEKDAYS = ["monday", "tuesday", "wednesday", "thursday", "friday", "saturday", "sunday"];
/** A weekday as written: its place in the week (Monday 0), and whether it is the short form ("Mon") or the full name. */
function weekdayOf(s: string): { day: number; short: boolean } | null {
  const w = s.toLowerCase();
  const full = WEEKDAYS.indexOf(w);
  if (full >= 0) return { day: full, short: false };
  const short = w.length === 3 ? WEEKDAYS.findIndex((d) => d.startsWith(w)) : -1;
  return short >= 0 ? { day: short, short: true } : null;
}
/** `word` written the way `like` is: all lower case, all capitals, or with a capital first. */
function caseLike(word: string, like: string): string {
  if (like === like.toLowerCase()) return word;
  if (like === like.toUpperCase() && like.length > 1) return word.toUpperCase();
  return word.charAt(0).toUpperCase() + word.slice(1);
}

/**
 * The next word after `a` then `b` along a sequence the person can see they moved along, or undefined:
 * - one letter to another of the same case (a, b gives c; A, C gives E), by the same step, and nothing past z or before a;
 * - a weekday to another written the same way (Mon, Tue gives Wed; Monday, Wednesday gives Friday), round the week.
 */
export function nextWord(a: string, b: string): string | undefined {
  if ((/^[a-z]$/.test(a) && /^[a-z]$/.test(b)) || (/^[A-Z]$/.test(a) && /^[A-Z]$/.test(b))) {
    const base = a === a.toLowerCase() ? 97 : 65;
    const n = b.charCodeAt(0) + (b.charCodeAt(0) - a.charCodeAt(0)) - base;
    return n >= 0 && n < 26 ? String.fromCharCode(base + n) : undefined;
  }
  const da = weekdayOf(a);
  const db = weekdayOf(b);
  if (!da || !db || da.short !== db.short) return undefined;
  const day = WEEKDAYS[(((db.day + (db.day - da.day)) % 7) + 7) % 7] as string;
  return caseLike(db.short ? day.slice(0, 3) : day, b);
}

/**
 * The next value after `a` then `b`, carried the way the person carried it, or undefined when it cannot be known.
 * - the same both times: the same again;
 * - two numbers: one step further (12, 15 gives 18);
 * - two days (YYYY-MM-DD): as many days further;
 * - two texts that differ in one number only ("Row 9", "Row 10"; ".../issues/41", ".../issues/42"): that number one step further,
 *   keeping its leading zeros;
 * - one letter or one weekday, alone or as the one word that changed in a text ("Part A", "Part B"; "Standup Mon", "Standup Tue"):
 *   one step further along the alphabet (never past its end) or round the week (`nextWord`);
 * - two texts that stand one after the other in a list the shell shows (`lists`, e.g. a sidebar's rows): the row after, and
 *   nothing once the list has no more rows.
 * Anything else (a value that changed in a way Mini cannot follow) is unknown, and then nothing is offered.
 */
export function nextValue(a: unknown, b: unknown, lists: readonly (readonly string[])[] = []): unknown {
  if (same(a, b)) return b;
  if (typeof a === "number" && typeof b === "number") {
    const n = b + (b - a);
    if (!Number.isFinite(n)) return undefined;
    // 0.1 then 0.2 is 0.3 next, not 0.30000000000000004: keep as many decimal places as the person's own two values had.
    const places = Math.max(decimalsOf(a), decimalsOf(b));
    return Number.isNaN(places) ? n : Number(n.toFixed(Math.min(places, 20)));
  }
  if (typeof a !== "string" || typeof b !== "string") return undefined;
  for (const list of lists) {
    const i = list.indexOf(a);
    // One row after the other in a list: the row after that, and nothing past the list's end.
    if (i >= 0 && list[i + 1] === b) return list[i + 2];
  }
  if (ISO_DAY.test(a) && ISO_DAY.test(b)) {
    const da = dayNumber(a);
    const db = dayNumber(b);
    return da !== null && db !== null ? dayString(db + (db - da)) : undefined;
  }
  const ra = runs(a);
  const rb = runs(b);
  if (ra.length !== rb.length) return undefined;
  let at = -1;
  for (let i = 0; i < ra.length; i++) {
    if (ra[i] === rb[i]) continue;
    if (at >= 0) return undefined;
    at = i;
  }
  if (at < 0) return undefined;
  if (!/^\d+$/.test(ra[at] ?? "") || !/^\d+$/.test(rb[at] ?? "")) {
    // The one word that changed is a letter or a weekday moving along: that word one step further, the rest as it was.
    const w = nextWord(ra[at] ?? "", rb[at] ?? "");
    return w === undefined ? undefined : [...rb.slice(0, at), w, ...rb.slice(at + 1)].join("");
  }
  const x = Number(ra[at]);
  const y = Number(rb[at]);
  const n = y + (y - x);
  if (!Number.isSafeInteger(n) || n < 0) return undefined;
  const width = (rb[at] ?? "").length;
  const padded = (rb[at] ?? "").startsWith("0") && width > 1 ? String(n).padStart(width, "0") : String(n);
  return [...rb.slice(0, at), padded, ...rb.slice(at + 1)].join("");
}

// ------------------------------------------------------------------ the move and the next one

/** A value the next step carries on, for the ghost to show. */
export interface Change { step: number; key: string; from: string; to: string }

export interface DeskSuggestion {
  /** Stable for the same next move: an ignored one stays ignored, a new move is a new one. */
  id: string;
  /** The steps Tab does, in order, exactly once each. */
  steps: DeskStep[];
  /** How many steps make one move (1 to MAX_MOVE). */
  size: number;
  /** The values that move on, for the ghost. */
  changes: Change[];
  /** The pane the ghost stands in: the last step's own pane for a page, else the app's (the store finds its pane). */
  landsIn: { appId: string; pane?: string };
}

const shape = (s: DeskStep): string => (s.kind === "action" ? `a ${s.appId} ${s.action} ${Object.keys(s.input).sort().join(",")}` : `n ${s.appId} ${s.pane ?? ""}`);
const show = (v: unknown): string => (typeof v === "string" ? v : JSON.stringify(v) ?? "");

/** The step after `a` then `b` (same shape), or undefined when any of its values cannot be known. */
function nextStep(a: DeskStep, b: DeskStep, index: number, lists: readonly (readonly string[])[], changes: Change[]): DeskStep | undefined {
  if (a.kind === "navigate" && b.kind === "navigate") {
    const v = nextValue(a.url, b.url, lists);
    const url = typeof v === "string" ? recordableUrl(v) : undefined;
    if (!url) return undefined;
    if (url !== b.url) changes.push({ step: index, key: "url", from: b.url, to: url });
    return { ...b, at: 0, url };
  }
  if (a.kind === "action" && b.kind === "action") {
    const input: Record<string, unknown> = {};
    for (const [k, vb] of Object.entries(b.input)) {
      const v = nextValue(a.input[k], vb, lists);
      if (v === undefined) return undefined;
      input[k] = v;
      if (!same(v, vb)) changes.push({ step: index, key: k, from: show(vb), to: show(v) });
    }
    return { ...b, at: 0, input };
  }
  return undefined;
}

/**
 * The move the person just did twice, and its next time, or null. Looks for the shortest run of 1 to MAX_MOVE steps that the
 * last steps of the log show twice in a row (the same actions of the same apps with the same fields, pages in the same panes),
 * done recently, where every value either stayed or moved on in a way Mini can follow, at least one moved on, and no step of it
 * is one that is never suggested.
 */
export function findMove(log: DeskLog, now: number, lists: readonly (readonly string[])[] = []): DeskSuggestion | null {
  const all = log.steps;
  const last = all[all.length - 1];
  if (!last || now - last.at > FRESH_MS) return null;
  for (let k = 1; k <= MAX_MOVE && 2 * k <= all.length; k++) {
    const first = all.slice(-2 * k, -k);
    const second = all.slice(-k);
    if (!first.every((s, i) => shape(s) === shape(second[i] as DeskStep))) continue;
    if (last.at - (first[0] as DeskStep).at > SPAN_MS) continue;
    const changes: Change[] = [];
    const steps: DeskStep[] = [];
    let ok = true;
    for (let i = 0; i < k && ok; i++) {
      const s = nextStep(first[i] as DeskStep, second[i] as DeskStep, i, lists, changes);
      if (!s || refusal(s) || refusal(second[i] as DeskStep) || refusal(first[i] as DeskStep)) ok = false;
      else steps.push(s);
    }
    if (!ok || !changes.length) continue;
    const end = steps[steps.length - 1] as DeskStep;
    return {
      id: JSON.stringify(steps.map((s) => (s.kind === "action" ? [s.appId, s.action, s.input] : [s.appId, s.pane, s.url]))),
      steps,
      size: k,
      changes,
      landsIn: end.kind === "navigate" ? { appId: end.appId, ...(end.pane ? { pane: end.pane } : {}) } : { appId: end.appId },
    };
  }
  return null;
}

// ------------------------------------------------------------------ words

const short = (s: string, n = 60): string => (s.length > n ? `${s.slice(0, n - 1).trimEnd()}…` : s);

/** A page as the ghost names it: host and path, no scheme. */
export function pageWords(url: string): string {
  try {
    const u = new URL(url);
    const path = `${u.pathname === "/" ? "" : u.pathname}${u.search}`;
    return short(`${u.host.replace(/^www\./, "")}${path}`, 70);
  } catch { return short(url, 70); }
}

/** One line per step of the next move, as the ghost and the command bar say it: what it does and with what. */
export function stepWords(s: DeskStep, changes: readonly Change[], index: number): string {
  if (s.kind === "navigate") return `Open ${pageWords(s.url)} in ${s.appName}`;
  const moved = changes.filter((c) => c.step === index).map((c) => `“${short(c.to, 40)}”`);
  return moved.length ? `${s.title} with ${moved.join(", ")}` : s.title;
}

/** The whole next move in one sentence (the command bar's row, the live region). */
export function moveWords(sg: DeskSuggestion): string {
  return sg.steps.map((s, i) => stepWords(s, sg.changes, i)).join(", then ");
}
