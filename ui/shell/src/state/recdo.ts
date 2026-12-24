// Recipes by doing (labs.recdo; docs/design/mini-vision/agent.html#recipes-by-doing): the person presses Record, does a task once
// in Mini as usual, and presses Stop. This is the pure part: what a recording may keep, and how a recording becomes a draft recipe
// of step cards with the values that look like inputs highlighted. The runtime (state/recdoStore.ts) feeds it and saves the result
// through the Recipes app's own `recipes.save.v1`, so a saved draft is an ordinary recipe that runs through the ordinary run path.
//
// What is recorded (only between Record and Stop, only in this window): app actions the person runs from the command bar or the
// top bar's action buttons, with what they typed; web pages opened in Browser (its own address bar, a link, a quick link); and panes
// and apps opened. A top-bar press that went through its confirm step is kept as a step that asks again at every run (`ask`). Never a
// private tab or view, never Mini's own pages, never a field that is or looks like a password, card number, security code or
// one-time code (the whole step is left out and the draft says so), and never an address's sign-in part or a query value that
// looks like a token. Nothing here sends, saves or runs anything.
//
// Generalising is a few local rules, no model: a value used in more than one place, or one that looks like a date, an amount, an
// address or a name typed into a "title", "query" or similar field, starts as an input; everything else starts fixed. A value that
// appears inside a longer one (a vendor inside a note's title) is linked, so one input fills both.
import { localDay } from "@mini/sdk/days";
import * as MINI from "@mini/types/appIds";
import { humanize } from "./schema";
import { cardNumbersIn, luhn, numberKind } from "./stainNumber";

export const RECIPES_APP = MINI.recipes;
/**
 * The apps whose panes show web pages: only Browser. The Chromium engine pack (`dev.mini.engine.chromium`) has a status view and
 * no pages of its own (Browser shows its pages), so opening it is an app opened, never a page.
 */
export const BROWSER_APPS: readonly string[] = [MINI.browser];
export const NAVIGATE_ACTION = "browser.navigate.v1";
/** The Recipes app's own limits (apps/recipes/src/core.ts validateRecipe). */
export const MAX_STEPS = 10;
export const MAX_INPUTS = 8;
/** The most events one recording keeps; later ones are counted and left out. */
export const MAX_EVENTS = 40;
/** A string longer than this stays as it was recorded (shown, never offered as an input). */
export const MAX_PARAM_LEN = 300;
/** Two page loads in one pane this close together are one step (a redirect, a page that rewrites its own address). */
export const NAV_MERGE_MS = 4_000;
const MAX_VALUE_LEN = 2_000;

export type RecEvent =
  | {
    kind: "action"; at: number; appId: string; appName: string; action: string; title: string; sideEffect?: string; input: Record<string, unknown>; enums?: Record<string, string[]>;
    /** The person confirmed it in a confirm step when they did it: the recipe asks again before it at every run, never skips that. */
    ask?: true;
  }
  | { kind: "navigate"; at: number; appId: string; appName: string; pane?: string; url: string }
  | { kind: "open"; at: number; appId: string; appName: string; viewId?: string };

export interface Recording {
  startedAt: number;
  events: RecEvent[];
  /** Plain lines on what was seen and left out (a password field, a private tab), each said once. */
  left: string[];
}

export const newRecording = (now: number): Recording => ({ startedAt: now, events: [], left: [] });

// ------------------------------------------------------------------ what may be kept

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);

/** Keys of a field that holds a secret, a payment detail or a one-time code. */
const SENSITIVE_KEY = /pass(word|wd|code|phrase)?$|^pass|password|passcode|^pin$|pin(code|number)?$|otp|one.?time|totp|hotp|2fa|mfa|verif(y|ication).?code|security.?code|auth.?code|cvv|cvc|csc|card.?(number|no|num)?$|^card|cc.?(num|number)|credit|iban|routing|account.?(number|no)|sort.?code|secret|token|api.?key|private.?key|credential|ssn/i;
/** Formats a schema uses for such a field. */
const SENSITIVE_FORMAT = /password|secret|card|credit|payment|otp|one.?time|cvc|cvv|pin/i;

