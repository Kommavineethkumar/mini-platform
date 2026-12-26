// Opening a source from a note, on the person's own press: the Browser at the passage, the Reader at the page, the Editor at the lines. The installed
// apps are asked first, since a refused open would only show the shell's own notice: without the Browser a page opens as a
// plain link does, and without the Reader the note says so.
import { mini, sourceView, type SourceRef } from "@mini/sdk";
import { openFromNote } from "../kinLinks";

/** The little this needs of `mini`, so a test can stand in for the shell. */
export interface OpenHost {
  apps(): Promise<unknown>;
  openView(o: { app: string; view: string; params: Record<string, unknown> }): void;
  openPlain(url: string): void;
  say(message: string): void;
}

export const openHost: OpenHost = {
  apps: () => mini.request("GET", "/api/v1/apps?context=current"),
  openView: (o) => mini.ui.openView(o),
  openPlain: (url) => { window.open(url, "_blank", "noopener,noreferrer"); },
  say: (m) => { mini.ui.toastError?.(m); },
};

/** Whether app `id` can be opened here: "yes" too when the list cannot be read, so the open is tried. */
export async function appState(id: string, h: OpenHost): Promise<"yes" | "missing" | "off"> {
  try {
    const list = await h.apps();
    if (!Array.isArray(list)) return "yes";
    const app = list.find((a: { id?: unknown } | null) => a?.id === id) as { enabled?: unknown } | undefined;
    return !app ? "missing" : app.enabled === false ? "off" : "yes";
  } catch { return "yes"; }
}

/** Where the note is, so that a source kept elsewhere is opened there; nothing while the view is not in Mini yet. */
const here = () => { try { return mini.context; } catch { return undefined; } };
/**
 * Open `source`. `row` is the note's own row in Mini's sidebar while Kin is on (kinLinks.ts): a page then opens naming it, so
 * its tab reads "Opened from" the note; with no words to look for it goes the way every other link of the note does.
 */
export async function openSource(source: SourceRef, row?: string, h: OpenHost = openHost): Promise<void> {
  if (source.kind === "page" && row && !source.quote) return openFromNote(source.url, row);
  const view = sourceView(source, here()), state = await appState(view.app, h);
  if (state === "yes") {
    // Who sent it comes from Mini, never from the params: the shell stamps the row with Notes' own id.
    h.openView(source.kind === "page" && row ? { ...view, params: { ...view.params, kinFrom: row } } : view);
  } else if (source.kind === "page") h.openPlain(source.url);
  else h.say(missing(view.app, state));
}

const missing = (app: string, state: "missing" | "off"): string => {
  const name = app === EDITOR ? "The Editor" : app === "dev.mini.files" ? "Files" : "The Reader";
  return state === "off" ? `${name} is turned off. Turn it on in the Library, then try again.` : `${name} is not installed here. Install it from the Library, then try again.`;
};
const EDITOR = "dev.mini.editor";

/** Open a file of the workspace in the Editor where nothing is known of its lines. */
export async function openFile(path: string, h: OpenHost = openHost): Promise<void> {
  const state = await appState(EDITOR, h);
  if (state === "yes") h.openView({ app: EDITOR, view: "main", params: { path } }); else h.say(missing(EDITOR, state));
}
