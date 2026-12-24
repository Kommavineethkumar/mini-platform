// Taking each file to its app, by the way in that app already has:
//  - Most apps are handed the files themselves (`file.bring`, CONTRACT § 5) and show their own next step: Reader opens one, the
//    others open their import with it, say what they found and ask before anything is saved.
//  - Notes and the Browser's bookmarks have an import action, run as the person.
//  - Files and the Editor open what is in the workspace folder, so a copy is written there first, never over a file.
// A password list goes to Vault's frame and nowhere else.
import { api, HostError } from "../../api/client";
import { slimFile, MAX_FILE, MAX_READ, IMPORT_ACTION, UNDO_ACTION, previewNote } from "../../state/movingStore";
import { activeContext, appById, focusView, layout, openView } from "../../state/store";
import { sameContext } from "../../state/contextSwitch";
import { meantFirst } from "../../state/viewsUsed";
import { callFrame, frameById } from "../bridge";
import { type BroughtFile, parseBrought } from "@mini/sdk/broughtFile";
import { APP, freeName, plainName, type AppKey } from "./places";
import { textOf } from "./recognise";
import { toBase64 } from "../../pages/settings/packageRead";

export type Outcome = { ok: true; note: string; open?: { label: string; go: () => void }; undo?: () => void } | { ok: false; note: string };
const no = (note: string): Outcome => ({ ok: false, note });
const s = (k: number, one: string, many = `${one}s`) => `${k.toLocaleString("en-US")} ${k === 1 ? one : many}`;
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

export const BRING = "file.bring";
/** How long an app that is only opening has to take the file. */
const TAKE_MS = 12_000;
let hands = 0;

/** Open the app and hand it the file, or all of a folder. The same `id` goes with every try, so an app that heard twice takes it once. */
export async function handToApp(key: AppKey, brought: File | readonly BroughtFile[], ms = TAKE_MS): Promise<Outcome> {
  const files = brought instanceof File ? [{ file: brought, path: brought.name }] : parseBrought({ files: brought }), [first] = files ?? [];
  if (!files || !first) return no("That is more than can be handed over at once. Bring fewer files.");
  // One file by itself goes as it always did; a list says where each one was.
  const what = files.length === 1 && first.path === first.file.name ? { file: first.file } : { file: first.file, files };
  const app = APP[key], id = `${Date.now().toString(36)}-${++hands}`;
  const at = showApp(app.id);
  if (!at) return no(`${app.name} could not be opened.`);
  for (const end = Date.now() + ms; Date.now() < end; await wait(200)) {
    // Only the view in front is asked: one of the app's out of sight would take the file and nobody would see it. An app says
    // it is ready a moment before its screen can take anything, so it is asked again until it answers.
    const ctx = frameById(at);
    if (ctx?.appId !== app.id || !ctx.ready) continue;
    const out = (await callFrame(ctx, BRING, { id, ...what }, 3000)).output as { taken?: boolean; why?: string; later?: boolean } | null | undefined;
    if (out?.taken) return { ok: true, note: `Handed to ${app.name}.` };
    if (out?.taken === false && !out.later) return no(out.why || `${app.name} can't take it here right now.`);
  }
  return no(`${app.name} did not take ${files.length === 1 ? "the file" : "the files"}. Update ${app.name} from the Library, or use its own import.`);
}

/** The app's view, in front: the one that is open, as its icon in the sidebar would bring it, else a new one. */
function showApp(appId: string): string | null {
  const main = appById.peek().get(appId)?.manifest.views[0]?.id;
  const open = meantFirst(layout.peek().items.filter((i) => i.appId === appId && i.viewId === main && i.slot !== "sidebar-panel"))[0];
  if (open) { focusView(open.id); return open.id; }
  return openView({ appId, viewId: main });
}

const MAX_NOTE = 200_000;
/** Add text files as notes, all in one go. One outcome a file, in order. */
export async function addNotes(files: readonly File[]): Promise<Outcome[]> {
  const out: (Outcome | null)[] = files.map(() => null);
  const send: { at: number; name: string; text: string }[] = [];
  for (const [at, f] of files.entries()) {
    if (f.size > MAX_NOTE * 3 + 8192) { out[at] = no("Too long for one note. Keep it in the workspace folder instead."); continue; }
    let text: string | null = null;
    try { text = textOf(new Uint8Array(await f.arrayBuffer())); } catch { /* said below */ }
    if (text === null) out[at] = no("Its text could not be read. Save it as UTF-8 and choose it again.");
    // The import reads Markdown, and plain text is Markdown.
    else send.push({ at, name: /\.(md|markdown)$/i.test(f.name) ? f.name : `${f.name.replace(/\.te?xt$/i, "")}.md`, text });
  }
  for (let i = 0; i < send.length; i += 10) {
    const batch = send.slice(i, i + 10);
    try {
      const r = await api.invoke({ action: "notes.import.v1", input: { files: batch.map(({ name, text }) => ({ name, text })) } });
      if (r.status === "pending") { for (const b of batch) out[b.at] = no("Notes waits for your yes in Requests. Approve it there and the note is added."); continue; }
      if (r.status !== "ok") { const why = r.error?.message || "Notes said no."; for (const b of batch) out[b.at] = no(why); continue; }
      const got = (r.output ?? {}) as { imported?: { id: string; file?: string }[]; skipped?: { file: string; reason: string }[] };
      const made = [...(got.imported ?? [])], left = [...(got.skipped ?? [])];
      for (const b of batch) {
        const skip = left.findIndex((x) => x.file === b.name);
        const why = skip >= 0 ? left.splice(skip, 1)[0]?.reason : undefined;
        if (why) { out[b.at] = no(`Not added: ${why.charAt(0).toLowerCase()}${why.slice(1)}.`.replace(/\.\.$/, ".")); continue; }
        const at = made.findIndex((x) => x.file === undefined || x.file === b.name), note = at >= 0 ? made.splice(at, 1)[0] : undefined;
        out[b.at] = note ? { ok: true, note: "Added to Notes.", open: { label: "Open the note", go: () => { openView({ appId: APP.notes.id, viewId: "main", params: { noteId: note.id } }); } } }
          : no("Notes did not say what became of it. Look in Notes before you add it again.");
      }
    } catch (e) { for (const b of batch) out[b.at] = no(wordsOf(e, "Notes could not be reached.")); }
  }
  return out.map((x) => x ?? no("Not added."));
}

