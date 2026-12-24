// Review one file after another (Labs, `labsGitChanges`): a line written about one line of a change, and the hand-off of them
// all to the Agent's box, where the person reads and sends them. Plain data in and out.
import { fenced, MAX_ASK_CHARS } from "../ask";
import type { DiffRow, LineRow } from "../diff";

export interface Note {
  id: number;
  path: string;
  /** "src/a.ts:12", or for a line that went, where it was. */
  where: string;
  words: string;
  /** The lines around it, as a patch shows them. */
  around: string;
}
export const MAX_NOTES = 40;
export const MAX_NOTE_CHARS = 500;
const AROUND = 3, MAX_LINE = 400;

/** "Line 12", or "Line 12, removed". */
export const lineWords = (r: LineRow): string => (r.kind === "del" ? `Line ${r.a}, removed` : `Line ${r.b}`);

/** What a note on row `i` says of its place, without the words; null for a row that is no line. */
export function placeOfNote(path: string, rows: readonly DiffRow[], i: number): Pick<Note, "path" | "where" | "around"> | null {
  const r = rows[i];
  if (!r || r.kind === "gap") return null;
  let from = i, to = i;
  while (from > 0 && i - from < AROUND && rows[from - 1]?.kind !== "gap") from--;
  while (to < rows.length - 1 && to - i < AROUND && rows[to + 1]?.kind !== "gap") to++;
  const around = rows.slice(from, to + 1).map((x) => {
    const l = x as LineRow;
    return `${l.kind === "add" ? "+" : l.kind === "del" ? "-" : " "}${l.text.length > MAX_LINE ? `${l.text.slice(0, MAX_LINE)}…` : l.text}`;
  }).join("\n");
  return { path, where: r.kind === "del" ? `${path}, a removed line (line ${r.a} in the last commit)` : `${path}:${r.b}`, around };
}

export const notesLabel = (n: number): string => `${n} ${n === 1 ? "note" : "notes"}`;

/** The `ask.agent` hand-off: every note with its place in the question, filled in and not sent; the lines around them attached. */
export function notesAsk(notes: readonly Note[]) {
  let room = MAX_ASK_CHARS - 200;
  const parts: string[] = [];
  notes.forEach((n, i) => {
    const part = `${i + 1}. ${n.where}\nNote: ${n.words}\n${fenced(n.around, "diff")}\n`;
    if (part.length <= room) { parts.push(part); room -= part.length; }
  });
  return {
    intent: "ask.agent" as const,
    data: {
      prompt: `I looked through the changes since my last commit. Please go through my ${notes.length === 1 ? "note" : `${notes.length} notes`}:\n\n${notes.map((n, i) => `${i + 1}. ${n.where}: ${n.words}`).join("\n")}`,
      attachments: [{ kind: "file", title: `Lines around ${notesLabel(notes.length)}`, text: parts.join("\n") }],
    },
  };
}
