// What the import window and "Export all notes" do with the worker: ask, add in pieces, take back, collect every page.
import { dayStamp, uniqueNames } from "@mini/bring/text";
import { zipFile, type ZipItem } from "@mini/bring/zip";
import type { api } from "../api";
import type { Note } from "../core";
import { miniFile } from "./miniFile";
import type { PictureKeeper } from "./keepPictures";
import { TOOLS, CHECK_MARKS, count, inCalls, notesWord, type NewNote, type Tool } from "./model";
import type { Plan } from "./plan";

type Api = Pick<typeof api, "importAdd" | "importCheck" | "exportAll">;

/** Which of these marks are here, asked in as many calls as it takes. */
export async function askHere(marks: readonly string[], a: Pick<Api, "importCheck">, workspace?: string): Promise<Set<string>> {
  const here = new Set<string>();
  for (let i = 0; i < marks.length; i += CHECK_MARKS) for (const m of (await a.importCheck(marks.slice(i, i + CHECK_MARKS), workspace)).here) here.add(m);
  return here;
}

export interface Added {
  import: string; added: number; here: number; from: Tool;
  /** Set when pictures came along: how many are in the folder, how many were not kept, and why. */
  pictures?: { there: number; left: number; why: string };
  /** What was added, where that is not whole notes. */
  said?: string;
  /** The person stopped it. */
  stopped?: true;
  /** Set when it ended early: what went wrong. What was added before stays, and can be taken back. */
  error?: unknown;
}

/**
 * Adds a plan's notes, a piece at a time. The host keeps each piece whole with the record that takes it back, so an import that
 * stops half way is still one import. Rejects only when nothing was added at all. `keeper`: keeps the pictures of each piece
 * first, as a note names the file its picture became.
 */
export async function addNotes(plan: Plan, from: Tool, copies: boolean, a: Pick<Api, "importAdd">, opts: { workspace?: string; onProgress?: (added: number) => void; keeper?: PictureKeeper } = {}): Promise<Added> {
  const out: Added = { import: "", added: 0, here: 0, from }, { keeper } = opts;
  const add = async (notes: NewNote[]): Promise<void> => {
    const r = await a.importAdd({ notes, from, ...(out.import ? { import: out.import } : {}), ...(copies ? { duplicates: "keep" as const } : {}), ...(opts.workspace === undefined ? {} : { expectedWorkspace: opts.workspace }) });
    // A first piece that added nothing began nothing.
    if (r.added) out.import = r.import;
    out.added += r.added;
    out.here += r.here;
    opts.onProgress?.(out.added);
  };
  try {
    await keeper?.begin();
    for (const piece of inCalls(plan.adds.map((n) => ({ ...n, text: n.note.text })))) {
      if (!keeper) { await add(piece.map((n) => n.note)); continue; }
      const notes: NewNote[] = [];
      for (const n of piece) {
        const text = await keeper.textOf(n);
        // What is finished is added; the note a stop fell into is not, as it would be here without its pictures.
        if (text === null) { out.stopped = true; break; }
        notes.push({ ...n.note, text });
      }
      try { for (const some of inCalls(notes)) await add(some); } finally { await keeper.remember(out.import); }
      if (out.stopped) break;
    }
  } catch (e) {
    if (!out.added) throw e;
    out.error = e;
  }
  return keeper ? { ...out, pictures: { there: keeper.there.size, left: keeper.left, why: keeper.why } } : out;
}

/** "128 notes added from Notion", "12 notes and 3 pictures added from Google Keep". */
export const addedWords = (n: number, from: Tool, pictures = 0): string => `${notesWord(n)}${pictures ? ` and ${count(pictures, "picture")}` : ""} added from ${TOOLS[from]}`;
/** What to say after that, when not all of it came. */
export function restWords({ pictures, stopped }: Added): string {
  const left = pictures?.left ?? 0;
  return [
    ...(stopped ? ["You stopped it, so the rest was not added."] : []),
    ...(left ? [`${count(left, "picture")} ${left === 1 ? "was" : "were"} not kept, so the ${left === 1 ? "note says its name" : "notes say their names"}. ${pictures?.why ?? ""}`.trim()] : []),
  ].join(" ");
}

/** Every note as a ZIP of Markdown files, or null when there are none. `mine`: the notes at hand, where the worker does not keep them (a team's). */
export async function allNotes(a: Pick<Api, "exportAll">, mine?: readonly Note[]): Promise<{ name: string; count: number; bytes: Uint8Array<ArrayBuffer> } | null> {
  const items: ZipItem[] = [], unique = uniqueNames();
  const put = (f: { name: string; content: string }): void => { items.push([`${unique(f.name.replace(/\.md$/, ""))}.md`, f.content]); };
  if (mine) for (const n of mine) put(miniFile(n));
  else for (let cursor: string | undefined, first = true; first || cursor; first = false) {
    const page = await a.exportAll(cursor);
    for (const f of page.files) put(f);
    cursor = page.cursor;
  }
  return items.length ? { name: `Notes ${dayStamp()}.zip`, count: items.length, bytes: zipFile(items) } : null;
}
