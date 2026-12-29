// Reading a plan (plan first): its DONE WHEN statements for the review turn, and the parts a person can judge, in plain
// words, for "See the plan" in the chat, and its STYLE line, which only code reads. Kept apart from plan.ts so the chat can
// read a plan without loading the prompts. Pure; it imports only the style table (look.ts).
import type { Said } from "../types";
import { DEFAULT_STYLE, parseStyle, type Style } from "./look";

/** How a later change's plan is marked where it is folded into the brief (plan.ts `storedBrief`). */
export const CHANGE_MARK = "LATER CHANGE";
/** The most DONE WHEN statements a review is asked about. */
export const MAX_DONE_WHEN = 12;

/** `text` cut at a line end to at most `max` characters. */
export function clip(text: string, max: number): string {
  if (text.length <= max) return text;
  const cut = text.slice(0, max);
  const line = cut.lastIndexOf("\n");
  return (line > max / 2 ? cut.slice(0, line) : cut).trimEnd();
}

// RECIPE is only in plans saved before STYLE: it is still a heading, so its lines never run on into a part a person reads, and
// nothing else reads it.
const HEADINGS = ["DONE WHEN", "FEATURES", "RECORDS", "PEOPLE", "KEEPS", "SWAPPED", "RECIPE", "SCREEN", "SAMPLE", "STATES", "CHANGE", "STYLE", "VIEWS", "RULES", "LOOK", "DATA", "DOES", "MINI", "NEXT", "JOB", "APP", "FOR", "TRY"] as const;
type Heading = (typeof HEADINGS)[number];
const HEADING_LINE = new RegExp(`^\\s*(?:#+\\s*)?\\**(${HEADINGS.join("|")})\\**\\s*:\\**\\s*(.*)$`);

interface Section {
  heading: Heading;
  text: string;
}

/** A plan split at its headings, in order. Lines before the first heading are left out. */
function sections(plan: string): Section[] {
  const found: Section[] = [];
  for (const line of plan.split("\n")) {
    if (line.startsWith(CHANGE_MARK)) continue;
    const match = HEADING_LINE.exec(line);
    if (match) found.push({ heading: match[1] as Heading, text: match[2].trim() });
    else if (found.length > 0) found[found.length - 1].text += `\n${line}`;
  }
  return found.map((s) => ({ heading: s.heading, text: s.text.trim() }));
}

/** One list item per line: "1. …", "- …", "* …" and "• …" markers are taken off, empty lines dropped. */
function items(text: string): string[] {
  return text
    .split("\n")
    .map((line) => line.replace(/^\s*(?:[-*•]|\d+[.)])\s+/, "").trim())
    .filter(Boolean);
}

/**
 * The statements that must be true of the finished app, from every DONE WHEN part of a plan (the brief's, and each later
 * change's). When there are more than `MAX_DONE_WHEN`, the newest are kept.
 */
export function doneWhen(plan: string): string[] {
  const all = sections(plan)
    .filter((s) => s.heading === "DONE WHEN")
    .flatMap((s) => items(s.text))
    .map((s) => clip(s, 700));
  return [...new Set(all)].slice(-MAX_DONE_WHEN);
}

/** One part of a plan as the person reads it: an everyday heading and its lines. */
export interface PlanPart {
  label: string;
  lines: string[];
}

// Only the parts written about the person's own experience are shown. DATA, SCREEN, RULES, MINI, VIEWS, SAMPLE, STATES,
// STYLE, NEXT, TRY and the older RECIPE are instructions for the builder (storage keys, permission names, formulas, sample records, scripted
// presses, the look) and stay behind the scenes. They are still headings, so their lines never run on into the section shown above them.
const SHOWN: Partial<Record<Heading, string>> = {
  APP: "The app",
  CHANGE: "The change",
  FOR: "Who it is for",
  KEEPS: "What it keeps",
  LOOK: "How it looks",
  FEATURES: "What you can do",
  DOES: "What happens",
  SWAPPED: "Done a different way",
  "DONE WHEN": "How to tell it works",
};