/**
 * True when the digits (spaces and dashes ignored) pass the Luhn check of a card number, or (round two hundred and fifteen)
 * when the whole value is a card number by Stain's rule (./stainNumber.ts `numberKind`): written with dots, slashes,
 * underscores, fullwidth signs or mixed separators, it is never kept, as one with spaces is not.
 */
export function looksLikeCardNumber(v: string): boolean {
  const d = v.replace(/[\s-]/g, "");
  return (/^\d{13,19}$/.test(d) && luhn(d)) || numberKind(v) === "card";
}

/**
 * Does a text hold a card number anywhere in it: a run of digits, spaces or dashes that reads as one (as the bar's answers,
 * words, fills and previews have always looked), or (round two hundred and fifteen) any card number Stain's rule finds in
 * text (./stainNumber.ts `cardNumbersIn`), however its digits are separated.
 */
export function hasCardNumberIn(s: string): boolean {
  return (s.match(/\d[\d -]{11,22}\d/g) ?? []).some(looksLikeCardNumber) || cardNumbersIn(s).length > 0;
}

/** Is this field one a recording must never keep? By its key, its schema, or a value that is plainly a card number. */
export function isSensitiveField(key: string, schema: unknown, value: unknown): boolean {
  if (SENSITIVE_KEY.test(key)) return true;
  if (isObj(schema)) {
    if (schema.writeOnly === true || schema["x-secret"] === true || schema["x-sensitive"] === true) return true;
    if (typeof schema.format === "string" && SENSITIVE_FORMAT.test(schema.format)) return true;
    if (typeof schema.autocomplete === "string" && /password|cc-|one-time-code/i.test(schema.autocomplete)) return true;
  }
  return typeof value === "string" && looksLikeCardNumber(value);
}

/** A JSON-safe copy of a recorded value, strings cut to a size a recipe can hold. Functions and the like are dropped. */
function cleanValue(v: unknown, depth = 0): unknown {
  if (typeof v === "string") return v.length > MAX_VALUE_LEN ? v.slice(0, MAX_VALUE_LEN) : v;
  if (typeof v === "number") return Number.isFinite(v) ? v : undefined;
  if (typeof v === "boolean" || v === null) return v;
  if (depth > 4) return undefined;
  if (Array.isArray(v)) return v.slice(0, 50).map((x) => cleanValue(x, depth + 1)).filter((x) => x !== undefined);
  if (isObj(v)) {
    const out: Record<string, unknown> = {};
    for (const [k, x] of Object.entries(v)) {
      const c = cleanValue(x, depth + 1);
      if (c !== undefined) out[k] = c;
    }
    return out;
  }
  return undefined;
}

/** Does any key anywhere in this value name a secret, or any string in it read as a card number? */
function hasSensitiveInside(v: unknown, depth = 0): boolean {
  if (depth > 5) return false;
  if (typeof v === "string") return looksLikeCardNumber(v);
  if (Array.isArray(v)) return v.some((x) => hasSensitiveInside(x, depth + 1));
  if (isObj(v)) return Object.entries(v).some(([k, x]) => isSensitiveField(k, undefined, x) || hasSensitiveInside(x, depth + 1));
  return false;
}

export interface ActionSeen {
  appId?: string;
  appName?: string;
  id: string;
  title?: string;
  sideEffect?: string;
  /** The action's input schema, when known. */
  schema?: unknown;
}

/**
 * An app action the person ran, as a recording keeps it, or why it was left out. The values of a sensitive field are never
 * kept: the whole step is left out, so a recipe never carries them and never asks for them in a plain text box.
 */
