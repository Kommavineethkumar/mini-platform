// One card as SVG text, and how tall it needs to be. Canvas paints this text (paint.ts) and an exported picture holds it as it is, so a
// card looks the same in both. Everything a person or an agent wrote goes through `esc`.
import { day, num, shares } from "./amounts";
import { cross, esc, face, line, type Mood, tick } from "./art";
import { KINDS, picture } from "./catalog";
import { isHex } from "./kit";
import { drawMade, type MadeObject } from "./made";
import { C, FACES, NOTES, PAPER, PILLS, SHARE } from "./palette";
import type { CardBase, CheckState, StepState, ThoughtKind } from "./types";
import { CHECK_WORDS, STEP_WORDS } from "./words";
import { letters, rightToLeft, wrap } from "./wrap";

/** A card as Canvas stores it: what it is on the board, and the words and values an agent gave it. */
export interface CardFace extends CardBase {
  as: "goal" | "decision" | "part" | "check" | "step" | "thought";
  /** A part's kind or a thought's kind. */
  kind?: string;
  state?: StepState | CheckState;
  /** A step's number. */
  n?: number;
  /** A step that will ask the person first. */
  asks?: boolean;
  answer?: string;
  /** On the goal: how the agent is doing. */
  mood?: Mood;
  /** The name of the group a part belongs to. */
  group?: string;
  /** On a check: the number of the step that waits for it. */
  holds?: number;
  /** What `dress` (kit.ts) puts on it, so that it can be drawn on its own: the made object it shows and the colour behind it. */
  art?: MadeObject;
  color?: string;
  /** The fields a person changed since the agent last wrote the card, each with what it said before. Canvas sets it, never an agent. */
  edited?: Record<string, string>;
}
export type Measure = (text: string, size: number, weight: number) => number;
export interface Look {
  font: string;
  dark?: boolean;
  /** Today, to say which days have passed. */
  now?: number;
  lang?: string;
}
export interface Size { w: number; h?: number }
/** Cuts what is drawn next to a box with round corners. The painter reads `data-cut`; an exported file needs a real clip path. */
export type Cut = (x: number, y: number, w: number, h: number, r: number) => string;
const cutHere: Cut = (...box) => `data-cut="${box.join(" ")}"`;

const FACE_H = 92, SIDE_W = 88;
type Pill = keyof typeof PILLS.light;
const PILL_OF: Readonly<Record<string, Pill>> = { doing: "busy", run: "busy", done: "good", pass: "good", wait: "held", hold: "held", fail: "bad" };
const rect = (x: number, y: number, w: number, h: number, r: number, fill: string, more = ""): string => `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="${r}" fill="${fill}"${more}/>`;

/** The state of a card in words, or nothing when it has none or one this version does not know. */
export function stateWords(card: CardFace): string {
  const words: Readonly<Record<string, string>> = card.as === "check" ? CHECK_WORDS : STEP_WORDS, s = card.state;
  if (!s || !Object.hasOwn(words, s)) return "";
  return card.as === "step" && card.asks && s === "todo" ? `${words[s]}, will ask you` : words[s];
}
const holdsWords = (card: CardFace): string => (card.as === "check" && card.holds ? `${card.state === "pass" ? "For" : "Holds"} step ${card.holds}` : "");
/** The card in plain lines: for a build that cannot draw cards, for a screen reader, and for an agent reading the board back. */
export function cardWords(card: CardFace): string {
  const state = stateWords(card);
  return [card.title, state && `[${state}]`, card.when, card.value, card.note, ...Object.entries(card.facts ?? {}).map(([k, v]) => `${k}: ${v}`),
    card.answer && `Answer: ${card.answer}`, card.source && `Source: ${card.source}`, card.why && `Changed: ${card.why}`, card.by && `From ${card.by}`, holdsWords(card), card.group && `Group: ${card.group}`].filter(Boolean).join("\n");
}

/** One line that must fit in `w`: in smaller letters when it is too wide, and cut when it would have to be smaller than `least`. */
function fitLine(t: string, size: number, least: number, w: number, measure: (t: string, size: number) => number): [text: string, size: number] {
  const wide = measure(t, size);
  if (wide <= w) return [t, size];
  const px = Math.max(least, Math.floor((size * w * 10) / wide) / 10);
  if (measure(t, px) <= w) return [t, px];
  const all = letters(t);
  while (all.length > 1 && measure(`${all.join("")}…`, px) > w) all.pop();
  return [`${all.join("")}…`, px];
}

