// Where the "Kept about this" panel gets its sections. Today there is one source: Notes' own `notes.about.v1`.
//
// THE SEAM for sections kept in other apps' stores (Agent memory, skills, Browser bookmarks, Vault items): each would
// be one more `AboutSource` in `ABOUT_SOURCES`. None is built, because Notes has no way to ask another app that
// question yet: it needs a provider mechanism in Mini (an app declaring that it answers "what do you keep about this
// subject", and Mini relaying the question to it under the person's grant). Until then this list has one entry.
import { mini } from "@mini/sdk";
import type { NotesActions } from "../core";
import type { AboutSection, AboutSubject } from "./match";

/** One place kept things live. `lookup` answers only the sections that hold something, in the order they are shown. */
export interface AboutSource {
  /** Stable, for keys and tests. */
  id: string;
  lookup(subject: AboutSubject): Promise<AboutSection[]>;
}

/** The action's input for a subject the panel already checked. */
export function lookupInput(s: AboutSubject): NonNullable<NotesActions["notes.about.v1"]["input"]> {
  if (s.kind === "page") return { url: s.url, title: s.title };
  if (s.kind === "chat") return { chatId: s.chatId, title: s.title };
  return { path: s.path, title: s.title, ...(s.page ? { page: s.page } : {}) };
}

/** Notes itself: the same action an agent or another app calls. */
export const notesSource: AboutSource = {
  id: "notes",
  lookup: async (subject) => (await mini.typed<NotesActions>().call("notes.about.v1", lookupInput(subject))).sections,
};

/** Every source, in the order their sections are shown. Other apps' providers plug in here (see the note above). */
export const ABOUT_SOURCES: readonly AboutSource[] = [notesSource];

/** The sections of every source, one after the other. A source that fails fails the lookup: the panel says so. */
export async function lookupAbout(subject: AboutSubject, sources: readonly AboutSource[] = ABOUT_SOURCES): Promise<AboutSection[]> {
  const all = await Promise.all(sources.map((s) => s.lookup(subject)));
  return all.flat();
}

/** Save a note jotted about the subject (match.ts `jotInput`), through the same `notes.create.v1` as everything else. */
export function createJot(input: Record<string, unknown>, expectedWorkspace: string | undefined): Promise<unknown> {
  return mini.call("notes.create.v1", { ...input, ...(expectedWorkspace ? { expectedWorkspace } : {}) });
}
