// Flow: right-click an image on a page, then Copy image, Save image or Add to chat (rules in core/pageImage.ts). The picture is read
// by one script in the page (`evalIn`); a cross-origin picture taints that canvas, so it is taken from the screen instead, only when
// the whole picture shows and the tab is not zoomed. Each press works on the page the person right-clicked: if the tab moved on while
// the picture was read, nothing is copied, saved or sent. Nothing is stored; every action is the person's press.
import {
  ASK_IMAGE_B64, ASK_IMAGE_SIDE, COPY_IMAGE_SIDE, IMAGE_CLIPBOARD_FAILED, IMAGE_COPIED, IMAGE_COPIED_SHOWN, IMAGE_SAVED, IMAGE_SAVED_SHOWN, IMAGE_SAVE_FAILED,
  MAX_COPY_B64, base64Bytes, canAddImageToChat, dataImageSource, imageFailure, imageFileName, pageImageAsk, pageImageResult, pageImageScript,
  type ImageAction, type PageImage, type PageImageRead,
} from "./core/pageImage";
import { sourceUrl } from "@mini/sdk";
import { PICTURE_SENT, pictureRequest, smallPicture } from "@mini/sdk/picture";
import { sendTo } from "@mini/sdk/sendTo";
import type { Rect } from "./core/regionLasso";
import { pageActionChanged } from "./integrations";
import { quietToast } from "./live";
import { mini } from "./mini";
import { capturePageRect, evalIn, pageContainerRect, pages } from "./pages";
import { copyPng } from "./regionLasso";
import { saveBlob } from "./saveText";
import { tabs } from "./state";

export interface ImageHit { srcUrl: string }
export interface ImagePoint { x: number; y: number }
interface PageVisit { wvId?: string; loadStart?: unknown; loadCompletion?: unknown }
interface Moment { tabId: string; url: string; zoom: number; visit: PageVisit }

export interface PageImageDeps {
  /** The tab's current address, zoom and page visit; null when the tab is gone. */
  moment(tabId: string): Moment | null;
  /** The tab, for rules that need to know whose it is. */
  tab(tabId: string): { url: string; title: string; private?: boolean; agent?: boolean } | undefined;
  read(tabId: string, script: string): Promise<unknown>;
  bounds(): Rect | null;
  capture(tabId: string, rect: Rect, maxSide?: number): Promise<{ mediaType: "image/png"; data: string } | null>;
  copy(picture: PageImage): Promise<boolean>;
  save(name: string, bytes: Uint8Array<ArrayBuffer>, mime: string): boolean;
  ask(data: ReturnType<typeof pageImageAsk>): Promise<{ ok: boolean; status?: string; error?: { message?: string } }>;
  /** "Send to…": the small copy, to the app the person picks (`@mini/sdk/picture`). */
  send(picture: PageImage, about: { url: string; title: string }): Promise<boolean | null>;
  note(text: string): void;
  fail(text: string): void;
}

const live: PageImageDeps = {
  moment: (tabId) => {
    const t = tabs.peek().tabs.find((x) => x.id === tabId);
    if (!t) return null;
    const page = pages.peek()[tabId];
    return { tabId, url: t.url, zoom: t.zoom ?? 1, visit: { wvId: page?.wvId, loadStart: page?.loadStart, loadCompletion: page?.loadCompletion } };
  },
  tab: (tabId) => tabs.peek().tabs.find((t) => t.id === tabId),
  read: (tabId, script) => evalIn(tabId, script),
  bounds: () => { const r = pageContainerRect(); return r && r.width > 0 && r.height > 0 ? { x: r.left, y: r.top, w: r.width, h: r.height } : null; },
  capture: (tabId, rect, maxSide) => capturePageRect(tabId, rect, maxSide),
  copy: copyPng,
  save: (name, bytes, mime) => saveBlob(name, bytes, mime),
  ask: (data) => mini.intents.send({ intent: "ask.agent", data, beside: true }),
  send: async (picture, about) => {
    const copy = await smallPicture(new Blob([base64Bytes(picture.data)], { type: picture.mediaType }), PICTURE_SENT);
    const req = copy && pictureRequest(copy, { ...about, back: { view: "main", params: { url: sourceUrl(about.url) ?? about.url } } });
    return req ? sendTo(mini, req) : null;
  },
  note: (text) => { quietToast(text); },
  fail: (text) => { mini.ui.toastError(text); },
};

/** The moment of a press on this tab, for `readPageImage`. */
export const pageMoment = (tabId: string): Moment | null => live.moment(tabId);

/** The same page, address and visit as when the person pressed: a reload can replace the picture without changing the address. */
function same(d: PageImageDeps, was: Moment): boolean {
  const now = d.moment(was.tabId);
  return !!now && now.url === was.url && now.visit.wvId === was.visit.wvId &&
    now.visit.loadStart === was.visit.loadStart && now.visit.loadCompletion === was.visit.loadCompletion;
}

interface Read { read: PageImageRead; asShown: boolean }

/**
 * The bytes of the picture at `point`: its own bytes for a data address, else read in the page, else (cross-origin) taken from the
 * screen when the whole picture shows at 100%. `cap` is the base64 length above which a JPEG is tried (0 = never); `maxB64` the most
 * that may come back.
 */
