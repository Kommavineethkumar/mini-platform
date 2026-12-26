// The steps of a page check: what the person did, as short sentences, and the rules for joining what the page noted into them
// (a field typed in twice is one step, a page that moves on after a press belongs to that press). Pure.
import { cleanTarget, kindOf, nameFor, quoted } from "./locate";
import { clean, cleanValue, keepUrl, mustNotKeep, pageMustNotKeep } from "./redact";
import type { Target } from "./wire";

export type SecretKind = "password" | "card" | "code" | "secret";
/** What must be true. `count` and `gone` and `visible` and `text` and `value` are about a part of the page; `url` is about its address. */
export type Must =
  | { is: "text"; target: Target; text: string }
  | { is: "visible"; target: Target }
  | { is: "gone"; target: Target }
  | { is: "value"; target: Target; text: string }
  | { is: "ticked"; target: Target; on: boolean }
  | { is: "count"; target: Target; tag: string; n: number }
  | { is: "url"; text: string }
  /** Nothing the page asked a server for since the run began may have failed. */
  | { is: "calls" };

export type Step = { id: string } & (
  | { do: "open"; url: string }
  | { do: "click"; target: Target; twice?: true; moves?: true }
  | { do: "type"; target: Target; value: string }
  | { do: "choose"; target: Target; values: string[] }
  | { do: "tick"; target: Target; on: boolean }
  | { do: "press"; target: Target; key: string; moves?: true }
  | { do: "secret"; target: Target; what: SecretKind }
  | { do: "answer"; ask: "alert" | "confirm" | "prompt"; says: string; yes: boolean; value?: string }
  | { do: "keep"; target: Target; name: string }
  /** Something Mini could not see or cannot repeat; it is listed so the person knows, and passed over in a run. */
  | { do: "blind"; what: "frame" | "file"; host?: string }
  | { do: "check"; must: Must }
);
export type StepOf<K extends Step["do"]> = Extract<Step, { do: K }>;

export const STEPS_MAX = 100;
const KEYS = ["Enter", "Escape", "ArrowDown", "ArrowUp"];
const SECRETS: readonly SecretKind[] = ["password", "card", "code", "secret"];

/** What the page noted, still unchecked. */
export interface PageEvent { k: string; at?: number; url?: string; [key: string]: unknown }

/** A step from one page note, or null when there is nothing in it Mini can keep. Never throws. */
export function stepFrom(ev: PageEvent, id: string): Step | null {
  if (!ev || typeof ev !== "object") return null;
  if (ev.k === "blind") { const host = clean(ev.host, 120); return { id, do: "blind", what: ev.what === "file" ? "file" : "frame", ...(host ? { host } : {}) }; }
  if (ev.k === "answer") {
    if (ev.ask !== "alert" && ev.ask !== "confirm" && ev.ask !== "prompt") return null;
    const says = clean(ev.says, 200), value = cleanValue(ev.v);
    return { id, do: "answer", ask: ev.ask, says: pageMustNotKeep(says) ? "" : says, yes: ev.yes === true, ...(ev.ask === "prompt" && ev.yes === true && !mustNotKeep(value) ? { value } : {}) };
  }
  const target = cleanTarget(ev.t);
  if (!target) return null;
  switch (ev.k) {
    case "click": return { id, do: "click", target, ...(ev.twice === true ? { twice: true as const } : {}) };
    case "secret": return { id, do: "secret", target, what: SECRETS.includes(ev.what as SecretKind) ? (ev.what as SecretKind) : "secret" };
    case "type": {
      const value = cleanValue(ev.v);
      // A card number or a key typed into an ordinary-looking field is treated like one typed into its own.
      return mustNotKeep(value) ? { id, do: "secret", target, what: "secret" } : { id, do: "type", target, value };
    }
    case "choose": { const values = Array.isArray(ev.v) ? ev.v.map((x) => clean(x, 200)).filter(Boolean).slice(0, 20) : []; return { id, do: "choose", target, values }; }
    case "tick": return { id, do: "tick", target, on: ev.on === true };
    case "press": return KEYS.includes(String(ev.key)) ? { id, do: "press", target, key: String(ev.key) } : null;
    default: return null;
  }
}

