// The one other app Cookbook works with, Notes, and only on a person's press: the week or the shopping list as a note there. It is
// offered only while Notes is installed and on in this workspace, and everything else is the same without it.
import { mini } from "@mini/sdk";
import { useEffect, useState } from "preact/hooks";

const NOTES = "dev.mini.notes";
const APPS = "/api/v1/apps?context=current";

async function hasNotes(): Promise<boolean> {
  try {
    const apps = await mini.request<unknown>("GET", APPS);
    return Array.isArray(apps) && apps.some((a: { id?: unknown; enabled?: unknown } | null) => a?.id === NOTES && a.enabled !== false);
  } catch { return false; }
}

/** Whether Notes can be used now. Asked again when the app comes back into sight: it may have been installed since. */
export function useNotes(): boolean {
  const [there, setThere] = useState(false);
  useEffect(() => {
    let live = true;
    const look = (): void => { void hasNotes().then((yes) => { if (live) setThere(yes); }); };
    look();
    const offs = [mini.on("visibility", (visible) => { if (visible) look(); }), mini.on("context", look)];
    return () => { live = false; for (const off of offs) off(); };
  }, []);
  return there;
}

/** Makes one note and answers with its id. `waiting`: Mini asks the person first. */
export async function makeNote(text: string, waiting: () => void): Promise<string> {
  const { id } = await mini.call<{ id: string }>("notes.create.v1", { text, app: "Cookbook", expectedWorkspace: mini.context.workspace }, { onPending: waiting });
  return id;
}
export const openNote = (noteId: string): void => { void mini.ui.openView({ app: NOTES, view: "main", params: { noteId } }); };
