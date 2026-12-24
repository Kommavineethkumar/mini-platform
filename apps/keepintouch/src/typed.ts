// People from plain lines, one for each: "Maya", "Theo, every 2 weeks, friend", "Ada, from the climbing club". The first words are
// the name; how often and a circle are told by their words, and the rest is how the person knows them. The words are English;
// what they do not cover stays as it was typed. Pure.
import { cut, HOW_MAX, NAME_MAX, oneLine } from "./core";
import { type Every, everyText, RHYTHMS } from "./days";

export interface ReadPerson { name: string; every?: Every; circles?: string[]; how?: string }

/** More than this at once is a file's work. */
export const LINES_MAX = 100;

const OFTEN: readonly [RegExp, Every][] = [
  [/(?:every week|weekly|once a week)/, "week"], [/(?:every (?:2|two|other|second) weeks?|fortnightly|twice a month)/, "2weeks"], [/(?:every month|monthly|once a month)/, "month"],
  [/(?:every (?:3|three) months|quarterly|four times a year)/, "3months"], [/(?:every (?:6|six) months|twice a year)/, "6months"], [/(?:every year|yearly|once a year)/, "year"],
];
const ENDS = OFTEN.map(([re, every]) => [new RegExp(`(?:^|\\s)(?:${re.source})$`, "i"), every] as const);
const CIRCLE: Record<string, string> = { family: "Family", relative: "Family", friend: "Friends", friends: "Friends", work: "Work", colleague: "Work", coworker: "Work", neighbour: "Neighbours", neighbours: "Neighbours", neighbor: "Neighbours" };
/** One to three words that all begin with a capital: how a name is written, in the scripts that have capitals. */
const NAME = /^\p{Lu}[\p{L}\p{M}'’.-]*(?:\s\p{Lu}[\p{L}\p{M}'’.-]*){0,2}$/u;

function readOne(line: string): ReadPerson | null {
  const [first = "", ...rest] = line.split(/[,;\t]/).map(oneLine).filter(Boolean);
  let name = first, every: Every | undefined;
  const often = (piece: string): string => { for (const [re, e] of ENDS) { const m = re.exec(piece); if (m) { every = e; return piece.slice(0, m.index).trim(); } } return piece; };
  name = cut(often(name), NAME_MAX);
  if (!name) return null;
  const circles: string[] = [], how: string[] = [];
  for (const piece of rest) {
    const left = often(piece), circle = CIRCLE[left.toLowerCase().replace(/^(?:a|my) /, "")];
    if (circle) { if (!circles.includes(circle)) circles.push(circle); } else if (left) how.push(left);
  }
  return { name, ...(every ? { every } : {}), ...(circles.length ? { circles } : {}), ...(how.length ? { how: cut(how.join(", "), HOW_MAX) } : {}) };
}

/** Everyone the lines name, each once. Names in a row on one line ("Maya, Theo, Ada") are as many people. */
export function readPeople(text: string): ReadPerson[] {
  const lines = text.split(/\r?\n/).map((l) => l.replace(/^\s*(?:[-*•]|\d+[.)])\s+/, "").trim()).filter(Boolean);
  const only = lines.length === 1 ? (lines[0] ?? "").split(/\s*(?:[,;&]|\band\b)\s*/).filter(Boolean) : [];
  const all = (only.length > 1 && only.every((p) => NAME.test(p) && !CIRCLE[p.toLowerCase()]) ? only : lines).map(readOne).filter((p) => p !== null);
  return [...new Map(all.map((p) => [p.name.toLowerCase(), p])).values()].slice(0, LINES_MAX);
}

/** "every 2 weeks · Friends · from the climbing club" */
export const saysOf = (p: ReadPerson, every: Every): string => [everyText(p.every ?? every), ...(p.circles ?? []), p.how].filter(Boolean).join(" · ");
export const RHYTHM_CHOICES = RHYTHMS.map((r) => ({ value: r.id, label: r.text }));
