// Which pages the notes name (`page.links` v1, sdk/js/src/pageLinks.ts), so the Browser can say how many notes link to the page
// in front. The Browser never says which page that is: it asks for all of them and compares on its side. Pure, like match.ts.
import { pageLinksCollector, pagesIn, type PageLinks } from "@mini/sdk/page-links";
import { collabScopeKey } from "@mini/types";
import { NOTES_ROOM, validNote } from "../collab";
import { isTrashed, kindOf, titleOf, type Note } from "../core";
import { parseAddress } from "./match";

const KIND_WORD: Readonly<Record<string, string>> = { clip: "Clip", bookmark: "Bookmark" };

/**
 * The addresses a note names, as they were written: the page it was kept from, then what its text links to. `source.page`
 * never carries a query, and an address without one matches every query of that page. So when the text names the page in
 * full (`/watch?v=a`), that is the better answer and `source.page` is left out, as `namesPage` (match.ts) has it.
 */
export function pagesOf(note: Pick<Note, "text" | "source">): string[] {
  const written = pagesIn(note.text), from = note.source?.page, page = parseAddress(from);
  if (typeof from !== "string" || !page) return written;
  return written.some((u) => { const a = parseAddress(u); return a?.key === page.key && !!a.query; }) ? written : [from, ...written];
}

/** Where this device keeps its copy of the team's notes, for the team workspace or project in front. */
export interface TeamCopy { /** What the notes are called in a row. */ name: string; /** Its notes are the keys under this. */ entries: string; /** True once this person's access was taken away. */ removed: string }

/** The copy of the room the Notes view opens here (sdk/js/src/collab.ts writes it), or null in a workspace that is only on this device. */
export function teamCopyOf(at: { account?: string; org?: string; workspace: string; project?: string }): TeamCopy | null {
  const { account, org, workspace, project } = at;
  if (!account) return null;
  const prefix = `collab/v1/t/${collabScopeKey(project ? "project" : "workspace", { account, orgId: org, workspaceId: workspace, projectId: project })}/${NOTES_ROOM}`;
  return { name: project ? "Project notes" : "Team notes", entries: `${prefix}/e/`, removed: `${prefix}/access-removed` };
}

/** The note of one entry of the kept copy, or null: a deleted one, or one the room itself would refuse. */
export function teamNote(row: unknown): Note | null {
  const e = row as { value?: Note | null; tomb?: unknown } | null | undefined;
  const n = e && typeof e === "object" && e.tomb !== true ? e.value : null;
  return n && typeof n === "object" && typeof n.id === "string" && validNote(n.id, n) === null ? n : null;
}

/** Gathers notes as they are offered, in any order and any number of batches. A note in Trash, or one that cannot be read, is passed over. */
export function notePageLinks(): { offer(values: readonly unknown[]): void; /** Entries of a team's kept copy (`TeamCopy`). */ offerTeam(entries: readonly unknown[], name: string): void; answer(): PageLinks } {
  const found = pageLinksCollector();
  const add = (n: Note | null | undefined, team?: string) => {
    if (!n || typeof n.text !== "string" || isTrashed(n)) return;
    const pages = pagesOf(n);
    // A team's note opens by the same param as one of the person's own. Its row has an id of its own, so neither hides the other.
    if (pages.length) found.add({ id: team ? `team:${n.id}` : n.id, title: titleOf(n.text), kind: KIND_WORD[kindOf(n)] ?? "Note", ...(team ? { sub: team } : {}), updatedAt: n.updatedAt, open: { view: "main", params: { noteId: n.id } } }, pages);
  };
  return {
    offer(values) { for (const n of values as readonly (Note | null | undefined)[]) add(n); },
    offerTeam(entries, name) { for (const e of entries) add(teamNote(e), name); },
    answer: () => found.answer(),
  };
}
