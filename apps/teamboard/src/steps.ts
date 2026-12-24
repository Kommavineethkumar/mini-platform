// The steps of a task: lines of its notes that start with a box, "- [ ] Book the hall". They live in the notes, so everyone who can read
// the task sees the same steps, an agent that is handed the task reads them too, and nothing else is stored. Pure.

export interface Step { /** Its line in the notes. */ line: number; text: string; done: boolean }

const STEP = /^(\s*[-*+][ \t]+\[)([ xX])(\][ \t]+)(\S.*?)\s*$/;
const FENCE = /^\s*(```|~~~)/;
/** The longest notes a board takes. */
const NOTES_MAX = 10_000;

/** The steps in these notes, in order. A box inside a block of code is code. */
export function stepsIn(notes: string): Step[] {
  if (!notes.includes("[")) return [];
  const out: Step[] = [];
  let code = false;
  for (const [line, words] of notes.split("\n").entries()) {
    if (FENCE.test(words)) { code = !code; continue; }
    const m = code ? null : STEP.exec(words);
    if (m) out.push({ line, text: m[4] ?? "", done: m[2] !== " " });
  }
  return out;
}

/** The notes with one step ticked or not. Unchanged when that line is no longer the step it was. */
export function tickStep(notes: string, step: Step, done: boolean): string {
  const now = stepsIn(notes);
  const same = now.find((s) => s.line === step.line && s.text === step.text) ?? now.find((s) => s.text === step.text);
  return same ? mark(notes, new Set([same.line]), done) : notes;
}

/** The notes with every step open again, for a copy of the task. */
export const openSteps = (notes: string): string => mark(notes, new Set(stepsIn(notes).map((s) => s.line)), false);

const mark = (notes: string, lines: ReadonlySet<number>, done: boolean): string =>
  notes.split("\n").map((words, i) => (lines.has(i) ? words.replace(STEP, `$1${done ? "x" : " "}$3$4`) : words)).join("\n");

/** What was typed or pasted, as steps: one a line, without the mark or the box a copied list has. */
export const stepLines = (text: string): string[] =>
  text.split(/\r\n?|\n/).map((l) => l.replace(/^\s*(?:(?:[-*+•]|\d{1,3}[.)])[ \t]+)?(?:\[[ xX]\][ \t]+)?/, "").trim()).filter(Boolean);

/** The notes with these steps after the last one, or at the end when there are none yet. Null when they do not fit. */
export function addSteps(notes: string, texts: readonly string[]): string | null {
  if (!texts.length) return notes;
  const added = texts.map((t) => `- [ ] ${t}`);
  const last = stepsIn(notes).at(-1);
  let next: string;
  if (last) {
    const lines = notes.split("\n");
    lines.splice(last.line + 1, 0, ...added);
    next = lines.join("\n");
  } else {
    const before = notes.trimEnd();
    next = `${before}${before ? "\n\n" : ""}${added.join("\n")}`;
  }
  return next.length > NOTES_MAX ? null : next;
}