/** Lays words down the card, one block under the other, and remembers how far it got. */
class Words {
  readonly out: string[] = [];
  constructor(readonly x: number, public y: number, readonly w: number, private readonly measure: Measure, private readonly font: string) {}
  line(t: string, x: number, y: number, size: number, weight: number, fill: string, end = false): void {
    const rtl = rightToLeft(t), at = rtl && !end ? x + this.w - 2 * (x - this.x) : x;
    this.out.push(`<text x="${at.toFixed(1)}" y="${y.toFixed(1)}" font-family="${esc(this.font)}" font-size="${size}" font-weight="${weight}" fill="${fill}"${end ? ` text-anchor="${rtl ? "start" : "end"}"` : ""}${rtl ? ' direction="rtl"' : ""}>${esc(t)}</text>`);
  }
  width(t: string, size: number, weight: number): number { return this.measure(t, size, weight); }
  wrap(t: string, size: number, weight: number, less = 0): string[] { return wrap(t, this.w - less, (s) => this.measure(s, size, weight)); }
  block(t: string | undefined, size: number, weight: number, fill: string, height: number): void {
    if (!t) return;
    const lines = this.wrap(t, size, weight);
    lines.forEach((l, i) => { this.line(l, this.x, this.y + size * 0.86 + i * height, size, weight, fill); });
    this.y += lines.length * height + 5;
  }
  /** Words on a patch of colour, as wide as the words or as the card. */
  patch(t: string, size: number, weight: number, fill: string, ground: string, wide: boolean): void {
    const lines = this.wrap(t, size, weight, 20), height = size * 1.26, w = wide ? this.w : Math.max(...lines.map((l) => this.width(l, size, weight))) + 20, h = lines.length * height + 9;
    this.out.push(rect(this.x, this.y, Number(w.toFixed(1)), Number(h.toFixed(1)), 8, ground));
    lines.forEach((l, i) => { this.line(l, this.x + 10, this.y + 4 + size * 0.92 + i * height, size, weight, fill); });
    this.y += h + 5;
  }
}

interface Ink { text: string; quiet: string; why: readonly [string, string] | readonly string[] }