export async function readPageImage(
  was: Moment, hit: ImageHit, point: ImagePoint, o: { maxSide: number; cap: number; maxB64: number }, d: PageImageDeps = live,
): Promise<Read> {
  // A data address keeps its own bytes only when nothing has to be scaled: a small file can still be thousands of pixels wide, and the
  // Agent takes at most `maxSide` (cap > 0 means the picture is for the Agent), so that one is drawn and scaled by the page.
  const kept = o.cap > 0 ? null : dataImageSource(hit.srcUrl, o.maxB64);
  if (kept?.ok) return { read: kept, asShown: false };
  const script = pageImageScript({ x: point.x, y: point.y, src: hit.srcUrl, maxSide: o.maxSide, cap: o.cap });
  const raw = await d.read(was.tabId, script).catch(() => undefined);
  const read = pageImageResult(raw, o.maxB64);
  if (read.ok || read.reason !== "tainted" || !read.rect || !read.visible || was.zoom !== 1 || !same(d, was)) return { read, asShown: false };
  const c = d.bounds();
  if (!c) return { read, asShown: false };
  const r = read.rect;
  const shot = await d.capture(was.tabId, { x: c.x + r.x, y: c.y + r.y, w: r.w, h: r.h }, o.maxSide).catch(() => null);
  if (!shot) return { read, asShown: false };
  const taken = pageImageResult({ ok: true, data: `data:${shot.mediaType};base64,${shot.data}` }, o.maxB64);
  return taken.ok ? { read: taken, asShown: true } : { read: taken, asShown: false };
}

/** The moment of the press, or null (with the line shown) when the tab is already gone. */
function begin(tabId: string, d: PageImageDeps): Moment | null {
  const was = d.moment(tabId);
  if (!was) d.note(pageActionChanged);
  return was;
}

interface Got { was: Moment; picture: PageImage; asShown: boolean }

/** The picture for one press, or null once the person has been told why not. */
async function readFor(action: ImageAction, tabId: string, hit: ImageHit, point: ImagePoint, d: PageImageDeps): Promise<Got | null> {
  const was = begin(tabId, d);
  if (!was) return null;
  const ask = action === "chat" || action === "send";
  const got = await readPageImage(was, hit, point, ask
    ? { maxSide: ASK_IMAGE_SIDE, cap: ASK_IMAGE_B64, maxB64: ASK_IMAGE_B64 }
    : { maxSide: COPY_IMAGE_SIDE, cap: 0, maxB64: MAX_COPY_B64 }, d);
  if (!same(d, was)) { d.note(pageActionChanged); return null; }
  if (!got.read.ok) { d.fail(imageFailure(got.read.reason, action)); return null; }
  return { was, picture: got.read.picture, asShown: got.asShown };
}

/** Copy the picture to the clipboard. */
export async function copyPageImage(tabId: string, hit: ImageHit, point: ImagePoint, d: PageImageDeps = live): Promise<void> {
  const r = await readFor("copy", tabId, hit, point, d);
  if (!r) return;
  const copied = await d.copy(r.picture).catch(() => false);
  if (!same(d, r.was)) { d.note(pageActionChanged); return; }
  if (copied) d.note(r.asShown ? IMAGE_COPIED_SHOWN : IMAGE_COPIED);
  else d.fail(IMAGE_CLIPBOARD_FAILED);
}

/** Save the picture to Downloads, through this frame's own download (never the Browser's download list). */
export async function savePageImage(tabId: string, hit: ImageHit, point: ImagePoint, d: PageImageDeps = live): Promise<void> {
  const r = await readFor("save", tabId, hit, point, d);
  if (!r) return;
  const { picture } = r;
  let saved = false;
  try { saved = d.save(imageFileName(hit.srcUrl, picture.mediaType), base64Bytes(picture.data), picture.mediaType); } catch { saved = false; }
  if (saved) d.note(r.asShown ? IMAGE_SAVED_SHOWN : IMAGE_SAVED);
  else d.fail(IMAGE_SAVE_FAILED);
}

/** "Send image to…": a small copy and the page it is on, to an app the person picks. The same tabs as Add to chat: never a private one. */
export async function sendPageImage(tabId: string, hit: ImageHit, point: ImagePoint, d: PageImageDeps = live): Promise<void> {
  if (!canAddImageToChat(d.tab(tabId))) { d.note("Send image to… works on web pages in your own tabs, not in private or agent tabs."); return; }
  const r = await readFor("send", tabId, hit, point, d), t = r && d.tab(tabId);
  if (!r || !t) return;
  const sent = await d.send(r.picture, { url: r.was.url, title: t.title });
  if (sent === null) d.fail("The image could not be opened to send it.");
}

/** Hand the picture to the Agent as a draft the person finishes and sends. Only from the person's own web pages. */
export async function addPageImageToChat(tabId: string, hit: ImageHit, point: ImagePoint, d: PageImageDeps = live): Promise<void> {
  if (!canAddImageToChat(d.tab(tabId))) { d.note("Add to chat works on web pages in your own tabs, not in private or agent tabs."); return; }
  const r = await readFor("chat", tabId, hit, point, d);
  const t = r && d.tab(tabId);
  if (!r || !t) return;
  try {
    const res = await d.ask(pageImageAsk({ url: r.was.url, title: t.title }, r.picture, r.asShown));
    // Approval can finish in Requests: a pending hand-off is not retried here.
    if (res.ok || res.status === "pending" || res.status === "cancelled") return;
    d.fail(res.error?.message ?? "Couldn't hand the image to the Agent.");
  } catch {
    d.fail("Mini could not confirm the Agent handoff. Check Agent before trying again.");
  }
}
