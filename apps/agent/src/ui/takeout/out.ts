// The ways out of the export window: a file, the clipboard, Files, Notes and "Send to…". Each takes the document as it was made for the
// window, so nothing goes that was not in its preview. Nothing here is sent anywhere the person did not pick.
import { zipFile } from "@mini/bring/zip";
import { sendTextRequest, sendTitle, sendTo } from "@mini/sdk/sendTo";
import { sha256Hex } from "@mini/sdk/sha256";
import { type ChatDoc, documentMarkdown, documentText, fileBase, type Show } from "../../core/takeout/document";
import { clipboardPage, documentHtml, pageFile } from "../../core/takeout/page";
import type { Look } from "../../core/takeout/styles";
import type { Controller } from "../controller";
import { copyText } from "../copy";
import { openSaveToNotes } from "../notesFromChat";
import { chatBack } from "../sendTo";
import { drawMath } from "./math";
import { drawPictures, MOST, pngOf } from "./picture";
import { printDocument } from "./print";

export type Format = "page" | "pdf" | "picture" | "markdown" | "text";
export interface Made { doc: ChatDoc; format: Format; look: Look; show: Show }
/** What happened, in words; none where the shell or the print window says it. */
export interface Went { ok: boolean; says: string }
const no = (says: string): Went => ({ ok: false, says });

/** Tells this selection from another one of the same chat, so both can be brought back. It is a mark, not the chat's id. */
const keyOf = (doc: ChatDoc): string => sha256Hex(JSON.stringify([doc.id, doc.turns.map((t) => t.id)])).slice(0, 32);
export const pageOf = (m: Made): string => pageFile(m.doc, { look: m.look, times: m.show.times, math: drawMath }, keyOf(m.doc));
export const ENDS: Record<Format, string> = { page: "html", pdf: "pdf", picture: "png", markdown: "md", text: "txt" };
export const nameOf = (m: Pick<Made, "doc" | "format">): string => `${fileBase(m.doc.title)}.${ENDS[m.format]}`;
export const textOf = (m: Made): string => (m.format === "markdown" ? documentMarkdown(m.doc, m.show) : m.format === "text" ? documentText(m.doc, m.show) : pageOf(m));
const TYPE = { page: "text/html;charset=utf-8", markdown: "text/markdown;charset=utf-8", text: "text/plain;charset=utf-8" } as const;

/** Hands the person a file. False when this frame cannot. */
function save(name: string, data: BlobPart, type: string): boolean {
  let url = "";
  try {
    url = URL.createObjectURL(new Blob([data], { type }));
    const a = document.createElement("a");
    a.href = url; a.download = name; a.rel = "noopener"; a.style.display = "none";
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 60_000);
    return true;
  } catch {
    if (url) URL.revokeObjectURL(url);
    return false;
  }
}

/** The pictures as PNG files, one for a short document. */
async function pictures(m: Made): Promise<{ files: Blob[]; cut: boolean } | undefined> {
  const drawn = drawPictures(m.doc, { look: m.look, times: m.show.times, math: drawMath });
  if (!drawn) return undefined;
  const files: Blob[] = [];
  for (const sheet of drawn.sheets) {
    const blob = await pngOf(sheet);
    // A canvas holds its pixels until it is let go.
    sheet.width = sheet.height = 0;
    if (!blob) return undefined;
    files.push(blob);
  }
  return { files, cut: drawn.cut };
}
const NO_PICTURE = "Could not draw the picture here. Choose fewer messages, or save a web page instead.";
const cutWords = (cut: boolean): string => (cut ? ` It has the first ${MOST} pictures: the rest of the chat did not fit.` : "");