export function captureAction(a: ActionSeen, input: Record<string, unknown>, at: number, opts: { ask?: boolean } = {}): { event: RecEvent } | { left: string } {
  const title = (a.title ?? a.id).slice(0, 80);
  if (a.appId === RECIPES_APP || a.id.startsWith("recipes.")) return { left: "Recipes' own actions (saving or running a recipe) are not recorded." };
  const props = isObj(a.schema) && isObj(a.schema.properties) ? a.schema.properties : {};
  for (const [k, v] of Object.entries(input)) {
    if (isSensitiveField(k, props[k], v) || hasSensitiveInside(v)) return { left: `“${title}” was left out: it has a password, card or code field, which is never recorded.` };
  }
  for (const [k, p] of Object.entries(props)) if (isSensitiveField(k, p, undefined) && input[k] !== undefined) return { left: `“${title}” was left out: it has a password, card or code field, which is never recorded.` };
  const clean = cleanValue(input);
  const enums: Record<string, string[]> = {};
  for (const [k, p] of Object.entries(props)) {
    if (isObj(p) && Array.isArray(p.enum) && p.enum.length && p.enum.every((e) => typeof e === "string")) enums[k] = (p.enum as string[]).slice(0, 20);
  }
  return {
    event: {
      kind: "action", at, appId: a.appId ?? "", appName: a.appName ?? a.appId ?? "an app", action: a.id, title,
      ...(a.sideEffect ? { sideEffect: a.sideEffect } : {}),
      input: isObj(clean) ? clean : {},
      ...(Object.keys(enums).length ? { enums } : {}),
      ...(opts.ask ? { ask: true as const } : {}),
    },
  };
}

// ------------------------------------------------------------------ steps that send, delete or approve

/**
 * Words of an action or a page that send, post, delete or approve, or do something as final. Deliberately wide, like the remote
 * hand's: a move left unoffered costs a press, a wrong one cannot be taken back. Each word is matched whole, in the forms it
 * takes in a title or an id ("delete", "deletes", "deleted", "deleting", "deletion"; "remove", "removal"; "resend", "unshare").
 * Shared with Tab for the desk (state/deskTab.ts), which never suggests such a step.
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
export const NEVER = new RegExp(`\\b(?:(?:re|un)?(?:${NEVER_WORDS.map(formsOf).join("|")})|sent|paid|bought|signature)\\b`, "i");

/** Split an id like `mail.sendDraft.v1` or a path like `/items/delete-all` into words. */
export const wordsOf = (s: string): string => s.replace(/([a-z0-9])([A-Z])/g, "$1 $2").replace(/[._\-/?=&+:]+/g, " ");

/** Does this id or title read like it sends, posts, deletes, pays, submits or approves? */
export const readsAsFinal = (s: string | undefined): boolean => !!s && NEVER.test(wordsOf(s));

/**
 * Must a step the person did inside an app's own screen (`mini.actions.did`) ask again before it at every run of the recipe?
 * The shell never sees whether that screen asked first, so it treats such a step as the command bar's confirm would: yes for an
 * action that sends out (`external`), deletes (`destructive`) or does not say what it changes, for one whose top-bar entry
 * declares a `confirm`, and for one whose id or title reads like it sends, posts, deletes, pays, submits or approves. Such a
 * step is never recorded as one that skips the question.
 */
export function appStepAsks(def: { id: string; title?: string; sideEffect?: string }, declaresConfirm: boolean): boolean {
  if (def.sideEffect !== "none" && def.sideEffect !== "local") return true;
  return declaresConfirm || readsAsFinal(def.id) || readsAsFinal(def.title);
}

const TOKEN_PARAM = /token|key|code|secret|sig|signature|session|sid|auth|pass|otp|nonce|state|ticket|credential/i;

/**
 * The address a recording keeps: web addresses only, without a sign-in part (user:pass@), without a fragment, and without query
 * values that look like a token, a key or a code. Undefined for anything else.
 */
