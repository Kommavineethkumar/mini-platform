// A finished download into the person's work (`labsDownloads`): the live half. One press asks the host for a copy in the
// workspace's folder and hands that copy to the app for it, with `open.file` or `show.file` (CONTRACT § 3.8). Nothing here runs
// without a press, the download itself stays where it was saved, and a private download never gets this far. The rules and the words
// are in core/keepDownload.ts.
import { signal } from "@preact/signals";
import { projectHere } from "@mini/kit";
import { downloadOpenData, type Download } from "./core/downloads";
import { APP_NAME, appFor, canKeep, folderOf, folderWords, keepProblem, mimeFor, placeFor, readKeptPath, reasonOf, type Kept } from "./core/keepDownload";
import { downloadsLandOn } from "./landing";
import { downloads, dropKeepId, noteKept, openDownloadInReader, quietToast, reviewedDownload } from "./live";
import { mini } from "./mini";
import { wv } from "./webview";

// biome-ignore lint/suspicious/noTemplateCurlyInString: the host's literal placeholder, not a template
const WORKSPACE = "${workspace}";
const workspaceNow = (): string | undefined => mini.context?.workspace;

/** Downloads whose copy is on its way (row ids). */
export const keeping = signal<readonly string[]>([]);
/** What went wrong with a download's last press, said on its row. For this view only. */
export const keepNotes = signal<Readonly<Record<string, string>>>({});
const drawn = new Map<string, number>();
/** A row or card for this download is on screen, so what goes wrong is said there. Returns the way to stop. */
export function keepShown(id: string): () => void {
  drawn.set(id, (drawn.get(id) ?? 0) + 1);
  return () => { const n = (drawn.get(id) ?? 1) - 1; if (n > 0) drawn.set(id, n); else drawn.delete(id); };
}
function say(id: string, text: string): void {
  const { [id]: _was, ...rest } = keepNotes.peek();
  // Only rows still listed keep one, so this stays as short as the list.
  const listed = new Set(downloads.peek().map((d) => d.id));
  keepNotes.value = Object.fromEntries([...Object.entries(rest).filter(([k]) => listed.has(k)), ...(text && listed.has(id) ? [[id, text]] : [])]);
  if (text && !drawn.has(id)) quietToast(text);
}

/** A copy can be offered for this download, here and now. */
export const keepable = (d: Download): boolean => downloadsLandOn.value && canKeep(d, workspaceNow());
/** The copy made before, in this workspace. */
export const keptHere = (d: Download): Kept | undefined => (d.kept && d.kept.workspace === workspaceNow() ? d.kept : undefined);

/** Show a kept copy in its folder. */
export async function showKept(d: Download): Promise<void> {
  const kept = keptHere(d);
  if (kept) await hand(d, kept.path, true);
}

/** Give the copy to its app. What kept it from opening is said, unless the person closed the choice of apps. */
async function hand(d: Download, path: string, show: boolean): Promise<void> {
  const app = show ? "files" : appFor(path), where = `${WORKSPACE}/${path}`;
  const kept = `The copy is in ${folderWords(folderOf(path))}.`;
  try {
    const { path: _saved, mime: _pdf, ...from } = downloadOpenData(d);
    const mime = mimeFor(path);
    const result = app === "files"
      ? await mini.intents.send({ intent: "show.file", data: { path: where } })
      : await mini.intents.send({ intent: "open.file", data: { ...from, path: where, ...(mime ? { mime } : {}) } });
    if (result.ok || result.status === "cancelled") say(d.id, "");
    else if (result.status === "none") say(d.id, `${APP_NAME[app]} is not here to open it. ${kept}`);
    else if (result.status === "denied") say(d.id, `Opening it in ${APP_NAME[app]} was not allowed. ${kept}`);
    else if (result.status === "pending") say(d.id, `Opening it waits for your answer in Requests. ${kept}`);
    else say(d.id, `${APP_NAME[app]} couldn’t open it. ${kept}`);
  } catch { say(d.id, `Mini couldn’t reach ${APP_NAME[app]}. ${kept}`); }
}

/**
 * The press: a copy in `folder` (else where the last copy went, else the place this download has by itself), then the app for it. A
 * copy that is still there is opened and not made again; the host looks.
 */
export async function keepAndOpen(d: Download, folder?: string): Promise<void> {
  const row = reviewedDownload(d), workspace = workspaceNow();
  if (!row || !keepable(row) || keeping.peek().includes(row.id)) return;
  keeping.value = [...keeping.peek(), row.id];
  try {
    say(row.id, "");
    const before = keptHere(row);
    const to = folder ?? (before ? folderOf(before.path) : placeFor(row, projectHere()).folder);
    let path: string | undefined;
    try {
      // Without an id only a copy from an earlier run is known: its app says if it is gone.
      path = row.keepId ? readKeptPath((await wv.keepDownload({ keepId: row.keepId, folder: to, name: row.name, ...(workspace ? { workspace } : {}) })).path) : before?.path;
    } catch (e) {
      // Mini was started again since: the copy made before is still the one to open, unless another folder was asked for.
      if (reasonOf(e) === "not_known" && before && folder === undefined) path = before.path;
      else {
        // The same press would fail the same way each time, so the button goes and the reason is said once.
        if (reasonOf(e) === "not_known") { say(row.id, ""); dropKeepId(row.id); quietToast(keepProblem(e), undefined, 8000); return; }
        say(row.id, keepProblem(e));
        return;
      }
    }
    if (!path) { say(row.id, keepProblem(null)); return; }
    // The copy went where the press was. Opening it here would look for it in the wrong folder.
    if (workspaceNow() !== workspace) { quietToast(`${row.name} was kept in the workspace you were in.`); return; }
    if (workspace) noteKept(row.id, { path, workspace });
    await hand(row, path, false);
  } finally { keeping.value = keeping.peek().filter((id) => id !== row.id); }
}

/** "Open in Reader" wherever it is offered: with a copy in the workspace's folder where that can be made, else as before. */
export const openPdf = (d: Download): Promise<void> => (keepable(d) ? keepAndOpen(d) : openDownloadInReader(d));

/** Test hook. */
export function resetKeepForTest(): void { keeping.value = []; keepNotes.value = {}; drawn.clear(); }
