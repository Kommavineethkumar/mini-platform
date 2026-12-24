// Make a how-to guide (Labs, `labsGuide`): what the person did, as steps and plain sentences. Pure: no DOM, no SDK.
//
// Everything a page says is a stranger's text: `said` makes it one short plain line, and takes out addresses and numbers that are
// somebody's. What was typed is not known here, only which field it went into.
import type { Doc, Rect } from "../markup/model";
import { detailsIn } from "../markup/words";
import type { FieldKind, Press } from "./listen";

export const MAX_STEPS = 60;
export const NAME_MAX = 70;
export const TEXT_MAX = 300;
export const TITLE_MAX = 80;

/** Why a step's picture may not show what was pressed: nothing is hidden about it, the person decides. */
export type Late = "late" | "none";
export interface Did {
  id: string;
  kind: "open" | "press" | "type" | "pick" | "check" | "frame";
  text: string;
  /** The words in `text` that lead somewhere, and where. */
  link?: { words: string; url: string };
  /** What made it. */
  press?: Press;
  times: number;
  /** When the first of its presses was, and the last. */
  at: number; last: number;
  /** Then Enter was pressed. */
  enter?: true;
  /** A double press, counted as one until a third comes. */
  quick?: true;
  /** The picture of it (live.ts), once there is one. */
  shot?: string;
}

// ---------------------------------------------------------------- words from the page