export function recordableUrl(raw: unknown): string | undefined {
  if (typeof raw !== "string" || !raw || raw.length > 4096) return undefined;
  let u: URL;
  try { u = new URL(raw); } catch { return undefined; }
  if (u.protocol !== "http:" && u.protocol !== "https:") return undefined;
  u.username = "";
  u.password = "";
  u.hash = "";
  for (const k of [...u.searchParams.keys()]) if (TOKEN_PARAM.test(k)) u.searchParams.delete(k);
  const out = u.toString();
  return out.length <= MAX_VALUE_LEN ? out : undefined;
}

/**
 * Add one event to a recording (a new object), applying the recording's own tidying: the same address twice in a row in one
 * pane is one step, two loads in one pane within NAV_MERGE_MS keep the later (a redirect), and an app opened again right away
 * is one open. Past MAX_EVENTS, the event is counted in `left` once.
 */
export function addEvent(rec: Recording, ev: RecEvent): Recording {
  const last = rec.events[rec.events.length - 1];
  if (ev.kind === "navigate" && last?.kind === "navigate" && last.appId === ev.appId && last.pane === ev.pane) {
    if (last.url === ev.url) return rec;
    if (ev.at - last.at <= NAV_MERGE_MS) return { ...rec, events: [...rec.events.slice(0, -1), ev] };
  }
  if (ev.kind === "open" && last?.kind === "open" && last.appId === ev.appId && last.viewId === ev.viewId && ev.at - last.at <= NAV_MERGE_MS) return rec;
  if (rec.events.length >= MAX_EVENTS) return noteLeft(rec, `Only the first ${MAX_EVENTS} things you did were kept.`);
  return { ...rec, events: [...rec.events, ev] };
}

/** Add a "left out" line once. */
export function noteLeft(rec: Recording, line: string): Recording {
  return rec.left.includes(line) ? rec : { ...rec, left: [...rec.left, line] };
}

export const PRIVATE_LEFT = "A private tab or view was not recorded.";

// ------------------------------------------------------------------ the draft

export type Seg = { text: string } | { param: string };
export interface DraftField { key: string; label: string; parts: Seg[] }
export interface DraftStep {
  id: string;
  kind: RecEvent["kind"];
  appId: string;
  appName: string;
  /** What the card says it did ("Open a page", the action's title, "Opened Notes"). */
  title: string;
  /** The action the step runs; absent for a card that is only shown. */
  action?: string;
  sideEffect?: string;
  /** String fields: fixed text and highlighted values. */
  fields: DraftField[];
  /** Everything else in the action's input, kept as recorded. */
  fixed: Record<string, unknown>;
  /** False: shown on the card but not saved as a step (opening a pane). */
  runnable: boolean;
  /** A plain line under the card, when there is something to know. */
  note?: string;
  /** Confirmed when it was done: saved as a step that asks again at every run (Recipes' `ask`). */
  ask?: true;
}
export interface DraftParam {
  id: string;
  /** The input's name in the recipe (`{{name}}`). */
  name: string;
  label: string;
  /** The value as recorded: the input's default, or the fixed text. */
  value: string;
  type: "text" | "url" | "choice";
  options?: string[];
  /** An input asked for at each run (true) or the recorded value, fixed (false). */
  input: boolean;
  /** Why it started where it did, in a few words. */
  why: string;
  /** Can't be fixed: a value with `{{` in it would be read as a template, so it stays an input that defaults to itself. */
  locked?: boolean;
}
export interface Draft { startedAt: number; title: string; steps: DraftStep[]; params: DraftParam[]; left: string[] }