const sameTarget = (a: Target, b: Target): boolean => {
  const x = a.locators.find((l) => l.by === "css") ?? a.locators[0], y = b.locators.find((l) => l.by === "css") ?? b.locators[0];
  return a.role === b.role && x?.by === y?.by && x?.value === y?.value;
};

/** Add a step, joining it with the one before where the two are one thing to a person. */
export function addStep(steps: readonly Step[], next: Step): Step[] {
  const last = steps[steps.length - 1];
  const swap = () => [...steps.slice(0, -1), next];
  if (last) {
    if (next.do === "type" && last.do === "type" && sameTarget(last.target, next.target)) return swap();
    if (next.do === "secret" && (last.do === "secret" || last.do === "type") && sameTarget(last.target, next.target)) return swap();
    if (next.do === "choose" && last.do === "choose" && sameTarget(last.target, next.target)) return swap();
    if (next.do === "tick" && last.do === "tick" && sameTarget(last.target, next.target) && last.target.role !== "radio") return swap();
    // The browser reports a double press as a press, then the pair.
    if (next.do === "click" && next.twice && last.do === "click" && !last.twice && sameTarget(last.target, next.target)) return swap();
    if (next.do === "blind" && last.do === "blind" && last.what === next.what && last.host === next.host) return [...steps];
  }
  if (steps.length >= STEPS_MAX) return [...steps];
  return [...steps, next];
}

/** How long after a press a page that moves on is still that press's doing. */
export const MOVE_MS = 10_000;
/** A page opened from outside (typed, a bookmark) has no page that led to it; a link's page nearly always says where from. */
export interface Moved { url: string; at: number; /** The new page names the one it came from, or it is the same document. */ led: boolean; /** Back, Forward or Reload. */ again?: boolean }
/**
 * The tab shows another address. It belongs to the last press when that is the last step and it was a moment ago; else the person
 * went there, and it is a step of its own. `lastAt` is when the last step was made.
 */
export function addMove(steps: readonly Step[], m: Moved, lastAt: number, id: string): Step[] {
  const last = steps[steps.length - 1];
  const url = keepUrl(m.url), since = m.at - lastAt;
  const acted = last && (last.do === "click" || last.do === "press" || last.do === "answer");
  // Back, Forward and Reload are the person's own, unless a press did it (a "Back" link): then it is the first thing after it.
  if (acted && (m.again ? since < 2_000 && !("moves" in last && last.moves) : since < MOVE_MS && (m.led || since < 2_000))) {
    return last.do === "answer" || last.moves ? [...steps] : [...steps.slice(0, -1), { ...last, moves: true as const }];
  }
  // A list or a tick that sends its form by itself.
  if (last && (last.do === "choose" || last.do === "tick") && m.led && !m.again && since < 2_000) return [...steps];
  if (!url) return [...steps];
  // A redirect right after an address was opened: the address the person gave is the one to keep.
  if (last?.do === "open" && !m.again && since < 4_000) return [...steps];
  return addStep(steps, { id, do: "open", url });
}

// ------------------------------------------------------------------ blanks: {{email}}