/** Add a bookmarks file through the Browser's own import, which skips what is there already and can take it all back. */
export async function addBookmarks(file: File): Promise<Outcome> {
  if (file.size > MAX_READ) return no("Too big to add here. Use Import in the Browser's Bookmarks page.");
  let html: string;
  try { html = slimFile(await file.text()); } catch { return no("The file could not be read."); }
  if (html.length > MAX_FILE) return no("Too big to add here. Use Import in the Browser's Bookmarks page.");
  try {
    const r = await api.invoke({ action: IMPORT_ACTION, input: { html, source: "a file" } });
    if (r.status === "pending") return no("The Browser waits for your yes in Requests. Approve it there and the bookmarks are added.");
    if (r.status !== "ok") return no(r.error?.message || "The Browser said no.");
    const o = (r.output ?? {}) as { recognized?: boolean; added?: number; duplicates?: number; overCap?: number; batch?: string | null };
    if (!o.recognized || !o.added) return no(previewNote(o));
    const batch = o.batch;
    const rest = [o.duplicates ? `${o.duplicates.toLocaleString("en-US")} already there` : "", o.overCap ? `${o.overCap.toLocaleString("en-US")} over the limit, left out` : ""].filter(Boolean).join(", ");
    return { ok: true, note: `Added ${s(o.added, "bookmark")}${rest ? `, ${rest}` : ""}.`, open: { label: "Open the Browser", go: () => { openView({ appId: APP.browser.id }); } },
      ...(batch ? { undo: () => { void api.invoke({ action: UNDO_ACTION, input: { batch } }).catch(() => {}); } } : {}) };
  } catch (e) { return no(wordsOf(e, "The Browser could not be reached.")); }
}

/** One write carries at most this much (the host takes 10 MB). */
const PIECE = 6 * 1024 * 1024;
export const MAX_KEEP = 500 * 1024 * 1024;

/** The app whose access to the workspace folder writes the copy: one that is here and may write there. */
export const folderWriter = (): string | null => [APP.files.id, APP.editor.id].find((id) => appById.value.get(id)?.enabled) ?? null;

/** Whether the workspace has a folder on this computer, or null when nothing here can tell. */
export async function hasFolder(): Promise<boolean | null> {
  const app = folderWriter();
  if (!app) return null;
  try { await api.capAs((await api.appToken(app)).token, "host.fs", "stat", { path: "." }); return true; }
  catch (e) { return isNoFolder(e) ? false : null; }
}
const isNoFolder = (e: unknown) => e instanceof HostError && (e.detail as { reason?: unknown } | undefined)?.reason === "no_workspace_folder";

/** Write a copy into the workspace folder under a free name, then open it in its app. */
export async function keepCopy(file: File, open: AppKey): Promise<Outcome> {
  const app = folderWriter();
  if (!app) return no("Files is not here, so there is nothing to write the copy with.");
  if (file.size > MAX_KEEP) return no("Larger than 500 MB. Copy it into the folder yourself.");
  const at = activeContext.peek(), name = plainName(file.name);
  let path = "";
  const cap = async (op: string, args: Record<string, unknown>) => api.capAs((await api.appToken(app)).token, "host.fs", op, args);
  const piece = async (from: number) => toBase64(new Uint8Array(await file.slice(from, from + PIECE).arrayBuffer()));
  try {
    const first = await piece(0);
    for (let k = 1; !path; k++) {
      const tried = freeName(name, k);
      try { await cap("create", { path: tried, content: first, encoding: "base64" }); path = tried; }
      catch (e) { if (!(e instanceof HostError) || e.code !== "conflict" || k >= 50) throw e; }
    }
    for (let from = PIECE; from < file.size; from += PIECE) {
      if (at && activeContext.peek() && !sameContext(at, activeContext.peek())) throw new Error("The workspace changed while it was copied.");
      await cap("write", { path, content: await piece(from), encoding: "base64", append: true });
    }
  } catch (e) {
    // Half a copy is worse than none.
    if (path) await cap("remove", { path }).catch(() => {});
    return no(isNoFolder(e) ? "This workspace has no folder yet." : wordsOf(e, "The copy could not be written."));
  }
  return { ok: true, note: `Kept as ${path} in your workspace folder.`, open: { label: `Open in ${APP[open].name}`, go: () => { openView({ appId: APP[open].id, params: { path } }); } } };
}

const wordsOf = (e: unknown, plain: string) => (e instanceof Error && e.message ? e.message : plain);
