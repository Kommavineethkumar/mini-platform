// What the import window and "Export all notes" do with the worker: ask, add in pieces, take back, collect every page.
import { dayStamp, uniqueNames } from "@mini/bring/text";
import { zipFile, type ZipItem } from "@mini/bring/zip";
import type { api } from "../api";
import type { Note } from "../core";
import { miniFile } from "./miniFile";
import { TOOLS, inCalls, notesWord, type Tool } from "./model";
import type { Plan } from "./plan";

type Api = Pick<typeof api, "importAdd" | "exportAll">;

export interface Added { import: string; added: number; here: number; from: Tool; /** Set when it ended early: what went wrong. What was added before stays, and can be taken back. */ error?: unknown }

/**
 * Adds a plan's notes, a piece at a time. The host keeps each piece whole with the record that takes it back, so an import that
 * stops half way is still one import. Rejects only when nothing was added at all.
 */
export async function addNotes(plan: Plan, from: Tool, copies: boolean, a: Pick<Api, "importAdd">, opts: { workspace?: string; onProgress?: (added: number) => void } = {}): Promise<Added> {
  const out: Added = { import: "", added: 0, here: 0, from };
  for (const notes of inCalls(plan.adds.map((n) => n.note))) {
    try {
      const r = await a.importAdd({ notes, from, ...(out.import ? { import: out.import } : {}), ...(copies ? { duplicates: "keep" as const } : {}), ...(opts.workspace === undefined ? {} : { expectedWorkspace: opts.workspace }) });
      // A first piece that added nothing began nothing.
      if (r.added) out.import = r.import;
      out.added += r.added;
      out.here += r.here;
      opts.onProgress?.(out.added);
    } catch (e) {
      if (!out.added) throw e;
      return { ...out, error: e };
    }
  }
  return out;
}

/** "128 notes added from Notion." */
export const addedWords = (n: number, from: Tool): string => `${notesWord(n)} added from ${TOOLS[from]}`;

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