export interface Blank { name: string; default?: string }
const BLANK = /\{\{\s*([a-z][a-z0-9_]{0,39})\s*\}\}/gi;
export const blankName = (s: string): string => s.toLowerCase().normalize("NFKD").replace(/[^a-z0-9]+/g, "_").replace(/^[^a-z]+|_+$/g, "").slice(0, 40).replace(/_+$/, "");
export const isBlankName = (s: string): boolean => /^[a-z][a-z0-9_]{0,39}$/.test(s);
export const blanksIn = (s: string): string[] => [...s.matchAll(BLANK)].flatMap((m) => (m[1] ? [m[1].toLowerCase()] : []));
/** Fill the blanks of a text. `missing` names the first one with no value. */
export function fillBlanks(s: string, values: Readonly<Record<string, string>>): { text: string; missing?: string } {
  let missing: string | undefined;
  const text = s.replace(BLANK, (_, raw: string) => { const n = raw.toLowerCase(); const v = Object.hasOwn(values, n) ? values[n] : undefined; if (v !== undefined) return v; missing ??= n; return ""; });
  return missing ? { text, missing } : { text };
}
/**
 * The address of an "open" step as it is kept: a web address, or one with blanks in it that would be one once they are filled
 * (`{{site}}/basket`, `https://{{host}}/basket`).
 */
