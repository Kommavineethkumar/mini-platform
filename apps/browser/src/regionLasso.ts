// Flow BRW-22, lasso a region of the page: the live half (rules in core/regionLasso.ts, the layer and card in ui/RegionLasso.tsx).
// The page area is pictured once as the person sees it when Lasso starts (pages.ts `capturePageRect`); the layer then shows that picture
// (native pages draw above the Browser's own layer, so it covers them) and the dragged part is cut from it. Pictures stay in memory
// only, until the person asks the Agent, copies the image, or cancels; they go when the tab moves on or closes. Private tabs, agent
// tabs and pages that are not websites are refused before anything is pictured. "Save text to Notes" reads the page's text inside
// the region only when pressed, and only from a tab that is still the person's own page (never a private or agent tab).
import { signal } from "@preact/signals";
import { pictureSize } from "./core/designPick";
import {
  NO_REGION_TEXT, REGION_PICTURE_SIDE, REGION_TEXT_FAILED, bigEnough, canLassoRegion, regionAsk, regionCapture, regionFraction, regionShare, regionText, regionTextScript,
  type Rect, type RegionPicture, type RegionShare,
} from "./core/regionLasso";
import { quietToast } from "./live";
import { mini } from "./mini";
import { capturePageRect, evalIn, pageContainerRect, pages, type PageInfo } from "./pages";
import { tabs } from "./state";

type PageVisit = Pick<PageInfo, "wvId" | "loadStart" | "loadCompletion">;
interface Base { tabId: string; url: string; bounds: Rect; visit: PageVisit }
export type RegionState =
  | ({ phase: "starting" } & Base)
  | ({ phase: "picking"; page: RegionPicture } & Base)
  | ({ phase: "picked"; page: RegionPicture; rect: Rect; share: string; picture: RegionPicture; reading?: boolean; asking?: boolean; copying?: boolean; notice?: string } & Base);

export const regionLasso = signal<RegionState | null>(null);

export interface RegionDeps {
  bounds(): Rect | null;
  capture(tabId: string, rect: Rect): Promise<RegionPicture | null>;
  crop(page: RegionPicture, bounds: Rect, rect: Rect, maxSide: number): Promise<RegionPicture | null>;
  ask(data: ReturnType<typeof regionAsk>): Promise<{ ok: boolean; status?: string; error?: { message?: string } }>;
  copyImage(picture: RegionPicture): Promise<boolean>;
  /** The page's text inside the region (`regionTextScript`), as the page answers. */
  readText(tabId: string, share: RegionShare): Promise<unknown>;
  /** Open Notes' "Save to Notes" sheet with these params. */
  saveToNotes(params: ReturnType<typeof regionCapture>): void;
  note(text: string): void;
  fail(text: string): void;
}

async function copyPng(p: RegionPicture): Promise<boolean> {
  try {
    const C = (globalThis as { ClipboardItem?: new (items: Record<string, Blob>) => ClipboardItem }).ClipboardItem;
    if (!C || !navigator.clipboard?.write) return false;
    const fromB64 = (Uint8Array as unknown as { fromBase64?: (s: string) => Uint8Array<ArrayBuffer> }).fromBase64;
    let bytes: Uint8Array<ArrayBuffer>;
    if (typeof fromB64 === "function") {
      bytes = fromB64(p.data);
    } else {
      const bin = atob(p.data);
      bytes = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    }
    await navigator.clipboard.write([new C({ [p.mediaType]: new Blob([bytes], { type: p.mediaType }) })]);
    return true;
  } catch { return false; }
}