/** A page's words as one plain line: no control or direction marks, no address or number of a person, no quotes that end ours. */
export function said(raw: string, max = NAME_MAX): string {
  // biome-ignore lint/suspicious/noControlCharactersInRegex: the rule is about control characters
  let s = raw.slice(0, 1000).replace(/[\u0000-\u001f\u007f-\u009f]/g, " ").replace(/[\u00ad\u200b-\u200f\u2028-\u202e\u2060-\u206f\ufeff\ufff9-\ufffb]/g, "").replace(/\s+/g, " ").trim();
  for (const d of detailsIn(s).sort((a, b) => b.from - a.from)) s = `${s.slice(0, d.from)}…${s.slice(d.to)}`;
  s = s.replace(/[“”„«»]/g, "’").replace(/"/g, "’");
  // Private use letters are an icon font's pictures.
  s = s.replace(/[\ue000-\uf8ff]/g, "").replace(/\s+/g, " ").trim();
  if (!/[\p{L}\p{N}+−–×÷<>?-]/u.test(s)) return "";
  const letters = [...s];
  return letters.length > max ? `${letters.slice(0, max).join("").replace(/\s+\S{0,16}$/, "").trim()}…` : s;
}
/** A field's label without what marks it as required. */
export const label = (raw: string): string => said(raw.replace(/\((required|optional)\)/gi, "").replace(/[\s:*]+$/g, "").replace(/^\s*\*\s*/, ""));
const quoted = (s: string) => `“${s}”`;

/** The site's name as an address line says it: "elmfieldhall.example/rooms". */
export function addressWords(url: string): string {
  try {
    const u = new URL(url), path = decodeURI(u.pathname).replace(/\/+$/, "").replace(/\/index\.html?$/i, "");
    return said(`${u.host.replace(/^www\./, "")}${path.length <= 40 ? path : ""}`, 90);
  } catch { return ""; }
}
/** A page's address as a guide may give it: no "?" part, which holds searches, sessions and people; and only the site when the path does too. */
export function guideAddress(url: string): string {
  let u: URL;
  try { u = new URL(url); } catch { return ""; }
  if (!/^https?:$/.test(u.protocol)) return "";
  let path = u.pathname;
  try { path = decodeURIComponent(path); } catch { /* as it is */ }
  const long = path.split("/").some((p) => p.length >= 24 && /\d/.test(p) && !/[-_ ].*[-_ ]/.test(p));
  return detailsIn(path.replace(/\//g, " ")).length || long ? `${u.origin}/` : `${u.origin}${u.pathname}`;
}

// ---------------------------------------------------------------- one press, one sentence

const TYPE: Record<Exclude<FieldKind, "">, string> = {
  text: "Fill in", long: "Write in", email: "Type your email in", tel: "Type your phone number in", search: "Type what you are looking for in", name: "Type your name in",
  password: "Type your password in", code: "Type your code in", card: "Type your card details in", date: "Choose a date in", file: "Choose a file for", range: "Set",
};
/** Without a name for the field. */
const TYPE_BARE: Record<Exclude<FieldKind, "">, string> = {
  text: "Fill in the marked field", long: "Write your text in the marked field", email: "Type your email", tel: "Type your phone number", search: "Type what you are looking for", name: "Type your name",
  password: "Type your password", code: "Type your code", card: "Type your card details", date: "Choose a date", file: "Choose a file", range: "Set the marked slider",
};

function howMany(n: number): string { return n < 2 ? "" : n === 2 ? " twice" : ` ${n} times`; }

export function sentence(d: Pick<Did, "kind" | "times" | "enter"> & { press: Press }): string {
  const p = d.press, field = p.field, end = d.enter ? ", then press Enter" : "";
  const typed = d.kind === "type" || d.kind === "pick" || d.kind === "check";
  const name = typed || p.role === "checkbox" || p.role === "radio" ? label(p.name) : said(p.name), near = said(p.near, 50);
  if (d.kind === "type" && field) return `${name ? `${TYPE[field]} ${quoted(name)}` : TYPE_BARE[field]}${end}`;
  if (d.kind === "pick") {
    const what = said(p.picked);
    return what ? `Choose ${quoted(what)}${name ? ` in ${quoted(name)}` : ""}` : name ? `Choose what fits in ${quoted(name)}` : "Choose what fits in the marked list";
  }
  if (d.kind === "check" || p.role === "checkbox" || p.role === "radio" || p.role === "menuitemcheckbox") {
    const thing = name ? quoted(name) : "the marked box";
    if (p.role === "radio") return `Choose ${name ? thing : "the marked answer"}${near && near !== name ? ` for ${quoted(near)}` : ""}`;
    // A tick says how it is after the press; a control drawn by the page says how it was before.
    return `${(d.kind === "check" ? p.on !== false : p.on !== true) ? "Tick" : "Untick"} ${thing}`;
  }
  if (d.kind === "frame") return name ? `Use the ${quoted(name)} part of the page` : "Use the marked part of the page";
  if (p.role === "switch") return `Turn ${p.on ? "off" : "on"} ${name ? quoted(name) : "the marked switch"}`;
  if (!name) return `Press the marked ${p.role === "link" ? "link" : "button"}${howMany(d.times)}`;
  if (p.role === "tab") return `Open the ${quoted(name)} tab`;
  if (p.role === "option" || p.role === "menuitem" || p.role === "menuitemradio") return `Choose ${quoted(name)}`;
  if (p.role === "summary" && p.on === false) return `Open ${quoted(name)}`;
  const goes = p.host ? `, which opens ${said(p.host.replace(/^www\./, ""), 60)}${p.newTab ? " in a new tab" : ""}` : p.newTab ? ", which opens a new tab" : "";
  return `Press ${quoted(name)}${near && near !== name && !name.includes(near) ? ` for ${quoted(near)}` : ""}${howMany(d.times)}${d.times > 1 ? "" : goes}`;
}

// ---------------------------------------------------------------- a queue of presses into steps

const near = (a: Rect, b: Rect) => Math.abs(a.x - b.x) < 6 && Math.abs(a.y - b.y) < 6;
/** The same thing: on the same page, of the same name, in the same place (or, for a field, by its name alone: a form can move as it is filled). */
const same = (a: Press, b: Press) => a.doc === b.doc && a.name === b.name && (near(a.rect, b.rect) || (!!a.field && a.field === b.field && !!a.name));
/** Two presses closer than this are one: a double press. */
export const DOUBLE = 500;
const KIND: Record<Press["kind"], Did["kind"]> = { press: "press", maybe: "press", type: "type", pick: "pick", check: "check", enter: "type", frame: "frame" };

const made = (press: Press, kind = KIND[press.kind], by: Partial<Did> = {}): Did => {
  const d = { id: press.id, kind, press, times: 1, at: press.t, last: press.t, ...by };
  return { ...d, text: sentence(d) };
};
const again = (d: Did, by: Partial<Did>): Did => { const next = { ...d, ...by }; return next.press ? { ...next, text: sentence({ ...next, press: next.press }) } : next; };

/**
 * A press that comes in late, when later ones are known (it waited in a site's own storage until the person came back there): in its place
 * by time, unless it was made out already.
 */
export function addLate(list: readonly Did[], p: Press): Did[] {
  if (list.length >= MAX_STEPS || list.some((d) => d.press && same(d.press, p) && Math.abs(d.at - p.t) < 3000)) return [...list];
  const i = list.findIndex((d) => d.at > p.t);
  return i < 0 ? add(list, p) : [...list.slice(0, i), made(p), ...list.slice(i)];
}

/** Add one press to the steps: joined to the last one when it is more of the same. */
export function add(list: readonly Did[], p: Press): Did[] {
  const last = list.at(-1), was = last?.press, head = list.slice(0, -1);
  if (last && was && same(was, p)) {
    if (p.kind === "enter") return last.kind === "type" ? [...head, again(last, { enter: true, last: p.t })] : list.length < MAX_STEPS ? [...list, made(p, "type", { enter: true })] : [...list];
    // Pressing a field and then filling it in is one thing; so is coming back to it.
    if (p.kind === "type") return [...head, last.kind === "type" ? last : again(last, { kind: "type", press: { ...p, rect: was.rect, n: was.n, sx: was.sx, sy: was.sy }, times: 1, last: p.t })];
    if (last.kind === "type") return [...list];
    // What counts of a choice is the last one.
    if (p.kind === "pick" || p.kind === "check") return last.kind === p.kind && p.kind === "check" && was.role !== "radio" ? head : [...head, again(last, { kind: p.kind, press: p, last: p.t })];
    if (last.kind === "press" && KIND[p.kind] === "press") {
      // A double press is one press. A third says that the person counts.
      if (last.times === 1 && !last.quick && p.t - last.at < DOUBLE) return [...head, { ...last, last: p.t, quick: true }];
      return [...head, again(last, { times: last.times + (last.quick && last.times === 1 ? 2 : 1), last: p.t })];
    }
    if (last.kind === "frame" && p.kind === "frame") return [...list];
  }
  // Another answer to the same question.
  if (last && was && p.kind === "check" && last.kind === "check" && p.role === "radio" && was.role === "radio" && p.doc === was.doc && p.near && p.near === was.near) return [...head, made(p)];
  if (list.length >= MAX_STEPS) return [...list];
  // Enter in a field that was filled before the guide began, or by a password manager.
  return [...list, made(p, undefined, p.kind === "enter" ? { enter: true } : {})];
}

export function openStep(id: string, url: string, at: number): Did | null {
  const to = guideAddress(url), words = addressWords(to);
  return words ? { id, kind: "open", text: `Open ${words}`, link: { words, url: to }, times: 1, at, last: at } : null;
}
/** How long after a press a new page still counts as what it did. */
export const LEADS = 4000;
/** Did the person go to this page some other way than by a press on the last one (typed its address, used a bookmark)? */
export const wentThere = (list: readonly Did[], born: number, before: { url: string; born: number } | null, url: string): boolean =>
  (!before || (before.url !== url && born - before.born > LEADS)) && !list.some((d) => born >= d.last - 300 && born - d.last < LEADS);

/** The guide's name as a start: what the last button said, when that reads as something one does. */
const VERBS = /^(add|apply|approve|ask|book|borrow|buy|cancel|change|check|choose|claim|close|compare|confirm|contact|copy|create|download|edit|export|file|find|get|hire|import|invite|join|make|move|open|order|pay|plan|post|print|publish|register|remove|rename|renew|rent|report|request|reserve|return|save|schedule|search|send|set|share|sign|start|submit|track|transfer|update|upload|view|write)\s+\S/i;
const doing = (n: string) => VERBS.test(n) && !n.endsWith("…") && n.split(" ").length <= 7;
/** `heads`: the headings of the pages gone through, in order. A page called "Book a room" says best what its steps do. */
export function suggestTitle(list: readonly Did[], heads: readonly string[], site: string): string {
  const pressed = list.filter((d) => d.kind === "press" && d.press && !d.press.field).map((d) => said(d.press?.name ?? "", 60)).reverse();
  const says = heads.map((n) => said(n, 60)).find(doing) ?? pressed.find(doing);
  const words = says ? `${says.charAt(0).toLowerCase()}${says.slice(1)}` : "";
  // "Request this booking" is about the page it is on; a guide is about any.
  return `How to ${words ? words.replace(/\b(this|my|your)\b/i, "a").replace(/\ba ([aeiou])/i, "an $1") : `use ${said(site, 50) || "this site"}`}`.slice(0, TITLE_MAX);
}

// ---------------------------------------------------------------- which picture shows a press

export interface ShotFacts {
  id: string; doc: string;
  /** When taking it began and ended, and how often the page had changed at the end. */
  from: number; to: number; n: number;
  /** What it shows, in page pixels. */
  area: Rect;
  words: readonly { t: string; r: Rect }[];
}
/** Where the pressed thing is in a picture: a thing that stays put while the page scrolls is moved along with it. */
export function placeIn(p: Pick<Press, "rect" | "fixed" | "sx" | "sy">, area: Rect): Rect {
  return p.fixed ? { ...p.rect, x: p.rect.x - p.sx + area.x, y: p.rect.y - p.sy + area.y } : p.rect;
}
const cut = (a: Rect, b: Rect) => Math.max(0, Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x)) * Math.max(0, Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y));
/** Is what was pressed in this picture: its place, and its words there when they can be seen. */
export function shows(s: Pick<ShotFacts, "area" | "words">, p: Press): boolean {
  const r = placeIn(p, s.area), size = r.w * r.h;
  if (!size || cut(r, s.area) < size * .6) return false;
  if (!p.seen) return true;
  const bare = (t: string) => t.toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");
  const want = new Set(p.name.split(/\s+/).map(bare).filter(Boolean));
  if (!want.size) return true;
  return s.words.some((w) => want.has(bare(w.t)) && cut(w.r, r) > 0);
}
/**
 * The picture for a press: the last one taken of that page before it that shows the thing pressed. Failing that the last one before
 * it, which `late` owns up to. Null when there is none yet.
 */
export function pickShot<T extends ShotFacts>(shots: readonly T[], p: Press): { shot: T; late: boolean } | null {
  const before = shots.filter((s) => s.doc === p.doc && (s.to <= p.t || s.n === p.n)).sort((a, b) => b.to - a.to);
  const good = before.find((s) => shows(s, p));
  if (good) return { shot: good, late: false };
  return before[0] ? { shot: before[0], late: true } : null;
}

// ---------------------------------------------------------------- a guide being edited

export interface Step {
  id: string; text: string; link?: { words: string; url: string };
  shot?: string;
  /** Said under the picture until the person has seen to it. */
  late?: Late;
  /** The ring, the covers, and the part to keep. */
  doc: Doc;
  /** The part that matters: the pressed thing with room around it. Null when the whole view is as good. */
  part: Rect | null;
  /** The person left the picture out. */
  bare?: true;
}
export interface Guide { title: string; steps: readonly Step[] }

/** The least a crop keeps around the pressed thing, in page pixels. */
const ROOM = 60;
/**
 * The pressed thing with generous surroundings, inside the picture: without the empty ground beside and below what is written there, and
 * without cutting a word in two. Null when that is nearly all of the picture.
 */
export function partAround(thing: Rect, area: Rect, words: readonly { r: Rect }[] = []): Rect | null {
  // What stands before a thing on its line often says what it is ("Extra tables  - 0 +"): that belongs to it.
  const from = Math.min(thing.x, ...words.map((q) => q.r).filter((q) => q.y + q.h / 2 > thing.y && q.y + q.h / 2 < thing.y + thing.h && q.x < thing.x && thing.x - q.x < 640).map((q) => q.x - 12));
  const r = { ...thing, x: Math.max(area.x, from), w: thing.x + thing.w - Math.max(area.x, from) };
  const w = Math.min(area.w, Math.max(r.w + 320, 700)), h = Math.min(area.h, Math.max(r.h + 240, 380));
  const hold = (v: number, low: number, high: number) => Math.min(Math.max(v, low), Math.max(low, high));
  // What is above a thing says what it is; what is below it seldom does.
  let x0 = hold(r.x + r.w / 2 - w / 2, area.x, area.x + area.w - w), y0 = hold(r.y + r.h / 2 - h * .62, area.y, area.y + area.h - h), x1 = x0 + w, y1 = y0 + h;
  const inside = () => words.map((q) => q.r).filter((q) => q.x < x1 && q.x + q.w > x0 && q.y < y1 && q.y + q.h > y0);
  /** The place nearest to `at` where an edge crosses no word, between what must stay in and the picture's own edge. */
  const free = (at: number, low: number, high: number, spans: readonly (readonly [number, number])[]): number => {
    for (let d = 0; d <= 320; d += 2) for (const v of [at + d, at - d]) if (v >= low && v <= high && (v === low || v === high || spans.every(([from, to]) => v <= from - 5 || v >= to + 5))) return v;
    return at;
  };
  const down = inside().map((q) => [q.y, q.y + q.h] as const);
  y0 = free(y0, area.y, Math.max(area.y, r.y - ROOM), down);
  y1 = free(y1, Math.min(area.y + area.h, r.y + r.h + ROOM), area.y + area.h, down);
  const across = words.map((q) => q.r).filter((q) => q.y < y1 && q.y + q.h > y0).map((q) => [q.x, q.x + q.w] as const);
  x0 = free(x0, area.x, Math.max(area.x, r.x - ROOM), across);
  x1 = free(x1, Math.min(area.x + area.w, r.x + r.w + ROOM), area.x + area.w, across);
  const seen = inside();
  if (seen.length) {
    x1 = Math.min(x1, Math.max(x0 + 420, r.x + r.w + ROOM, ...seen.map((q) => q.x + q.w + 40)));
    y1 = Math.min(y1, Math.max(r.y + r.h + ROOM, ...seen.map((q) => q.y + q.h + 32)));
  }
  return (x1 - x0) * (y1 - y0) > area.w * area.h * .85 ? null : { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
}

const swap = (steps: readonly Step[], i: number, by: Partial<Step>) => steps.map((s, k) => (k === i ? { ...s, ...by } : s));
export const setText = (g: Guide, i: number, text: string): Guide => ({ ...g, steps: swap(g.steps, i, { text: text.replace(/[\r\n]+/g, " ").slice(0, TEXT_MAX) }) });
export const setStep = (g: Guide, i: number, by: Partial<Step>): Guide => ({ ...g, steps: swap(g.steps, i, by) });
export const dropStep = (g: Guide, i: number): Guide => ({ ...g, steps: g.steps.filter((_, k) => k !== i) });
export function moveStep(g: Guide, i: number, to: number): Guide {
  if (to < 0 || to >= g.steps.length || to === i) return g;
  const steps = [...g.steps], [it] = steps.splice(i, 1);
  if (it) steps.splice(to, 0, it);
  return { ...g, steps };
}
/** Join a step to the one above it: both sentences, and one picture (the one above, which shows where to begin; else its own). */
export function joinStep(g: Guide, i: number): Guide {
  const a = g.steps[i - 1], b = g.steps[i];
  if (!a || !b) return g;
  const first = a.text.trim().replace(/[.,;]+$/, ""), then = b.text.trim(), text = !first ? then : !then ? first : `${first}, then ${then.charAt(0).toLowerCase()}${then.slice(1)}`;
  const from = a.shot && !a.bare ? a : b, link = a.link ?? b.link;
  const { shot: _s, late: _l, bare: _b, link: _k, ...rest } = a;
  const joined: Step = { ...rest, text: text.slice(0, TEXT_MAX), doc: from.doc, part: from.part, ...(from.shot ? { shot: from.shot } : {}), ...(from.late ? { late: from.late } : {}), ...(from.bare ? { bare: from.bare } : {}), ...(link ? { link } : {}) };
  return { ...g, steps: g.steps.flatMap((s, k) => (k === i - 1 ? [joined] : k === i ? [] : [s])) };
}

/**
 * The same words somewhere else: what a person covers in one picture is private in all of them. `hidden` are the words under their
 * cover, in order; the places of each run of the same words in `words`. Nothing for a word so common that it says nothing.
 */
export function sameWords<W extends { t: string; r: Rect }>(hidden: readonly { t: string }[], words: readonly W[]): W[][] {
  const bare = (t: string) => t.toLowerCase().replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, "");
  const want = hidden.map((w) => bare(w.t)).filter(Boolean);
  if (!want.length || want.length > 12 || want.join("").length < 4) return [];
  const list = words.map((w) => ({ w, b: bare(w.t) })).filter((x) => x.b), out: W[][] = [];
  for (let i = 0; i + want.length <= list.length; i++) {
    if (!want.every((t, k) => list[i + k]?.b === t)) continue;
    out.push(list.slice(i, i + want.length).map((x) => x.w));
    i += want.length - 1;
  }
  return out;
}
export const titleHost = (url: string): string => { try { return new URL(url).host.replace(/^www\./, ""); } catch { return ""; } };