export function openUrl(raw: unknown): string | undefined {
  if (typeof raw !== "string" || !blanksIn(raw).length) return keepUrl(raw);
  const url = raw.trim(), sample = url.replace(BLANK, "x");
  return url.length <= 2000 && !mustNotKeep(url) && keepUrl(/^\{\{/.test(url) ? `https://${sample}` : sample) ? url : undefined;
}
/** The texts of a step a person can edit and that may hold blanks. */
export function textsOf(s: Step): string[] {
  if (s.do === "type") return [s.value];
  if (s.do === "choose") return s.values;
  if (s.do === "open") return [s.url];
  if (s.do === "answer") return s.value === undefined ? [] : [s.value];
  if (s.do === "check" && "text" in s.must) return [s.must.text];
  return [];
}
/** The blanks the steps use that no earlier step fills by remembering a text, in order. */
export function blanksUsed(steps: readonly Step[]): string[] {
  const kept = new Set<string>(), out: string[] = [];
  for (const s of steps) {
    for (const t of textsOf(s)) for (const n of blanksIn(t)) if (!kept.has(n) && !out.includes(n)) out.push(n);
    if (s.do === "keep") kept.add(s.name);
  }
  return out;
}
/** The one text of a step that its Edit field changes; null when it has none. */
export const editable = (s: Step): string | null => (s.do === "choose" ? s.values[0] ?? "" : s.do === "check" && s.must.is === "count" ? String(s.must.n) : textsOf(s)[0] ?? null);
/** The step with that text changed, or a plain sentence saying why it can't be. */
export function withText(s: Step, raw: string): Step | string {
  const text = cleanValue(raw);
  if (mustNotKeep(text)) return "That looks like a card number or a key. A page check never keeps one.";
  switch (s.do) {
    case "type": return { ...s, value: text };
    case "choose": return text.trim() ? { ...s, values: [text.trim(), ...s.values.slice(1)] } : "Say which option to choose.";
    case "open": { const url = openUrl(text.trim()); return url ? { ...s, url } : "Give a web address that starts with http or https."; }
    case "answer": return { ...s, value: text };
    case "check": {
      if (s.must.is === "count") { const n = Number(text.trim()); return /^\d{1,4}$/.test(text.trim()) ? { ...s, must: { ...s.must, n } } : "Give a whole number."; }
      if ("text" in s.must) { const t = clean(text, 300); return t || s.must.is === "value" ? { ...s, must: { ...s.must, text: t } } : "Say what it must show."; }
      return s;
    }
    default: return s;
  }
}

// ------------------------------------------------------------------ the words

const SECRET_LINE: Record<SecretKind, string> = { password: "Your password goes here", card: "Your card details go here", code: "The code you are sent goes here", secret: "Something private goes here" };
const short = (s: string) => quoted(s.replace(/\s+/g, " ").trim(), 60);
/** A text as a sentence shows it. One that is only a blank reads as its name, so a value given for a run is never printed. */
function valueSaid(v: string): string {
  const only = /^\s*\{\{\s*([a-z][a-z0-9_]*)\s*\}\}\s*$/i.exec(v)?.[1];
  return only ? `your ${only.toLowerCase().replace(/_/g, " ")}` : v ? short(blanksNamed(v)) : "nothing";
}
/** A text with its blanks written as their names: "Welcome, your name". */
export const blanksNamed = (s: string): string => s.replace(BLANK, (_, n: string) => `your ${n.toLowerCase().replace(/_/g, " ")}`);
const inField = (t: Target) => (t.name ? `in ${t.name.length > 40 ? short(t.name) : t.name}` : "in a field with no name");
const pathSaid = (raw: string): string => { const url = blanksNamed(raw); if (blanksIn(raw).length) return url.replace(/^https?:\/\//, "").replace(/[?#].*$/, ""); try { const u = new URL(url); return u.host + (u.pathname === "/" ? "" : u.pathname); } catch { return url; } };
const rowSaid = (t: Target) => { const l = t.locators.find((x) => x.by === "row"); return l?.by === "row" && !t.locators.some((x) => x.by === "role" && x.of === 1) ? ` in the row ${short(l.row)}` : ""; };

export function mustLine(m: Must): string {
  switch (m.is) {
    case "text": return `Check that the page shows ${valueSaid(m.text)}`;
    case "visible": return `Check that ${nameFor(m.target)} is there`;
    case "gone": return `Check that ${nameFor(m.target)} is gone`;
    case "value": return `Check that ${m.target.name || "the field"} holds ${valueSaid(m.text)}`;
    case "ticked": return `Check that ${nameFor(m.target)} is ${m.on ? "ticked" : "not ticked"}`;
    case "count": return `Check that there ${m.n === 1 ? "is 1 row" : `are ${m.n} rows`}${m.target.name && m.target.name.length < 40 && m.target.role !== "table" && m.target.role !== "list" ? ` in ${nameFor(m.target)}` : ""}`;
    case "url": return `Check that the address contains ${valueSaid(m.text)}`;
    case "calls": return "Check that no call to a server failed";
  }
}
/** A step as a sentence: Click “Sign in”. */
export function stepLine(s: Step): string {
  switch (s.do) {
    case "open": return `Open ${pathSaid(s.url)}`;
    case "click": return `${s.twice ? "Double-click" : "Click"} ${s.target.name ? nameFor(s.target) : `a ${kindOf(s.target)}`}${rowSaid(s.target)}`;
    case "type": return s.value ? `Type ${valueSaid(s.value)} ${inField(s.target)}` : `Clear ${s.target.name || "a field"}`;
    case "choose": return s.values.length ? `Choose ${s.values.map(valueSaid).join(", ")} ${inField(s.target)}` : `Choose nothing ${inField(s.target)}`;
    case "tick": return s.target.role === "radio" ? `Choose ${nameFor(s.target)}` : `${s.on ? "Tick" : "Untick"} ${nameFor(s.target)}`;
    case "press": return `Press ${s.key === "ArrowDown" ? "the down arrow" : s.key === "ArrowUp" ? "the up arrow" : s.key} ${inField(s.target)}`;
    case "secret": return `${SECRET_LINE[s.what]}, ${inField(s.target)}`;
    case "answer": return s.ask === "alert" ? `Close the message${s.says ? ` ${short(s.says)}` : ""}` : `Answer ${s.says ? short(s.says) : "the page's question"} with ${s.ask === "prompt" && s.yes ? valueSaid(s.value ?? "") : s.yes ? "Continue" : "Cancel"}`;
    case "keep": return `Remember the text of ${nameFor(s.target)} as ${s.name.replace(/_/g, " ")}`;
    case "blind": return s.what === "file" ? "You chose a file. A page check can't choose files, so a run passes over this." : `You used a part of the page that comes from ${s.host || "another page"}. Mini can't see inside it, so a run passes over this.`;
    case "check": return mustLine(s.must);
  }
}
export const isCheck = (s: Step): boolean => s.do === "check";
/** "No call may fail", which holds for the whole run and so comes last. */
export const isCallsRule = (s: Step): boolean => s.do === "check" && s.must.is === "calls";
export function callsRule(steps: readonly Step[]): Step { let n = steps.length + 1; while (steps.some((s) => s.id === `s${n}`)) n++; return { id: `s${n}`, do: "check", must: { is: "calls" } }; }
/** Steps a person sees counted: everything but the ones a run passes over. */
export const countSteps = (steps: readonly Step[]): number => steps.filter((s) => s.do !== "blind").length;

// ------------------------------------------------------------------ what could be checked about a part that was pointed at

/** What the page said about the part the person pointed at, still unchecked. */
export interface Pointed { t?: unknown; text?: unknown; value?: unknown; ticked?: unknown; secret?: unknown; rows?: unknown }
export interface Choice { id: "text" | "visible" | "gone" | "value" | "ticked" | "count" | "url" | "keep"; label: string; /** The words the person can change before adding it. */ text?: string }
export interface PointedAt { target: Target; choices: Choice[]; build(id: Choice["id"], text: string): Must | { keep: string } | string }

/** The checks that make sense for that part, the likeliest first, and how to make each. Null when the part can't be found again. */
export function choicesFor(raw: Pointed | null | undefined, url: string): PointedAt | null {
  const target = cleanTarget(raw?.t);
  if (!raw || !target) return null;
  const text = clean(raw.text, 300), safeText = text && !pageMustNotKeep(text) ? text : "";
  const value = typeof raw.value === "string" ? clean(raw.value, 300) : undefined;
  const rows = raw.rows as { t?: unknown; tag?: unknown; n?: unknown } | undefined;
  const box = rows ? cleanTarget(rows.t) : null, tag = clean(rows?.tag, 40), n = typeof rows?.n === "number" && Number.isInteger(rows.n) && rows.n >= 0 && rows.n < 10_000 ? rows.n : -1;
  const path = (() => { try { const kept = keepUrl(url); if (!kept) return ""; const u = new URL(kept); return u.pathname + u.hash; } catch { return ""; } })();
  const choices: Choice[] = [];
  if (value !== undefined && !raw.secret && !mustNotKeep(value)) choices.push({ id: "value", label: "Holds this value", text: value });
  if (typeof raw.ticked === "boolean") choices.push({ id: "ticked", label: raw.ticked ? "Is ticked" : "Is not ticked" });
  if (safeText) choices.push({ id: "text", label: "Shows this text", text: safeText.length > 160 ? safeText.slice(0, 160).replace(/\s+\S*$/, "") : safeText });
  choices.push({ id: "visible", label: "Is on the page" }, { id: "gone", label: "Is gone, later on" });
  if (box && n >= 0 && /^[a-z][a-z0-9-]*$/.test(tag)) choices.push({ id: "count", label: "Has this many rows", text: String(n) });
  if (path) choices.push({ id: "url", label: "The page address contains", text: path });
  if (safeText) choices.push({ id: "keep", label: "Remember its text for later steps", text: blankName(target.name.length < 24 ? target.name : "") || "text" });
  return {
    target, choices,
    build(id, given) {
      const said = clean(given, 300);
      if (mustNotKeep(said)) return "That looks like a card number or a key. A page check never keeps one.";
      switch (id) {
        case "text": return said ? { is: "text", target, text: said } : "Say which text it must show.";
        case "value": return { is: "value", target, text: said };
        case "visible": return { is: "visible", target };
        case "gone": return { is: "gone", target };
        case "ticked": return { is: "ticked", target, on: raw.ticked === true };
        case "count": return box && /^\d{1,4}$/.test(said) ? { is: "count", target: box, tag, n: Number(said) } : "Give a whole number.";
        case "url": return said ? { is: "url", text: said } : "Say what the address must contain.";
        case "keep": { const name = blankName(said); return name ? { keep: name } : "Give it a name that starts with a letter."; }
      }
    },
  };
}

/** The check offered when a recording has none: the page's main heading, or where it ended. Null when neither says anything. */
export function suggestCheck(heading: { t?: unknown; text?: unknown } | null | undefined, url: string): Must | null {
  const target = cleanTarget(heading?.t), text = clean(heading?.text, 160);
  if (target && text && !pageMustNotKeep(text)) return { is: "text", target, text };
  try { const p = new URL(keepUrl(url) ?? "").pathname; return p.length > 1 && !mustNotKeep(p) ? { is: "url", text: p } : null; } catch { return null; }
}

// ------------------------------------------------------------------ steps read back from storage or a file

/** A step someone else may have written, checked field by field. Null when it is not one Mini could run. */
export function cleanStep(raw: unknown, id: string): Step | null {
  const r = raw as Record<string, unknown> | null;
  if (!r || typeof r !== "object") return null;
  const target = cleanTarget(r.target);
  const text = (v: unknown): string | null => { const t = cleanValue(v); return typeof v === "string" && !mustNotKeep(t) ? t : null; };
  switch (r.do) {
    case "open": { const url = openUrl(r.url); return url ? { id, do: "open", url } : null; }
    case "click": return target ? { id, do: "click", target, ...(r.twice === true ? { twice: true as const } : {}), ...(r.moves === true ? { moves: true as const } : {}) } : null;
    case "type": { const value = text(r.value); return target && value !== null ? { id, do: "type", target, value } : null; }
    case "choose": return target && Array.isArray(r.values) ? { id, do: "choose", target, values: r.values.map((v) => clean(v, 200)).filter((v) => v && !mustNotKeep(v)).slice(0, 20) } : null;
    case "tick": return target ? { id, do: "tick", target, on: r.on === true } : null;
    case "press": return target && KEYS.includes(String(r.key)) ? { id, do: "press", target, key: String(r.key), ...(r.moves === true ? { moves: true as const } : {}) } : null;
    case "secret": return target && SECRETS.includes(r.what as SecretKind) ? { id, do: "secret", target, what: r.what as SecretKind } : null;
    case "keep": { const name = String(r.name ?? ""); return target && isBlankName(name) ? { id, do: "keep", target, name } : null; }
    case "blind": { const host = clean(r.host, 120); return { id, do: "blind", what: r.what === "file" ? "file" : "frame", ...(host ? { host } : {}) }; }
    case "answer": { const s = stepFrom({ k: "answer", ask: r.ask, says: r.says, yes: r.yes, v: r.value }, id); return s; }
    case "check": {
      const m = r.must as Record<string, unknown> | null;
      if (!m || typeof m !== "object") return null;
      if (m.is === "calls") return { id, do: "check", must: { is: "calls" } };
      if (m.is === "url") { const t = text(m.text); return t ? { id, do: "check", must: { is: "url", text: clean(t, 300) } } : null; }
      const on = cleanTarget(m.target);
      if (!on) return null;
      if (m.is === "text" || m.is === "value") { const t = text(m.text); return t === null || (m.is === "text" && !t) ? null : { id, do: "check", must: { is: m.is, target: on, text: clean(t, 300) } }; }
      if (m.is === "visible" || m.is === "gone") return { id, do: "check", must: { is: m.is, target: on } };
      if (m.is === "ticked") return { id, do: "check", must: { is: "ticked", target: on, on: m.on === true } };
      if (m.is === "count" && typeof m.tag === "string" && /^[a-z][a-z0-9-]*$/.test(m.tag) && Number.isInteger(m.n) && (m.n as number) >= 0) return { id, do: "check", must: { is: "count", target: on, tag: m.tag, n: Math.min(9999, m.n as number) } };
      return null;
    }
    default: return null;
  }
}