/** Words meant for the builder that slipped into a line the person reads: storage keys and permission names. */
function plainLine(line: string): string {
  return line
    .replace(/\s*\(?(?:saved|kept|stored)?\s*(?:under|in|as|with)?\s*(?:the\s+)?(?:key\s+)?["'`]app:[^"'`]*["'`]\)?/gi, "")
    .replace(/["'`]?storage\.kv["'`]?/g, "saved data")
    .replace(/["'`]?mini\.notify(?:\([^)]*\))?["'`]?/g, "a Mini notification")
    .replace(/\blocalStorage\b/g, "this computer")
    .replace(/\s{2,}/g, " ")
    .trim();
}

/**
 * A plan in plain words, for "See the plan": the parts a person can judge, under everyday headings. Empty when the plan has
 * none of them, so nothing is offered.
 */
export function planForPeople(plan: string | undefined): PlanPart[] {
  if (!plan) return [];
  const parts: PlanPart[] = [];
  for (const section of sections(plan)) {
    const label = SHOWN[section.heading];
    if (!label) continue;
    const lines = items(section.text).map(plainLine).filter(Boolean);
    if (lines.length === 0 || ((section.heading === "SWAPPED" || section.heading === "KEEPS") && /^nothing\b/i.test(lines[0]))) continue;
    parts.push({ label, lines });
  }
  return parts;
}

/** The most lines told of a change, and how long one may be. */
const MAX_SAID = 3;
const MAX_SAID_CHARS = 220;
const oneSaid = (line: string): string => {
  const text = plainLine(line.replace(/\*\*|`/g, "")).replace(/^["“”]+|["“”]+$/g, "");
  return text.length > MAX_SAID_CHARS ? `${text.slice(0, MAX_SAID_CHARS - 1).trimEnd()}…` : text.charAt(0).toUpperCase() + text.slice(1);
};

/** What a change means for the people who use the app (sayFirst.ts), from its PEOPLE and RECORDS parts. Null unless both are there. */
export function saidOf(text: string): Said | null {
  const all = sections(text), part = (h: Heading) => items(all.find((s) => s.heading === h)?.text ?? "");
  const people = part("PEOPLE").map(oneSaid).filter(Boolean).slice(0, MAX_SAID);
  const raw = part("RECORDS").join(" "), mark = /^[*"“]*(stays|goes)\b[*]*\s*[:.,–—-]?[*]*\s*/i.exec(raw);
  const records = oneSaid(mark ? raw.slice(mark[0].length) : raw);
  if (people.length === 0 || !records) return null;
  return { people, records, ...(mark?.[1]?.toLowerCase() === "goes" ? { goes: true as const } : {}) };
}

/** A plan without what it says to people: that is for the chat, and the builder has no use for it. */
export function withoutSaid(plan: string): string {
  let out = false;
  return plan.split("\n").filter((line) => {
    const heading = HEADING_LINE.exec(line)?.[1];
    if (heading || line.startsWith(CHANGE_MARK)) out = heading === "PEOPLE" || heading === "RECORDS";
    return !out;
  }).join("\n").trim();
}

/** One screen of the app as the plan names it: "Deals", and what it is for. */
export interface PlanView { name: string; about: string }

/** The screens a plan names under VIEWS, in order ("Deals: every open deal by stage"). Empty for an app of one view. */
export function viewsOf(plan: string | undefined): PlanView[] {
  const text = plan ? sections(plan).find((s) => s.heading === "VIEWS")?.text : "";
  const views = items(text ?? "").map((line) => {
    const m = /^\**([^:*]{1,40})\**\s*[:–—-]\s+(.+)$/.exec(line);
    const about = m ? plainLine(m[2].replace(/^\**\s*/, "")) : "";
    return m ? { name: m[1].trim(), about: about.charAt(0).toUpperCase() + about.slice(1) } : null;
  }).filter((v): v is PlanView => v !== null);
  return views.length > 1 ? views : [];
}

/** The person's first words with their answer to the planner's question under them: this is what the turn keeps as its ask. */
export function withAnswer(ask: string, answer: string): string {
  return `${ask.trim()}\n${answer.trim()}`;
}

/** The text of a plan's first `heading` part, or "" when it has none. */
function part(plan: string, heading: Heading): string {
  return sections(plan).find((s) => s.heading === heading)?.text ?? "";
}

/** The brief's RULES (formulas, sort orders, units), cut at a line end to `max` characters, for the review turn. */
export function rulesOf(plan: string, max = 600): string {
  return clip(part(plan, "RULES"), max);
}

/** What the brief says is seen first, the picture of its data and what moves, for the design review. */
export function lookOf(plan: string, max = 600): string {
  return clip(part(plan, "LOOK"), max);
}

/** Every line of a plan that starts with a STYLE heading, so none is sent to the builder. */
const STYLE_LINE = /^\s*(?:#+\s*)?\**STYLE\**\s*:.*(?:\n|$)/gm;

/**
 * The style a plan settles on: its last STYLE line (a later change's plan comes after the brief), read against the fixed
 * table by `parseStyle`, so unknown or missing words fall back per field, to `base`. A plan saved before STYLE gets the default style.
 */
export function styleOf(plan: string | undefined, base: Style = DEFAULT_STYLE): Style {
  const lines = sections(plan ?? "").filter((s) => s.heading === "STYLE");
  return parseStyle(lines.length > 0 ? lines[lines.length - 1].text.split("\n")[0] : undefined, base);
}

/** Whether a plan has a STYLE line at all. */
export function hasStyle(plan: string | undefined): boolean {
  return sections(plan ?? "").some((s) => s.heading === "STYLE");
}

/** One change the planner left for later: the ask, and why it helps. */
export interface PlanNext { ask: string; why: string }

/** What a brief leaves for later (its NEXT part), for the ideas under a finished turn (core/nextIdeas.ts). */
export function nextOf(plan: string | undefined, max = 3): PlanNext[] {
  if (!plan) return [];
  return items(part(plan, "NEXT")).slice(0, max).flatMap((line) => {
    const m = /^(.+?)\s+[-–—]\s+(.+)$/.exec(line.replace(/\*\*/g, ""));
    const tidy = (s: string) => s.trim().replace(/^["“']+|["”']+$/g, "").trim();
    const ask = tidy(m?.[1] ?? line).replace(/\.$/, ""), why = tidy(m?.[2] ?? "");
    return ask && !/^(?:nothing|none)\b/i.test(ask) ? [{ ask: ask.charAt(0).toUpperCase() + ask.slice(1), why: why.charAt(0).toUpperCase() + why.slice(1) }] : [];
  });
}

/** The plan without its NEXT part. The builder and the planner of a change never read it: they would make it. */
export function withoutNext(plan: string): string {
  let inside = false;
  return plan.split("\n").filter((line) => {
    const heading = HEADING_LINE.exec(line)?.[1];
    if (heading) inside = heading === "NEXT";
    else if (line.startsWith(CHANGE_MARK) || line.startsWith("@@")) inside = false;
    return !inside;
  }).join("\n");
}

/** The plan as the builder reads it: without its STYLE lines, since the style is code's to write, and without what is for later. */
export function withoutStyle(plan: string): string {
  return withoutNext(plan).replace(STYLE_LINE, "");
}

/** One scripted step of the brief's TRY part, run by the smoke run on the first launch. */
export type TryStep =
  | { kind: "press"; name: string }
  | { kind: "fill"; name: string; value: string }
  | { kind: "expect"; text: string }
  | { kind: "absent"; text: string };

/** The most TRY steps the smoke run takes. */
export const MAX_TRY_STEPS = 16;
const QUOTED = `"([^"]{1,80})"`;
const TRY_LINE: ReadonlyArray<[RegExp, (m: RegExpExecArray) => TryStep]> = [
  [new RegExp(`^press\\s+${QUOTED}$`, "i"), (m) => ({ kind: "press", name: m[1] })],
  [new RegExp(`^fill\\s+${QUOTED}\\s+with\\s+${QUOTED}$`, "i"), (m) => ({ kind: "fill", name: m[1], value: m[2] })],
  [new RegExp(`^expect\\s+no\\s+${QUOTED}$`, "i"), (m) => ({ kind: "absent", text: m[1] })],
  [new RegExp(`^expect\\s+${QUOTED}$`, "i"), (m) => ({ kind: "expect", text: m[1] })],
];

/**
 * The brief's TRY steps: `press "Name"`, `fill "Field" with "value"`, `expect "text"` and `expect no "text"`, one per line.
 * All or nothing: one line in any other shape, more than `MAX_TRY_STEPS` steps, or no expectation at all gives no steps,
 * because a script with a step missing would check the wrong state.
 */
export function tryLines(plan: string): TryStep[] {
  const lines = items(part(plan, "TRY")).map((l) => l.replace(/[“”]/g, '"'));
  if (lines.length === 0 || lines.length > MAX_TRY_STEPS) return [];
  const steps: TryStep[] = [];
  for (const line of lines) {
    const read = TRY_LINE.map(([re, make]) => {
      const m = re.exec(line);
      return m ? make(m) : null;
    }).find(Boolean);
    if (!read) return [];
    steps.push(read);
  }
  return steps.some((s) => s.kind === "expect" || s.kind === "absent") ? steps : [];
}

/** What a polish turn must keep on the first screen: the planned SCREEN line, cut to `max` characters. "" when there is none. */
export function planFocus(plan: string, max = 350): string {
  const screen = part(plan, "SCREEN").split("\n")[0]?.trim() ?? "";
  if (!screen) return "";
  return screen.length <= max ? screen : `${screen.slice(0, max - 1).trimEnd()}…`;
}