function when(card: CardFace, look: Look): { text: string; late: boolean } | null {
  if (!card.when) return null;
  const d = day(card.when);
  if (!d) return { text: card.when, late: false };
  const over = card.state === "done" || card.state === "pass" || !!card.answer, late = look.now !== undefined && !over && d.at + 864e5 <= look.now;
  let name = card.when.slice(0, 10);
  try { name = new Date(d.at).toLocaleDateString(look.lang, { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" }); } catch { /* a language tag the browser does not know */ }
  return { text: `${name}${d.time ? `, ${d.time}` : ""}${late ? ", passed" : ""}`, late };
}

/** What a split leaves over, in the unit its shares are written in. */
function left(card: CardFace): [string, string, boolean] | null {
  const total = card.object?.is === "split" ? num(card.object.total, Number.NaN, 0) : Number.NaN;
  if (!Number.isFinite(total)) return null;
  const { sum, comma } = shares(card.facts), rest = Number((total - sum).toFixed(2)), first = Object.values(card.facts ?? {})[0] ?? "";
  if (!rest) return null;
  const unit = /^[^\d\s-]{1,2}/.exec(first)?.[0] ?? "", end = /^[^\d-]{0,2}[\d,.]+(\s*(?:[a-z%]+|\p{Sc}))?$/iu.exec(first)?.[1] ?? "";
  return [rest < 0 ? "Over by" : "Left", `${unit}${Math.abs(rest).toLocaleString(comma ? "de-DE" : "en-US")}${end}`, rest < 0];
}

function body(card: CardFace, at: Words, ink: Ink, look: Look, titleSize: number): void {
  const theme = look.dark ? "dark" : "light", state = stateWords(card), split = card.object?.is === "split";
  if (state) {
    const [ground, words, dot] = PILLS[theme][PILL_OF[card.state ?? ""] ?? "idle"], lines = at.wrap(state, 14.5, 600, 34), w = Math.max(...lines.map((l) => at.width(l, 14.5, 600))) + 34, h = lines.length * 18 + 5;
    at.out.push(rect(at.x, at.y, Number(w.toFixed(1)), h, 11.5, ground), `<circle cx="${at.x + 13}" cy="${at.y + 11.5}" r="4.5" fill="${dot}"/>`);
    lines.forEach((l, i) => { at.line(l, at.x + 24, at.y + 16.5 + i * 18, 14.5, 600, words); });
    at.y += h + 5;
  }
  at.block(card.title, titleSize, 700, ink.text, titleSize * 1.18);
  const date = when(card, look);
  if (date) {
    const x = at.x, y = at.y;
    at.out.push(`<rect x="${x + 1.5}" y="${y + 3}" width="15" height="13.5" rx="3.5" fill="${C.white}" stroke="${C.ink}" stroke-width="2"/>`, line(`M${x + 2} ${y + 7.5}h14`, 3, C.tom));
    const lines = at.wrap(date.text, 15, 600, 24);
    lines.forEach((l, i) => { at.line(l, x + 24, y + 14.5 + i * 19, 15, 600, date.late ? PILLS[theme].bad[1] : ink.text); });
    at.y += lines.length * 19 + 5;
  }
  if (card.value) at.patch(card.value, 15.5, 700, C.ink, C.sun, false);
  at.block(card.note, 16.5, 400, ink.quiet, 21.5);
  at.block(holdsWords(card), 14.5, 600, ink.text, 19);
  const rest = left(card), rows: [string, string, string, string?][] = Object.entries(card.facts ?? {}).map(([k, v], i) => [k, v, ink.text, split ? SHARE[i % SHARE.length] : undefined]);
  if (rest) rows.push([rest[0], rest[1], rest[2] ? PILLS[theme].bad[1] : ink.text]);
  for (const [name, value, fill, dot] of rows) {
    const pad = dot ? 16 : 0, vw = at.width(value, 14.5, 700), nw = at.width(name, 14.5, 400);
    if (dot) at.out.push(`<rect x="${at.x}" y="${at.y + 4}" width="10" height="10" rx="3" fill="${dot}" stroke="${C.ink}" stroke-width="1"/>`);
    if (nw + vw + pad + 8 <= at.w) { at.line(name, at.x + pad, at.y + 14, 14.5, 400, ink.quiet); at.line(value, at.x + at.w, at.y + 14, 14.5, 700, fill, true); at.y += 21; continue; }
    for (const [t, weight, colour] of [[name, 400, ink.quiet], [value, 700, fill]] as const) for (const l of at.wrap(t, 14.5, weight, pad)) { at.line(l, at.x + pad, at.y + 14, 14.5, weight, colour); at.y += 18; }
    at.y += 3;
  }
  if (card.answer) at.block(`Answer: ${card.answer}`, 16, 600, ink.text, 20.5);
  if (card.source) at.block(`Source: ${card.source}`, 13.5, 400, ink.quiet, 17.5);
  if (card.why) at.patch(card.why, 14.5, 400, ink.why[1], ink.why[0], true);
  if (card.by) at.patch(`From ${card.by}`, 14.5, 400, ink.why[1], ink.why[0], true);
}

/** A picture in its coloured box, with the light along the top and the dark along the foot that make it look like a moulded thing. */
const box = (cut: Cut, x: number, y: number, w: number, h: number, fill: string, art: string): string =>
  `<g ${cut(x, y, w, h, 12)}>${rect(x, y, w, h, 0, fill)}${rect(x, y, w, 2, 0, C.white, ' fill-opacity=".35"')}${rect(x, y + h - 3, w, 3, 0, C.black, ' fill-opacity=".14"')}${art}</g>`;
const at = (x: number, y: number, z: number, art: string): string => `<g transform="translate(${x.toFixed(1)} ${y.toFixed(1)}) scale(${z.toFixed(3)})">${art}</g>`;

/** A step's number, with a badge for how it stands. */
function stepArt(n: number, state: string | undefined): [string, string] {
  const fill = state === "doing" ? C.blue : state === "done" ? C.leaf : state === "wait" ? C.sun : state === "hold" ? C.tom : C.shell, dark = fill === C.shell || fill === C.sun;
  const badge = (d: string, c: string = C.ink): string => `<g transform="translate(71 20)"><circle r="13" fill="${c}" stroke="${C.white}" stroke-width="3"/>${line(d, 3.6, C.white)}</g>`;
  const mark = state === "done" ? badge("M-5 0l4 4.5L6-4.5", C.leafDark) : state === "hold" ? badge("M-3.5-4.5v9M3.5-4.5v9") : state === "wait" ? badge("M-4-3a4 4 0 1 1 5 4v1M1 6.5h.1")
    : state === "doing" ? `<circle cx="71" cy="20" r="10" fill="none" stroke="${C.sun}" stroke-width="5" stroke-linecap="round" stroke-dasharray="40 23"/>` : "";
  const size = n > 9 ? 48 : 70;
  return [fill, `<text x="10" y="80" font-family="system-ui,sans-serif" font-weight="800" font-size="${size}" fill="${dark ? C.ink : C.white}"${fill === C.shell ? ' opacity=".45"' : ""}>${n}</text>${mark}`];
}
const THOUGHT_ART: Readonly<Record<ThoughtKind, string>> = {
  question: `<circle cx="23" cy="22" r="19" fill="${C.white}" stroke="${C.ink}" stroke-width="3"/>${line("M16 17a7 7 0 1 1 9 7q-2 1-2 4M23 34h.1", 4.5, C.tom)}`,
  thought: `<path d="M23 4a17 16 0 0 1 4 31.5l-9 7 1-7A17 16 0 0 1 23 4z" fill="${C.white}" stroke="${C.ink}" stroke-width="3" stroke-linejoin="round"/>${line("M15 19h.1M23 19h.1M31 19h.1", 5)}`,
  idea: `<path d="M23 3a14 14 0 0 1 8 25.5c-1.5 1.2-2 3-2 4.5H17c0-1.5-.5-3.3-2-4.5A14 14 0 0 1 23 3z" fill="${C.white}" stroke="${C.ink}" stroke-width="3"/>${line("M18 38h10M20 43h6", 3.5)}${line("M19 19l4 4 4-4", 3, C.tom)}`,
  noticed: `<path d="M3 23q20-26 40 0-20 26-40 0z" fill="${C.white}" stroke="${C.ink}" stroke-width="3"/><circle cx="23" cy="23" r="8" fill="${C.blue}"/><circle cx="23" cy="23" r="3.5" fill="${C.ink}"/>`,
};

/** What the painter needs of a card's object: a split takes its shares from the card's facts, and a card with no object gets a sign. */
const artOf = (card: CardFace, fallback: string, square = false): string => {
  const o = card.object;
  if (o && card.art && card.art.name === o.is) return drawMade(card.art, o.value, square);
  return picture(o ? (o.is === "split" ? { ...o, facts: card.facts } : o) : fallback ? { is: fallback } : { is: "sign", text: letters(card.title).slice(0, 6).join("") }, square);
};

/** The colour behind the object: the kit's, or the one its made object asks for, or the card's own. */
const faceOf = (card: CardFace, own: string): string => card.color && isHex(card.color) ? card.color : card.art && card.art.name === card.object?.is ? FACES[card.art.face === "ink" ? "jet" : card.art.face] : own;

/** Draws `card` with its corner at 0, 0. `size.h` is how tall it is on the board; it is never drawn shorter than its words. */
export function cardSvg(card: CardFace, size: Size, measure: Measure, look: Look, cut: Cut = cutHere): { h: number; svg: string } {
  const theme = PAPER[look.dark ? "dark" : "light"], { w } = size;
  const plate = (h: number, more = ` stroke="${theme.rim}" stroke-opacity=".12" stroke-width="1"`, edge: string = theme.edge): string => `${rect(0, 5, w, h, 18, edge)}${rect(0, 0, w, h, 18, theme.paper, more)}`;

  if (card.as === "goal") { // a lit sign, with the agent beside it
    const words = new Words(126, 0, w - 126 - 24, measure, look.font), lines = words.wrap(card.title, 27, 800), text = lines.length * 33, need = Math.max(116, text + 36), h = Math.max(size.h ?? 0, need);
    lines.forEach((l, i) => { words.line(l, words.x, (h - text) / 2 + 25 + i * 33, 27, 800, C.lit); });
    return { h: need, svg: `${rect(-5, -5, w + 10, h + 16, 25, look.dark ? C.steelDark : C.shell)}${rect(0, 6, w, h, 20, C.black)}${rect(0, 0, w, h, 20, C.ink)}${at(18, h / 2 - 44, 1, face(0, 2, 1, C.orange, card.mood ?? "work"))}${words.out.join("")}` };
  }
  if (card.as === "thought") { // coloured paper, held with tape, a little askew
    const kind: ThoughtKind = card.kind && Object.hasOwn(THOUGHT_ART, card.kind) ? (card.kind as ThoughtKind) : "thought", paper = NOTES[kind];
    const words = new Words(68, 18, w - 68 - 14, measure, look.font);
    body(card, words, { ...paper, why: ["#ffffff99", "#7a3405"] }, { ...look, dark: false }, 18);
    const need = Math.ceil(Math.max(76, words.y + 9)), h = Math.max(size.h ?? 0, need), lean = (card.id.charCodeAt(card.id.length - 1) || 0) % 2 ? -0.8 : 0.7;
    const sheet = `M4 0H${w - 4}q4 0 4 4V${h - 22}q0 22-22 22H4q-4 0-4-4V4q0-4 4-4z`;
    return { h: need, svg: `<g transform="rotate(${lean} ${(w / 2).toFixed(1)} ${(h / 2).toFixed(1)})"><path d="${sheet}" transform="translate(0 4)" fill="${C.black}" fill-opacity=".14"/><path d="${sheet}" fill="${paper.paper}"/><g transform="rotate(-2 ${(w / 2).toFixed(1)} 0)">${rect(Number((w / 2 - 37).toFixed(1)), -10, 74, 20, 0, C.white, ' fill-opacity=".72"')}</g>${at(14, 16, 0.96, THOUGHT_ART[kind])}${words.out.join("")}</g>` };
  }
  if (card.as === "check" || card.as === "step") { // the picture on the left
    const words = new Words(6 + SIDE_W + 11, 11, w - SIDE_W - 6 - 11 - 12, measure, look.font);
    body(card, words, theme, look, 18.5);
    const need = Math.ceil(Math.max(FACE_H + 12, words.y + 5)), h = Math.max(size.h ?? 0, need), top = 6 + (h - 12 - FACE_H) / 2;
    const [fill, art] = card.as === "step" ? stepArt(card.n ?? 1, card.state)
      : [faceOf(card, C.shell), `${artOf(card, "checklist", true)}${card.state === "pass" ? tick(73, card.object ? 20 : 76) : card.state === "fail" || card.state === "hold" ? cross(73, 20) : ""}`];
    return { h: need, svg: `${plate(h)}${box(cut, 6, 6, SIDE_W, h - 12, fill, at(6, top, 1, art))}${words.out.join("")}` };
  }
  const kind = card.as === "decision" ? { face: "jet" as const, tag: "Decision" } : Object.hasOwn(KINDS, card.kind ?? "") ? KINDS[card.kind as string] : { face: "rose" as const, tag: "" };
  const words = new Words(14, 6 + FACE_H + 9, w - 28, measure, look.font);
  body(card, words, theme, look, 20);
  const need = Math.ceil(words.y + 4), h = Math.max(size.h ?? 0, need), inner = w - 12, z = Math.min(1, inner / 180);
  const [tag, px] = fitLine(card.tag || kind.tag, 13.5, 10, inner - 28, (t, size) => measure(t, size, 600)), tw = Math.min(inner - 12, measure(tag, px, 600) + 16);
  const label = tag ? `${rect(12, 12, Number(tw.toFixed(1)), 20, 6, C.white, ' fill-opacity=".94"')}<text x="20" y="27" font-family="${esc(look.font)}" font-size="${px}" font-weight="600" fill="${C.ink}">${esc(tag)}</text>` : "";
  const back = card.kind === "out" ? `<rect x="1" y="1" width="${w - 2}" height="${h - 2}" rx="17" fill="none" stroke="${theme.dash}" stroke-width="2" stroke-dasharray="7 6"/>`
    : card.kind === "suggestion" ? plate(h, ` stroke="${C.grape}" stroke-width="3"`, C.grape) : plate(h);
  return { h: need, svg: `${back}${box(cut, 6, 6, inner, FACE_H, faceOf(card, FACES[kind.face]), at(6 + (inner - 180 * z) / 2, 6 + (FACE_H * (1 - z)) / 2, z, artOf(card, card.as === "decision" ? "signpost" : "")))}${label}${words.out.join("")}` };
}
