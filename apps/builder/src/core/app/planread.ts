// Reading a plan (plan first): its DONE WHEN statements for the review turn, and the parts a person can judge, in plain
// words, for "See the plan" in the chat. Kept apart from plan.ts so the chat can read a plan without loading the prompts.
// Pure, and imports nothing.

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

const HEADINGS = ["DONE WHEN", "FEATURES", "SWAPPED", "SCREEN", "CHANGE", "RULES", "DATA", "DOES", "MINI", "APP", "FOR"] as const;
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
    .map((s) => clip(s, 300));
  return [...new Set(all)].slice(-MAX_DONE_WHEN);
}

/** One part of a plan as the person reads it: an everyday heading and its lines. */
export interface PlanPart {
  label: string;
  lines: string[];
}

// Only the parts written about the person's own experience are shown. DATA, SCREEN, RULES and MINI are instructions for
// the builder (storage keys, permission names, formulas) and stay behind the scenes.
const SHOWN: Partial<Record<Heading, string>> = {
  APP: "The app",
  CHANGE: "The change",
  FOR: "Who it is for",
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
    if (lines.length === 0 || (section.heading === "SWAPPED" && /^nothing\b/i.test(lines[0]))) continue;
    parts.push({ label, lines });
  }
  return parts;
}

/** The person's first words with their answer to the planner's question under them: this is what the turn keeps as its ask. */
export function withAnswer(ask: string, answer: string): string {
  return `${ask.trim()}\n${answer.trim()}`;
}
