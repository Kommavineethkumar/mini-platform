// The person's notes to choose from (Labs, `labsOutAndBack`; LayNote.tsx): the newest, or those that have the words typed, asked of Notes
// only while the dialog is open. Of what comes back only a name, the first words and a time are kept, cut to a row's length; the note
// itself is read again, alone, when it is chosen (notesLink.ts). Notes leaves its Trash out of both answers.
import { mini } from "@mini/sdk";
import { sameInNote } from "./copyNote";
import { cut, line } from "./handoff";
import { notesAway } from "./notesLink";

export const NOTES_LIST = "notes.list.v1", NOTES_SEARCH = "notes.search.v1";
/** How many rows are shown. The list puts pinned notes first, so more are asked for than are shown and the newest are picked here. */
export const ROWS = 8;
const LIST = 200, FOUND = 50, WAIT_MS = 15_000, NAME_MAX = 200, WORDS_MAX = 120, ID_MAX = 1024;

export interface NoteRow { id: string; title: string; /** The first words under the title, or those around what was searched. */ words: string; at: number }
export type NotesFound = { is: "found"; rows: NoteRow[]; /** Others match too. */ more: boolean } | { is: "failed"; why: string };

/** The first words of a note that are not its title. */
export function firstWords(text: string, title: string): string {
  const rows = sameInNote(text.slice(0, 2000)).split("\n").map((r) => line(r.replace(/^#{1,6}\s+/, "").replace(/^(?:- |> ?)/, ""))).filter((r) => /[\p{L}\p{N}]/u.test(r));
  if (rows[0] === line(title)) rows.shift();
  return cut(rows.slice(0, 4).join(" "), WORDS_MAX);
}
function readRow(v: unknown): NoteRow | null {
  const n = (typeof v === "object" && v !== null ? v : {}) as Record<string, unknown>;
  // A notebook is cells to run, not lines.
  if (typeof n.id !== "string" || !n.id || n.id.length > ID_MAX || typeof n.updatedAt !== "number" || !Number.isFinite(n.updatedAt) || n.trashed === true || n.kind === "notebook") return null;
  const title = typeof n.title === "string" ? cut(line(n.title), NAME_MAX) : "";
  return { id: n.id, title: title || "Untitled note", words: typeof n.snippet === "string" ? cut(line(n.snippet), WORDS_MAX) : typeof n.text === "string" ? firstWords(n.text, title) : "", at: n.updatedAt };
}

export async function findNotes(query: string): Promise<NotesFound> {
  try {
    const q = query.trim(), answer = await mini.call<{ notes?: unknown } | null>(q ? NOTES_SEARCH : NOTES_LIST, q ? { query: q, limit: FOUND } : { limit: LIST }, { timeoutMs: WAIT_MS });
    if (!Array.isArray(answer?.notes)) return { is: "failed", why: "Notes answered something Canvas cannot read." };
    const rows = answer.notes.flatMap((n: unknown) => readRow(n) ?? []);
    if (!q) rows.sort((a, b) => b.at - a.at);
    return { is: "found", rows: rows.slice(0, ROWS), more: rows.length > ROWS };
  } catch { return { is: "failed", why: (await notesAway()) ?? "Your notes could not be read just now." }; }
}
