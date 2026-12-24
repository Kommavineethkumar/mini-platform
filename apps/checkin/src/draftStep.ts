// What a button does to the check-in being written: it only ever adds to the words already there, and one press takes it back.
// Pure: App.tsx owns the form and draws the line with Undo.
import type { Draft, Health } from "./core";
import { bareLine, sameWords } from "./checkinBody";

export type Words = Pick<Draft, "done" | "next" | "blockers">;
export interface Kept extends Words { health: Health }
/** The form before and after one press, and what was done in words. */
export interface Step { kind: "tasks" | "picked" | "cleared"; before: Kept; after: Kept; said: string }

const BOXES = ["done", "next", "blockers"] as const;
const lines = (text: string) => text.split("\n").filter(l => !/^[-*•+]?$/.test(bareLine(l)));
export const sameText = (a: Words, b: Words): boolean => BOXES.every(f => a[f] === b[f]);
export const wordsOf = (d: Words): Words => ({ done: d.done, next: d.next, blockers: d.blockers });

/** The lines of `add` put after what each box holds, except those the box already says. Nothing written is changed. */
export function addLines(form: Words, add: Words): { words: Words; added: number } {
  let added = 0;
  const words = wordsOf(form);
  for (const f of BOXES) {
    const said = new Set(lines(form[f]).map(sameWords));
    const fresh = lines(add[f]).filter(l => { const w = sameWords(l); if (said.has(w)) return false; said.add(w); return true; });
    if (!fresh.length) continue;
    added += fresh.length;
    words[f] = [form[f].trimEnd(), ...fresh].filter(Boolean).join("\n");
  }
  return { words, added };
}

/** Where drafting from tasks starts: from before the last such draft while its lines are untouched, so a second press brings them up to date. */
export const taskBase = (form: Words, last: Step | null): Words => (last?.kind === "tasks" && sameText(form, last.after) ? wordsOf(last.before) : wordsOf(form));

export const addedLines = (n: number, from: string): string => `Added ${n} ${n === 1 ? "line" : "lines"} from ${from}.`;