const NAMEY_KEYS = /^(url|href|link|address|q|query|search|term|keywords?|title|name|subject|to|recipient|path|file|filename|folder|id|ref|date|day|when|due|amount|price|total|city|place|location|vendor|customer|client|project|topic)$/i;
const DATE_RE = /^(\d{4}-\d{2}-\d{2}([ T]\d{2}:\d{2}(:\d{2})?)?|\d{1,2}[/.]\d{1,2}[/.]\d{2,4})$/;
const AMOUNT_RE = /^[£$€¥₹]?\s?-?\d[\d,]*(\.\d+)?\s?(%|[£$€¥₹]|usd|eur|gbp|inr)?$/i;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** Why a value starts as an input, or undefined to start fixed. */
function inputReason(key: string, value: string, places: number, isEnum: boolean): string | undefined {
  if (places > 1) return `used in ${places} places`;
  if (isEnum) return undefined;
  if (/^https?:\/\//i.test(value)) return "a web address";
  if (DATE_RE.test(value)) return "looks like a date";
  if (AMOUNT_RE.test(value)) return "looks like a number or amount";
  if (EMAIL_RE.test(value)) return "an email address";
  if (NAMEY_KEYS.test(key)) return `typed into “${humanize(key)}”`;
  return undefined;
}

const LABELS: Record<string, string> = { url: "Web address", q: "Search", query: "Search", to: "To" };

/** A recipe input name (Recipes: a letter, then letters, digits or _, at most 32) from a field key, unique among `taken`. */
export function inputName(key: string, taken: ReadonlySet<string>): string {
  const words = key.replace(/([a-z0-9])([A-Z])/g, "$1 $2").split(/[^A-Za-z0-9]+/).filter(Boolean);
  let base = words.map((w, i) => (i === 0 ? w.toLowerCase() : `${(w[0] ?? "").toUpperCase()}${w.slice(1).toLowerCase()}`)).join("").replace(/^[^a-z]+/, "");
  base = (base || "value").slice(0, 28);
  if (!taken.has(base)) return base;
  for (let n = 2; ; n++) if (!taken.has(`${base}${n}`)) return `${base}${n}`;
}

/** Does `needle` stand as a whole word (or words) inside `hay`? */
function wordIndex(hay: string, needle: string, from = 0): number {
  let i = hay.indexOf(needle, from);
  while (i >= 0) {
    const before = i === 0 ? "" : hay[i - 1] ?? "";
    const after = hay[i + needle.length] ?? "";
    if (!/[\p{L}\p{N}]/u.test(before) && !/[\p{L}\p{N}]/u.test(after)) return i;
    i = hay.indexOf(needle, i + 1);
  }
  return -1;
}

/** Split `text` around every whole-word occurrence of the params' values (longest first). */
function linkParts(text: string, params: readonly DraftParam[]): Seg[] {
  const sorted = [...params].sort((a, b) => b.value.length - a.value.length);
  let segs: Seg[] = [{ text }];
  for (const p of sorted) {
    const next: Seg[] = [];
    for (const s of segs) {
      if (!("text" in s)) { next.push(s); continue; }
      let rest = s.text;
      let at = wordIndex(rest, p.value);
      while (at >= 0) {
        if (at > 0) next.push({ text: rest.slice(0, at) });
        next.push({ param: p.id });
        rest = rest.slice(at + p.value.length);
        at = wordIndex(rest, p.value);
      }
      if (rest) next.push({ text: rest });
    }
    segs = next;
  }
  return segs;
}

const host = (url: string) => { try { return new URL(url).host.replace(/^www\./, ""); } catch { return url; } };

/** What one step is called on its card and in the saved recipe. */
function stepTitle(ev: RecEvent): string {
  if (ev.kind === "navigate") return `Open ${host(ev.url)}`;
  if (ev.kind === "open") return `Opened ${ev.appName}`;
  return ev.title;
}

/**
 * The draft Mini shows when recording stops: one card per thing done, in order, and the values it thinks are inputs.
 * Local rules only (see the top of this file). Pure: the same recording gives the same draft.
 */
export function draftFrom(rec: Recording): Draft {
  // An app opened just before a page loads in it is the same step as the page.
  const events = rec.events.filter((e, i) => {
    const next = rec.events[i + 1];
    return !(e.kind === "open" && next?.kind === "navigate" && next.appId === e.appId && next.at - e.at <= NAV_MERGE_MS);
  });

  // 1. Every top-level string value, with where it is used.
  interface Slot { step: number; key: string; value: string; isEnum: boolean; options?: string[] }
  const slots: Slot[] = [];
  events.forEach((e, step) => {
    if (e.kind === "navigate") slots.push({ step, key: "url", value: e.url, isEnum: false });
    else if (e.kind === "action") {
      for (const [key, v] of Object.entries(e.input)) {
        if (typeof v !== "string" || !v.trim()) continue;
        const options = e.enums?.[key];
        slots.push({ step, key, value: v, isEnum: !!options, ...(options ? { options } : {}) });
      }
    }
  });

  // 2. One param per distinct short value. A value that holds another, shorter one is not a param itself: it is linked text.
  const whole = [...new Set(slots.filter((s) => s.value.length <= MAX_PARAM_LEN && s.value.trim().length >= 1).map((s) => s.value))];
  // A word that turns up in more than one step without being a whole value anywhere (a vendor in an address and in a note's
  // title) is a value of its own. Only names and codes count: a word with a capital letter, or a number of four digits or more,
  // so ordinary lower-case words ("invoices", "check") never become inputs by accident.
  const wordSteps = new Map<string, Set<number>>();
  for (const s of slots) {
    for (const raw of s.value.split(/[^\p{L}\p{N}'’_-]+/u)) {
      const w = raw.replace(/^[-'’_]+|[-'’_]+$/g, "");
      if (w.length < 3 || !(/\p{Lu}/u.test(w) || /\p{N}{4,}/u.test(w)) || whole.includes(w)) continue;
      const set = wordSteps.get(w) ?? new Set<number>();
      set.add(s.step);
      wordSteps.set(w, set);
    }
  }
  const shared = [...wordSteps].filter(([, steps]) => steps.size > 1).map(([w]) => w);
  const candidates = [...whole, ...shared];
  // A value can be linked inside longer text when it has a letter or digit, is at least 3 long, and is not one of an action's
  // fixed choices ("toast", "ask"), which would otherwise turn up inside ordinary words of a note.
  const enumOnly = new Set(whole.filter((v) => slots.filter((s) => s.value === v).every((s) => s.isEnum)));
  const linkable = (v: string) => /[\p{L}\p{N}]/u.test(v) && v.trim().length >= 3 && !enumOnly.has(v);
  const holdsAnother = (v: string) => candidates.some((o) => o !== v && o.length < v.length && linkable(o) && wordIndex(v, o) >= 0);
  const taken = new Set<string>();
  const params: DraftParam[] = [];
  for (const value of candidates) {
    if (holdsAnother(value)) continue;
    const uses = slots.filter((s) => s.value === value);
    const within = slots.filter((s) => s.value !== value && linkable(value) && wordIndex(s.value, value) >= 0);
    const first = uses[0] ?? within[0];
    if (!first) continue;
    // Places: the steps it stands in whole, plus the longer values it sits inside.
    const places = new Set(uses.map((u) => u.step)).size + within.length;
    const isEnum = uses.length > 0 && uses.every((u) => u.isEnum);
    const locked = value.includes("{{");
    const why = locked ? "has {{ in it, so it stays an input" : inputReason(first.key, value, places, isEnum);
    // A shared word is named for what it is, not for the field it was found in.
    const key = uses.length ? (first.key === "url" && !/^https?:/i.test(value) ? "value" : first.key) : "repeated";
    const name = inputName(key, taken);
    taken.add(name);
    const type: DraftParam["type"] = /^https?:\/\//i.test(value) ? "url" : isEnum && first.options ? "choice" : "text";
    params.push({
      id: `p${params.length + 1}`, name, label: uses.length ? (LABELS[first.key] ?? humanize(first.key)) : "Repeated value", value, type,
      ...(type === "choice" && first.options ? { options: first.options } : {}),
      input: locked || !!why, why: why ?? (isEnum ? "one of the action's own choices" : "kept as you did it"),
      ...(locked ? { locked: true } : {}),
    });
  }

  // 3. The cards.
  const steps: DraftStep[] = events.map((e, i) => {
    const base = { id: `s${i + 1}`, kind: e.kind, appId: e.appId, appName: e.appName, title: stepTitle(e) };
    if (e.kind === "open") {
      return { ...base, fields: [], fixed: {}, runnable: false, note: "Shown for the record: a recipe can't open panes yet, so this is not saved as a step." };
    }
    const entries: [string, unknown][] = e.kind === "navigate" ? [["url", e.url]] : Object.entries(e.input);
    const fields: DraftField[] = [];
    const fixed: Record<string, unknown> = {};
    for (const [key, v] of entries) {
      if (typeof v !== "string" || !v.trim()) { fixed[key] = v; continue; }
      const whole = params.find((p) => p.value === v);
      const parts = whole ? [{ param: whole.id }] : v.length <= MAX_PARAM_LEN ? linkParts(v, params.filter((p) => linkable(p.value))) : [{ text: v }];
      fields.push({ key, label: e.kind === "navigate" ? "Web address" : humanize(key), parts });
    }
    const side = e.kind === "action" ? e.sideEffect : "local";
    const ask = e.kind === "action" && e.ask === true;
    const notes = [
      side === "external" || side === "destructive"
        ? `This step ${side === "external" ? "sends something out of Mini" : "deletes"}, so it runs only if you set the recipe to Full; it is saved in Ask, where it is skipped and the run says so.`
        : "",
      ask ? "You confirmed this when you did it, so the recipe asks you again before this step every time it runs; a run that can't ask (a routine) skips it." : "",
    ].filter(Boolean);
    return {
      ...base, action: e.kind === "navigate" ? NAVIGATE_ACTION : e.action, ...(side ? { sideEffect: side } : {}),
      fields, fixed, runnable: true, ...(notes.length ? { note: notes.join(" ") } : {}), ...(ask ? { ask: true as const } : {}),
    };
  });

  const usedIds = new Set(steps.flatMap((s) => s.fields.flatMap((f) => f.parts.flatMap((p) => ("param" in p ? [p.param] : [])))));
  return { startedAt: rec.startedAt, title: draftTitle(steps), steps, params: params.filter((p) => usedIds.has(p.id)), left: [...rec.left] };
}

/** A first title for the recipe, from its steps ("Open example.com, then Create a note"). The person can change it. */
export function draftTitle(steps: readonly DraftStep[]): string {
  const run = steps.filter((s) => s.runnable);
  if (!run.length) return "Recorded recipe";
  const [a, b] = run;
  const t = run.length === 1 || !b ? (a?.title ?? "") : run.length === 2 ? `${a?.title}, then ${b.title}` : `${a?.title} and ${run.length - 1} more steps`;
  return t.slice(0, 80);
}

// ------------------------------------------------------------------ editing the draft

/** Tap a highlighted value: an input becomes fixed, a fixed value becomes an input. A locked one stays an input. */
export function toggleParam(d: Draft, id: string): Draft {
  return { ...d, params: d.params.map((p) => (p.id === id && !p.locked ? { ...p, input: !p.input } : p)) };
}

/** Take a card out of the draft (over-recorded, or not wanted). Values only it used go with it. */
export function removeStep(d: Draft, id: string): Draft {
  const steps = d.steps.filter((s) => s.id !== id);
  const used = new Set(steps.flatMap((s) => s.fields.flatMap((f) => f.parts.flatMap((p) => ("param" in p ? [p.param] : [])))));
  return { ...d, steps, params: d.params.filter((p) => used.has(p.id)) };
}

/** The params a runnable step uses that will be asked for at each run, in first-use order. */
export function draftInputs(d: Draft): DraftParam[] {
  const order: string[] = [];
  for (const s of d.steps) if (s.runnable) for (const f of s.fields) for (const p of f.parts) if ("param" in p && !order.includes(p.param)) order.push(p.param);
  return order.map((id) => d.params.find((p) => p.id === id)).filter((p): p is DraftParam => !!p && p.input);
}

/** Why the draft can't be saved yet, or null. */
export function saveProblem(d: Draft, title: string): string | null {
  const run = d.steps.filter((s) => s.runnable).length;
  if (!title.trim()) return "Give the recipe a name.";
  if (!run) return "Nothing here can be saved as a step yet. Run an app's action from the command bar or open a page in Browser while recording.";
  if (run > MAX_STEPS) return `A recipe holds at most ${MAX_STEPS} steps; this one has ${run}. Remove some cards.`;
  const n = draftInputs(d).length;
  if (n > MAX_INPUTS) return `A recipe asks for at most ${MAX_INPUTS} inputs; this one has ${n}. Tap some values to keep them fixed.`;
  return null;
}

const CATEGORY_OF: Record<string, string> = {
  [MINI.browser]: "browser", [MINI.notes]: "notes",
  [MINI.terminal]: "developer", [MINI.editor]: "developer", [MINI.teamboard]: "team",
};

const slug = (s: string) => s.toLowerCase().normalize("NFKD").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 40) || "recipe";

/**
 * The recipe to hand to `recipes.save.v1`: the runnable cards as steps, a fixed value written as it was recorded, an input as
 * `{{name}}` with the recorded value as its default. Steps only (no agent prompt), and in Ask mode: changes inside Mini go ahead,
 * anything that sends data out or deletes is skipped unless the person later sets the recipe to Full themselves. Its id is new
 * (the name plus the time), so saving never replaces a recipe that is already there.
 */
export function toRecipe(d: Draft, title: string, now: number): Record<string, unknown> {
  const byId = new Map(d.params.map((p) => [p.id, p]));
  const run = d.steps.filter((s) => s.runnable && s.action);
  const text = (parts: readonly Seg[]) => parts.map((p) => {
    if ("text" in p) return p.text;
    const q = byId.get(p.param);
    return !q ? "" : q.input ? `{{${q.name}}}` : q.value;
  }).join("");
  const steps = run.map((s) => ({
    label: s.title.slice(0, 60),
    action: s.action,
    input: { ...s.fixed, ...Object.fromEntries(s.fields.map((f) => [f.key, text(f.parts)])) },
    // A step confirmed when it was done asks again before it runs, every run (Recipes' own `ask`); it never skips that.
    ...(s.ask ? { ask: true } : {}),
  }));
  const inputs = draftInputs(d).map((p) => ({
    name: p.name, label: p.label.slice(0, 60), type: p.type, required: true, default: p.value,
    ...(p.type === "choice" && p.options ? { options: p.options } : {}),
  }));
  const apps = [...new Set(d.steps.map((s) => s.appId).filter((a) => /^[a-z0-9.-]{3,100}$/.test(a)))].slice(0, 8);
  const cats = [...new Set(run.map((s) => CATEGORY_OF[s.appId] ?? "other"))];
  const day = localDay(d.startedAt);
  return {
    id: `${slug(title)}-${now.toString(36).slice(-6)}`,
    title: title.trim().slice(0, 80),
    description: `Recorded by doing on ${day}: ${steps.length} step${steps.length === 1 ? "" : "s"}${inputs.length ? `, ${inputs.length} input${inputs.length === 1 ? "" : "s"}` : ""}.`,
    icon: "wand",
    category: cats.length === 1 ? cats[0] : "other",
    inputs,
    prompt: "",
    steps,
    apps,
    actions: [...new Set(steps.map((s) => s.action))],
    mode: "ask",
  };
}