export async function saveFile(m: Made): Promise<Went> {
  const name = nameOf(m), failed = no("Could not save a file here. Use Copy instead.");
  if (m.format === "pdf") {
    const how = await printDocument(fileBase(m.doc.title), documentHtml(m.doc, { look: m.look, times: m.show.times, math: drawMath, open: true }), m.look);
    return how === "printed" ? { ok: true, says: "" } : no("The print window did not open here. Save a web page instead, and print it from your browser.");
  }
  if (m.format !== "picture") return save(name, textOf(m), TYPE[m.format]) ? { ok: true, says: `Saved as ${name}` } : failed;
  const made = await pictures(m).catch(() => undefined), one = made?.files[0];
  if (!made || !one) return no(NO_PICTURE);
  if (made.files.length === 1) return save(name, one, "image/png") ? { ok: true, says: `Saved as ${name}` } : failed;
  const base = fileBase(m.doc.title), files: [string, Uint8Array<ArrayBuffer>][] = [];
  for (const [i, f] of made.files.entries()) files.push([`${base} ${String(i + 1).padStart(2, "0")}.png`, new Uint8Array(await f.arrayBuffer())]);
  return save(`${base}.zip`, zipFile(files), "application/zip") ? { ok: true, says: `Saved ${files.length} pictures as ${base}.zip.${cutWords(made.cut)}` } : failed;
}

/** Both forms on the clipboard, for whichever the place they are pasted in takes. */
async function copyBoth(html: string, text: string): Promise<boolean> {
  if (typeof ClipboardItem !== "undefined" && typeof navigator.clipboard?.write === "function") {
    try {
      await navigator.clipboard.write([new ClipboardItem({ "text/html": new Blob([html], { type: "text/html" }), "text/plain": new Blob([text], { type: "text/plain" }) })]);
      return true;
    } catch { /* not allowed in this frame: the older way may be */ }
  }
  let put = false;
  const onCopy = (e: ClipboardEvent) => {
    if (!e.clipboardData) return;
    e.clipboardData.setData("text/html", html);
    e.clipboardData.setData("text/plain", text);
    e.preventDefault();
    e.stopImmediatePropagation();
    put = true;
  };
  document.addEventListener("copy", onCopy, true);
  try { return document.execCommand("copy") && put; } catch { return false; } finally { document.removeEventListener("copy", onCopy, true); }
}

export async function copyOut(m: Made): Promise<Went> {
  const failed = no("Could not copy here. Save it as a file instead.");
  if (m.format === "markdown" || m.format === "text") return (await copyText(textOf(m))) ? { ok: true, says: "Copied" } : failed;
  if (m.format !== "picture") return (await copyBoth(clipboardPage(m.doc, { times: m.show.times, math: drawMath }), documentText(m.doc, m.show))) ? { ok: true, says: "Copied with its formatting" } : failed;
  if (typeof ClipboardItem === "undefined" || typeof navigator.clipboard?.write !== "function") return no("Pictures can't be copied here. Save it as a file instead.");
  try {
    // The press has to be answered at once, so the clipboard is handed the promise of a picture.
    let parts = 1;
    const first = pictures(m).then((made) => { const f = made?.files[0]; if (!f) throw new Error(NO_PICTURE); parts = made.files.length; return f; });
    await navigator.clipboard.write([new ClipboardItem({ "image/png": first })]);
    return { ok: true, says: parts > 1 ? `Copied the first of ${parts} pictures. Save to get them all` : "Copied the picture" };
  } catch { return no("Pictures can't be copied here. Save it as a file instead."); }
}

// ---------------------------------------------------------------- Files

type Answer = { status: "ok"; output: unknown } | { status: "pending"; request?: string } | { status: "denied"; error?: { code?: string; message?: string } };
type Taken = { action: string; input: unknown };
/** One call to Files, waiting for the person's OK where their rules ask for one. By the capability, since a picture may be over what a plain call takes. */
async function files<T>(c: Pick<Controller, "mini">, action: string, input: unknown): Promise<T> {
  for (;;) {
    const r = await c.mini.cap<Answer>("actions.invoke", "invoke", { action, input, waitMs: 0 });
    if (r.status === "ok") return r.output as T;
    if (r.status === "denied" || !r.request) throw Object.assign(new Error((r.status === "denied" && r.error?.message) || ""), { code: r.status === "denied" ? r.error?.code : "timeout" });
    let state = "pending";
    while (state === "pending") state = (await c.mini.cap<{ status: string }>("actions.invoke", "wait", { request: r.request, timeoutMs: 25_000 })).status;
    if (state !== "allowed") throw Object.assign(new Error(""), { code: "request_denied" });
  }
}
const codeOf = (e: unknown): string => String((e as { code?: unknown })?.code ?? "");
const base64Of = async (b: Blob): Promise<string> => { const bytes = new Uint8Array(await b.arrayBuffer()); let s = ""; for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000)); return btoa(s); };
/** Where exported chats go in Files. */
export const CHATS_FOLDER = "Chats";