/** Cut `rect` (Browser viewport px) out of the picture of the page area `bounds`, scaled so its longest side is at most `maxSide`. */
async function cropPng(page: RegionPicture, bounds: Rect, rect: Rect, maxSide: number): Promise<RegionPicture | null> {
  if (typeof document === "undefined") return null;
  const img = new Image();
  img.src = `data:${page.mediaType};base64,${page.data}`;
  await img.decode().catch(() => undefined);
  if (!img.naturalWidth || !img.naturalHeight || bounds.w <= 0 || bounds.h <= 0) return null;
  const sx = img.naturalWidth / bounds.w, sy = img.naturalHeight / bounds.h;
  const src = { x: (rect.x - bounds.x) * sx, y: (rect.y - bounds.y) * sy, w: rect.w * sx, h: rect.h * sy };
  const size = pictureSize(src.w, src.h, maxSide);
  const cv = document.createElement("canvas");
  cv.width = size.w; cv.height = size.h;
  cv.getContext("2d")?.drawImage(img, src.x, src.y, src.w, src.h, 0, 0, size.w, size.h);
  const data = cv.toDataURL("image/png").replace(/^data:image\/png;base64,/, "");
  return data ? { mediaType: "image/png", data } : null;
}

const live: RegionDeps = {
  bounds: () => { const r = pageContainerRect(); return r && r.width > 0 && r.height > 0 ? { x: r.left, y: r.top, w: r.width, h: r.height } : null; },
  capture: (tabId, rect) => capturePageRect(tabId, rect),
  crop: cropPng,
  ask: (data) => mini.intents.send({ intent: "ask.agent", data }),
  copyImage: copyPng,
  readText: (tabId, share) => evalIn(tabId, regionTextScript(share)),
  saveToNotes: (params) => { mini.ui.openView({ app: "dev.mini.notes", view: "capture", slot: "pane", params }); },
  note: (text) => { quietToast(text); },
  fail: (text) => { mini.ui.toastError(text); },
};

const tabOf = (id: string) => tabs.peek().tabs.find((t) => t.id === id);
const visitOf = (tabId: string): PageVisit => {
  const page = pages.peek()[tabId];
  return { wvId: page?.wvId, loadStart: page?.loadStart, loadCompletion: page?.loadCompletion };
};
/** A reload can replace what was pictured without changing the address or view. */
const still = (s: Base) => {
  const t = tabOf(s.tabId);
  if (!t || t.url !== s.url || !canLassoRegion(t)) return;
  const current = visitOf(s.tabId);
  if (current.wvId === s.visit.wvId && current.loadStart === s.visit.loadStart &&
      current.loadCompletion === s.visit.loadCompletion) return t;
};

/** Start Lasso on `tabId`'s page: picture the page area as it is now, then let the person drag. False when it cannot start. */
export async function startRegionLasso(tabId: string, d: RegionDeps = live): Promise<boolean> {
  const t = tabOf(tabId);
  if (!t || !canLassoRegion(t)) { d.note("Lasso works on web pages in your own tabs, not in private or agent tabs."); return false; }
  const bounds = d.bounds();
  if (!bounds) return false;
  const s = { tabId, url: t.url, bounds, visit: visitOf(tabId) };
  const start: RegionState = { phase: "starting", ...s };
  regionLasso.value = start;
  const page = await d.capture(tabId, bounds).catch(() => null);
  if (regionLasso.peek() !== start) return false;
  if (!page || !still(s)) {
    regionLasso.value = null;
    if (!page) d.fail("Couldn't take a picture of this page. Try again once it has loaded.");
    return false;
  }
  regionLasso.value = { phase: "picking", ...s, page };
  return true;
}

export function cancelRegionLasso(): void { regionLasso.value = null; }

/** The drag ended over `rect`: cut that part out. A region too small ends Lasso quietly. */
export async function finishRegion(rect: Rect, d: RegionDeps = live): Promise<void> {
  const cur = regionLasso.peek();
  if (cur?.phase !== "picking") return;
  if (!bigEnough(rect) || !still(cur)) { regionLasso.value = null; return; }
  const picture = await d.crop(cur.page, cur.bounds, rect, REGION_PICTURE_SIDE).catch(() => null);
  if (regionLasso.peek() !== cur) return;
  if (!still(cur)) { regionLasso.value = null; return; }
  if (!picture) { regionLasso.value = null; d.fail("Couldn't cut out that part of the page."); return; }
  regionLasso.value = { ...cur, phase: "picked", rect, picture, share: regionShare(rect, cur.bounds) };
}

