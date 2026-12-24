// What was typed in the Greeting's box, kept as a note: not every thought is a question for the Agent. Notes' own action keeps
// it, in the workspace in front; the Dashboard stores nothing of it.
import type { HostApi } from "../client";

export const NOTES_APP = "dev.mini.notes";
export const NOTE_ACTION = "notes.create.v1";

/** Notes is here and can take a note. A list that cannot be read counts as no, so nothing is offered that would fail. */
export const canSaveNote = (host: Pick<HostApi, "actions">): Promise<boolean> =>
  host.actions().then((list) => list.some((a) => a.id === NOTE_ACTION && (!a.appId || a.appId === NOTES_APP)), () => false);

/** Keep `text` as a new note. Answers with the note's id, for the way to it, when Notes gave one. */
export async function saveNote(host: Pick<HostApi, "invokePerson">, text: string, workspace: string): Promise<string | undefined> {
  const r = await host.invokePerson(NOTE_ACTION, { text, ...(workspace ? { expectedWorkspace: workspace } : {}) });
  const id = typeof r === "object" && r !== null ? (r as { id?: unknown }).id : undefined;
  return typeof id === "string" ? id : undefined;
}