/** Keeps it in the workspace's files. Never writes over one that is there: a taken name gets a number. */
export async function keepInFiles(c: Pick<Controller, "mini" | "set">, m: Made): Promise<Went> {
  const undo: Taken[] = [];
  let said = "";
  try {
    if (m.format === "picture") {
      const made = await pictures(m).catch(() => undefined);
      if (!made?.files.length) return no(NO_PICTURE);
      for (const [i, f] of made.files.entries()) {
        const kept = await files<{ path: string; undo?: Taken }>(c, "files.made.keep.v1", { name: `${fileBase(m.doc.title)}${made.files.length > 1 ? ` ${String(i + 1).padStart(2, "0")}` : ""}.png`, mediaType: "image/png", data: await base64Of(f) });
        if (kept?.undo) undo.push(kept.undo);
        said = made.files.length > 1 ? `Saved ${made.files.length} pictures in Files, under Pictures.${cutWords(made.cut)}` : `Saved in Files as ${kept.path}`;
      }
    } else {
      const base = fileBase(m.doc.title), content = textOf(m), end = ENDS[m.format];
      let kept: { path: string; undo?: Taken } | undefined;
      for (let n = 1, folder = false; !kept && n <= 60; ) {
        try { kept = await files(c, "files.create.v1", { path: `${CHATS_FOLDER}/${base}${n > 1 ? ` ${n}` : ""}.${end}`, content }); } catch (e) {
          if (codeOf(e) === "conflict") { n++; continue; }
          if (codeOf(e) !== "not_found" || folder) throw e;
          folder = true;
          await files(c, "files.folder.create.v1", { path: CHATS_FOLDER });
        }
      }
      if (!kept) return no("There are too many files with this name in Files. Give the chat another name under More options.");
      if (kept.undo) undo.push(kept.undo);
      said = `Saved in Files as ${kept.path}`;
    }
  } catch (e) {
    if (codeOf(e) === "request_denied") return no("Nothing was saved in Files.");
    return no(/not_found|not_installed|app_disabled/.test(codeOf(e)) ? "Files is not available in this workspace. Save it on this computer instead." : `Could not save in Files.${e instanceof Error && e.message ? ` ${e.message}` : " Try again."}`);
  }
  if (undo.length) c.set({ undoNote: { id: Date.now(), text: said, undo: async () => { for (const u of undo.reverse()) await files(c, u.action, u.input); return "Moved to Trash in Files"; } } });
  return { ok: true, says: undo.length ? "" : said };
}

// ---------------------------------------------------------------- Notes, and any other app

/** Opens Notes' own sheet with it. Nothing is saved until the person presses Save there. */
export function toNotes(c: Pick<Controller, "mini">, m: Made): Went {
  const problem = openSaveToNotes(c, { id: m.doc.id, title: m.doc.title }, documentMarkdown(m.doc, m.show));
  return problem ? no(problem) : { ok: true, says: "" };
}
/** The app picker, with it as Markdown. */
export async function toApp(c: Pick<Controller, "mini">, m: Made): Promise<Went> {
  const req = sendTextRequest({ text: documentMarkdown(m.doc, m.show), title: sendTitle(m.doc.title, "Chat"), back: chatBack(m.doc.id) });
  return req && (await sendTo(c.mini, req)) ? { ok: true, says: "" } : { ok: false, says: "" };
}