/** Ask the Agent about the picture: it arrives there as a draft for the person to finish and send. */
export async function askAboutRegion(d: RegionDeps = live): Promise<void> {
  const cur = regionLasso.peek();
  if (cur?.phase !== "picked" || cur.asking || cur.reading || cur.copying) return;
  const t = still(cur);
  if (!t) { regionLasso.value = null; d.note("The page changed, so the picture was dropped."); return; }
  const asking = { ...cur, asking: true };
  regionLasso.value = asking;
  const finish = (keep: boolean) => {
    if (regionLasso.peek() !== asking) return false;
    const same = !!still(cur);
    regionLasso.value = keep && same ? cur : null;
    return same;
  };
  try {
    const r = await d.ask(regionAsk({ url: t.url, title: t.title }, cur.picture, cur.share));
    // Approval can finish in Requests. Do not leave a competing retry for a still-pending intent.
    if (r.ok || r.status === "pending") { finish(false); return; }
    if (!finish(true) || r.status === "cancelled") return;
    const reason = r.error?.message ?? "Couldn't hand the picture to the Agent.";
    d.fail(`${reason} Your selection was kept.`);
  } catch {
    if (finish(true)) d.fail("Mini couldn’t confirm the Agent handoff. Your selection was kept. Check Agent before trying again.");
  }
}

let copyingRegion = false;

/** Keep the exact cut available for retry until the clipboard confirms it. */
export async function copyRegion(d: RegionDeps = live): Promise<void> {
  const cur = regionLasso.peek();
  if (cur?.phase !== "picked" || cur.asking || cur.reading || copyingRegion) return;
  if (!still(cur)) { regionLasso.value = null; return; }
  const copying = { ...cur, copying: true };
  copyingRegion = true;
  regionLasso.value = copying;
  try {
    const copied = await d.copyImage(cur.picture).catch(() => false);
    if (regionLasso.peek() !== copying) return;
    if (!still(cur)) { regionLasso.value = null; return; }
    if (copied) {
      regionLasso.value = null;
      d.note("Image copied");
    } else {
      regionLasso.value = cur;
      d.fail("Couldn't copy the image: Mini could not reach the clipboard. Your selection was kept; try Copy image again.");
    }
  } finally { copyingRegion = false; }
}

/**
 * "Save text to Notes": read the text shown inside the region from the page and open Notes' capture sheet with it, a clip that
 * cites the page. Nothing is saved until the person presses Save there. A region with no text, or a handoff that throws,
 * keeps the current card open and says so.
 */
export async function saveRegionText(d: RegionDeps = live): Promise<void> {
  const cur = regionLasso.peek();
  if (cur?.phase !== "picked" || cur.asking || cur.reading || cur.copying) return;
  const t = still(cur);
  if (!t) { regionLasso.value = null; d.note("The page changed, so the region was dropped."); return; }
  const reading = { ...cur, reading: true, notice: undefined };
  regionLasso.value = reading;
  let raw: unknown, failed = false;
  try { raw = await d.readText(cur.tabId, regionFraction(cur.rect, cur.bounds)); } catch { failed = true; }
  if (regionLasso.peek() !== reading) return;
  // Read again after the wait: the tab may have moved on, or been made the agent's, meanwhile.
  const now = still(cur);
  if (!now) { regionLasso.value = null; d.note("The page changed, so the region was dropped."); return; }
  const text = regionText(raw);
  if (!text) { regionLasso.value = { ...cur, reading: false, notice: failed ? REGION_TEXT_FAILED : NO_REGION_TEXT }; return; }
  try {
    d.saveToNotes(regionCapture(now, text));
  } catch {
    if (regionLasso.peek() === reading) {
      regionLasso.value = still(cur)
        ? { ...cur, reading: false, notice: "Couldn’t request Notes. Your selection was kept. Check Notes before trying again." }
        : null;
    }
    return;
  }
  if (regionLasso.peek() === reading) regionLasso.value = null;
}

/** The tab moved to another address, went away or became the agent's: drop the pictures. */
export function dropStaleRegion(): void {
  const cur = regionLasso.peek();
  if (cur && !still(cur)) regionLasso.value = null;
}
