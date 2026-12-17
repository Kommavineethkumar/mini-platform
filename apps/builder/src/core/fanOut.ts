// Fan out (Labs, Builder setting `labsFanOut`, off by default). A short list, one thing per line, becomes one app draft per line,
// side by side like the panes of a workspace, and Builder says in one note what it made and asks one question with its answers
// as buttons: keep them all as projects, keep the starred ones, make one app of them all, or not now. The lines can come from a
// Creative build session (the `builder.fanout` intent): each card's words, and who wrote it.
//
// Every draft is made exactly the way "Draft with Agent" makes one without a model (`planFromPrompt`, then `applyPlan`), and what
// each line asked for that Builder cannot make is read the way "From sentence to app" reads it (`readSentence`), so nothing new is
// generated and no call is made. Pure: no I/O, no clock and no random numbers. Ids for kept projects are passed in.
import { blueprint } from "./blueprints";
import { couldNotMake, readSentence } from "./sentenceApp";
import { applyPlan, planFromPrompt } from "./scaffold";
import type { Draft } from "./types";

/** The Builder app's own Labs switch (manifest setting `labsFanOut`, off by default). */
export const LABS_FAN_OUT = "labsFanOut";
export const fanOutOn = (settings: Record<string, unknown> | null | undefined): boolean => settings?.[LABS_FAN_OUT] === true;

/** The intent a build session sends its cards with. */
export const FAN_OUT_INTENT = "builder.fanout";
/** The most lines made at once: six previews still fit a window, and a longer list is better split. */
export const MAX_LINES = 6;
/** The longest line Builder reads, the same as one sentence. */
export const MAX_LINE = 600;
const MAX_NAME = 120;

/** One line of the list, and who wrote it when it came from someone's card. */
export interface Line { text: string; by?: string }

/** Where the lines came from, when another app sent them. */
export interface Source { title: string }

export interface Tile {
  /** Stable within one fan-out: the line's place and its words. */
  key: string;
  line: Line;
  draft: Draft;
  /** The blueprint's name, as the picker shows it. */
  blueprint: string;
  /** What the line made, in a few plain words each (a page, a widget, an alert). At most four. */
  made: string[];
  /** Words that asked for something Builder cannot make, each with the reason. */
  notMade: { words: string; reason: string }[];
}

const tidy = (s: string, max: number): string => s.replace(/\s+/g, " ").trim().slice(0, max);
/** A list marker a person types or pastes ("- ", "* ", "1. ", "2) ", "[ ] "), so a pasted to-do list reads as its words. */
const MARKER = /^(?:[-*•‣◦]\s+|\d{1,2}[.)]\s+|\[[ xX]?\]\s+)+/;

/**
 * The lines of a typed or pasted list: each non-empty line once (case and spaces ignored), list markers dropped, in order.
 * `more` is how many lines were left out past MAX_LINES, so the screen can say so instead of dropping them silently.
 */
export function linesOf(text: string): { lines: Line[]; more: number } {
  const seen = new Set<string>();
  const all: Line[] = [];
  for (const raw of text.split(/\r?\n/)) {
    const t = tidy(raw.replace(MARKER, ""), MAX_LINE);
    if (!t) continue;
    const k = t.toLowerCase();
    if (seen.has(k)) continue;
    seen.add(k);
    all.push({ text: t });
  }
  return { lines: all.slice(0, MAX_LINES), more: Math.max(0, all.length - MAX_LINES) };
}

/**
 * The lines and source a `builder.fanout` hand-off carries, checked: `{ lines: [{ text, by? }] | string[], from?: string }`.
 * Anything that is not a line is left out; nothing in it is run or followed, it only fills the box for the person to read.
 */
export function handOffOf(data: unknown): { lines: Line[]; more: number; from: Source | null } | null {
  if (!data || typeof data !== "object" || Array.isArray(data)) return null;
  const d = data as Record<string, unknown>;
  if (!Array.isArray(d.lines)) return null;
  const seen = new Set<string>();
  const all: Line[] = [];
  for (const item of d.lines) {
    const rec = item && typeof item === "object" && !Array.isArray(item) ? (item as Record<string, unknown>) : null;
    const text = tidy(typeof item === "string" ? item : typeof rec?.text === "string" ? rec.text : "", MAX_LINE);
    if (!text || seen.has(text.toLowerCase())) continue;
    seen.add(text.toLowerCase());
    const by = typeof rec?.by === "string" ? tidy(rec.by, MAX_NAME) : "";
    all.push(by ? { text, by } : { text });
  }
  if (!all.length) return null;
  const title = typeof d.from === "string" ? tidy(d.from, MAX_NAME) : "";
  return { lines: all.slice(0, MAX_LINES), more: Math.max(0, all.length - MAX_LINES), from: title ? { title } : null };
}

/** The text a box shows for some lines: one per line. */
export const textOf = (lines: readonly Line[]): string => lines.map((l) => l.text).join("\n");

const keyOf = (i: number, line: Line) => `${i}:${line.text.toLowerCase()}`;

/** One tile: the line's own draft, and what Builder made and could not make from its words. */
export function tileOf(line: Line, index: number, current: Pick<Draft, "publisherId" | "publisherName">): Tile {
  const plan = planFromPrompt(line.text);
  const draft = applyPlan(plan, current);
  const reading = readSentence(line.text, draft, plan);
  const made = [...new Set(reading.parts.map((p) => p.label))].slice(0, 4);
  return {
    key: keyOf(index, line),
    line,
    draft,
    blueprint: blueprint(plan.blueprint).title,
    made,
    notMade: couldNotMake(reading).map((p) => ({ words: p.text, reason: p.missing ?? "Builder has no blueprint that makes this." })),
  };
}

/** One tile per line, in order. */
export const fanOut = (lines: readonly Line[], current: Pick<Draft, "publisherId" | "publisherName">): Tile[] =>
  lines.slice(0, MAX_LINES).map((l, i) => tileOf(l, i, current));

/**
 * The one sentence "Make one app of them" plans from: the lines joined the way a person would say them ("a, b and c"), with a
 * line's own full stop dropped so the joins read as one sentence.
 */
export function foldSentence(lines: readonly Line[]): string {
  const parts = lines.map((l) => l.text.replace(/[.!?]+$/, "").trim()).filter(Boolean);
  if (parts.length <= 1) return tidy(parts[0] ?? "", MAX_LINE);
  const head = parts.slice(0, -1).join(", ");
  return tidy(`${head} and ${parts[parts.length - 1]}`, MAX_LINE);
}

/** One app made from every line at once. */
export function foldOf(lines: readonly Line[], current: Pick<Draft, "publisherId" | "publisherName">): Draft {
  return applyPlan(planFromPrompt(foldSentence(lines)), current);
}

/**
 * The drafts to keep as projects, each with its own project id (`ids`, one per tile, made by the caller) and an app id no other
 * kept draft shares, so two lines that both made "Habit tracker" are two projects, not one written over the other.
 */
export function keptDrafts(tiles: readonly Tile[], ids: readonly string[]): (Draft & { projectId: string })[] {
  const used = new Map<string, number>();
  const names = new Map<string, number>();
  return tiles.map((t, i) => {
    const projectId = ids[i] ?? `fan-${i + 1}`;
    const n = (used.get(t.draft.id) ?? 0) + 1;
    used.set(t.draft.id, n);
    const m = (names.get(t.draft.name) ?? 0) + 1;
    names.set(t.draft.name, m);
    return { ...t.draft, projectId, id: n > 1 ? `${t.draft.id}${n}` : t.draft.id, name: m > 1 ? `${t.draft.name} ${m}` : t.draft.name };
  });
}

// ---- Builder's note: what it says and the one question it asks

export type Answer = "keep-all" | "keep-starred" | "fold" | "not-now";

export interface Note {
  /** What happened, in one or two plain sentences. */
  said: string;
  /** The question, when there is one. */
  ask: string | null;
  /** The answers, as button labels, in the order they show. */
  answers: { id: Answer; label: string }[];
}

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const names = (xs: readonly string[]): string => xs.length <= 1 ? (xs[0] ?? "") : `${xs.slice(0, -1).join(", ")} and ${xs[xs.length - 1]}`;

/** Who wrote the lines, by name, once each, when they came from people's cards. */
export function authorsOf(tiles: readonly Tile[]): string[] {
  return [...new Set(tiles.map((t) => t.line.by).filter((b): b is string => Boolean(b)))];
}

/** What Builder says once the tiles are made, and the question it asks with its answers. */
export function noteFor(tiles: readonly Tile[], starred: ReadonlySet<string>, from: Source | null): Note {
  const n = tiles.length;
  if (n === 0) return { said: "Write one thing per line, and I'll make an app for each.", ask: null, answers: [] };
  const who = authorsOf(tiles);
  const came = from ? `${from.title} sent ${plural(n, "card")}${who.length ? `, from ${names(who)}` : ""}. ` : "";
  const made = n === 1 ? "I made an app from it." : `I made ${plural(n, "app")}, one for each line, side by side.`;
  const short = tiles.filter((t) => t.notMade.length > 0).length;
  const gaps = short === 0 ? "" : ` ${short === 1 ? "One of them asks" : `${short} of them ask`} for something I can't make yet; it's marked on the tile.`;
  const kept = tiles.filter((t) => starred.has(t.key)).length;
  const answers: Note["answers"] = [{ id: "keep-all", label: n === 1 ? "Keep it as a project" : `Keep all ${n} as projects` }];
  if (kept > 0 && kept < n) answers.push({ id: "keep-starred", label: kept === 1 ? "Keep the starred one" : `Keep the ${kept} starred ones` });
  if (n > 1) answers.push({ id: "fold", label: "Make one app of them" });
  answers.push({ id: "not-now", label: "Not now" });
  return { said: `${came}${made}${gaps}`, ask: n === 1 ? "Should I keep it?" : "Which should I keep?", answers };
}

/** What Builder says after the person kept some projects. */
export function keptNote(kept: readonly Pick<Draft, "name">[]): string {
  if (kept.length === 0) return "Nothing was kept.";
  const list = names(kept.map((d) => d.name));
  return `Kept ${kept.length === 1 ? `${list} as a project` : `${plural(kept.length, "project")}: ${list}`}. Open one here now, or later from the Project list on the Visual page.`;
}
