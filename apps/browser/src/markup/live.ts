// Mark up a page (the Browser's own setting `labsMarkup`, on by default): the live half. The rules are in model.ts, words.ts and
// out.ts, the drawing in draw.ts, the editor in MarkupLayer.tsx.
//
// The page is pictured when the person asks: what shows first, the whole page when they switch to it. Pictures and remarks stay in
// memory, one set per tab, and go when that tab moves on, closes or becomes the agent's; they wait while another tab is in front.
// Private tabs, agent tabs and pages that are not websites are refused before anything is pictured (`canLassoRegion`). Nothing leaves
// until a button is pressed, and then only what out.ts lets through.
import { signal } from "@preact/signals";
import { canLassoRegion, regionCapture } from "../core/regionLasso";
import { quietToast } from "../live";
import { mini } from "../mini";
import { evalIn, onPageClosed, pageContainerRect, pages } from "../pages";
import { copyPng, still, visitOf, type PageVisit } from "../regionLasso";
import { activeTab, tabs } from "../state";
import { wv } from "../webview";
import { flatten, fitted, pngOf, type Inks } from "./draw";
import { keepInFiles, keepProblem, type KeepInput } from "./files";
import { covers, edit, EMPTY_DOC, keptArea, redo, startHistory, undo, type Doc, type History, type Rect } from "./model";
import { AGENT_PICTURES_B64, agentAsk, agentScale, KEEP_B64, noteCapture, outgoing, pictureName, pieces, readKept, taskData, type KeptPicture, type Outgoing, type Picture } from "./out";
import { BACK_SCRIPT, readStep, stepScript, stops, MAX_STITCH } from "./stitch";
import { findDetails, readWords, steadyWords, wordsScript, type Detail, type Filled, type Word } from "./words";


export type Scope = "view" | "page";
export interface Shot {
  /** What it shows, in page pixels. */
  area: Rect;
  src: string;
  img: HTMLImageElement;
  words: Word[];
  fields: Filled[];
  details: Detail[];
  /** The page is longer than the picture. */
  short?: true;
}
export type Sending = "agent" | "notes" | "task" | "copy" | "files";
export interface Markup {
  tabId: string; url: string; visit: PageVisit; title: string;
  scope: Scope;
  /** A picture is being taken: the editor is out of the way, because the page has to be on screen for it. */
  taking: boolean;
  /** The whole page is being pictured behind the editor, which stays as it is meanwhile. */
  whole?: boolean;
  /** The whole page is longer than what shows, so there is a choice. */
  longer: boolean;
  shots: Partial<Record<Scope, Shot>>;
  history: History;
  /** What was last handed over, so leaving does not ask about it. */
  sent?: Doc;
  busy?: Sending;
  /** What went wrong, in the editor itself. `without`: it can go on without the picture. */
  problem?: { text: string; without?: "notes" | "task" };
  /** What was last done ("Picture saved in Files"). */
  done?: string;
}
/** One per tab, for as long as the tab stays on the page. */
export const markups = signal<Record<string, Markup>>({});
export const markupOf = (tabId: string): Markup | undefined => markups.peek()[tabId];

const put = (m: Markup) => { markups.value = { ...markups.peek(), [m.tabId]: m }; };
const drop = (tabId: string) => { const { [tabId]: gone, ...rest } = markups.peek(); if (gone) markups.value = rest; kept.delete(tabId); };
const change = (tabId: string, by: Partial<Markup>) => { const m = markupOf(tabId); if (m) put({ ...m, ...by }); };

export interface MarkupDeps {
  /** The page area on screen is there and the page is drawn in it (the editor has let go of it). */
  onScreen(tabId: string): Promise<boolean>;
  capture(tabId: string, area: "viewport" | "fullPage"): Promise<string | null>;
  load(src: string): Promise<HTMLImageElement | null>;
  run(tabId: string, script: string): Promise<unknown>;
  /** Put pictures of the page one under the other: each at `y` page pixels, `w` by `h` in all. */
  join(parts: { img: HTMLImageElement; y: number }[], w: number, h: number): Promise<string | null>;
  pause(ms: number): Promise<void>;
  picture(shot: Shot, doc: Doc, area: Rect, part: Rect, scale: number, most: number): Promise<{ picture: Picture; shrunk: boolean } | null>;
  png(shot: Shot, doc: Doc, area: Rect, scale: number): Promise<Picture | null>;
  ask(data: ReturnType<typeof agentAsk>): Promise<{ ok: boolean; status?: string; error?: { message?: string } }>;
  task(data: ReturnType<typeof taskData>): Promise<{ ok: boolean; status?: string; error?: { message?: string } }>;
  /** Rejects with what `keepProblem` can say in words. */
  keep(input: KeepInput): Promise<unknown>;
  notes(params: Record<string, unknown>): void;
  copy(p: Picture): Promise<boolean>;
  note(text: string): void;
  fail(text: string): void;
  now(): Date;
}

const pause = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
export async function load(src: string): Promise<HTMLImageElement | null> {
  const img = new Image();
  img.src = src;
  await img.decode().catch(() => undefined);
  return img.naturalWidth && img.naturalHeight ? img : null;
}
/** The colours of the marks, from the editor's stylesheet (`.mkp-inks`), as plain colours a canvas takes. */
export function inks(): Inks {
  const el = document.createElement("span");
  el.className = "mini mkp-inks"; el.hidden = true;
  document.body.append(el);
  const st = getComputedStyle(el);
  const out = { mark: st.color, halo: st.backgroundColor, cover: st.borderTopColor, font: st.fontFamily || "sans-serif" };
  el.remove();
  return out;
}
/** The canvas falls back to a plain face when the kit's is not loaded yet. */
const live: MarkupDeps = {
  async onScreen(tabId) {
    // The editor's hold on the page is let go with its layer; the engine needs a moment to draw the page again.
    await pause(260);
    const r = pageContainerRect();
    return activeTab.peek()?.id === tabId && !!r && r.width > 0 && r.height > 0;
  },
  async capture(tabId, area) {
    const id = pages.peek()[tabId]?.wvId;
    if (!id) return null;
    const r = await wv.capture(id, area === "fullPage" ? { area, format: "png" } : { format: "png" });
    return r.dataUrl ?? (r.data ? `data:${r.mime || "image/png"};base64,${r.data}` : r.png ? `data:image/png;base64,${r.png}` : null);
  },
  load, pause,
  run: (tabId, script) => evalIn(tabId, script),
  async join(parts, w, h) {
    const first = parts[0]?.img;
    if (!first) return null;
    const dense = first.naturalWidth / w, cv = document.createElement("canvas");
    cv.width = first.naturalWidth; cv.height = Math.round(h * dense);
    const c = cv.getContext("2d");
    if (!c) return null;
    for (const p of parts) c.drawImage(p.img, 0, Math.round(p.y * dense));
    const blob = await new Promise<Blob | null>((r) => cv.toBlob(r, "image/jpeg", .95));
    if (!blob) return null;
    return await new Promise((ok) => { const r = new FileReader(); r.onload = () => ok(String(r.result)); r.onerror = () => ok(null); r.readAsDataURL(blob); });
  },
  picture: (shot, doc, area, part, scale, most) => { const c = inks(); return fitted((shrink) => flatten(shot.img, shot.area, area, part, doc, scale * shrink, c), most); },
  png: (shot, doc, area, scale) => pngOf(flatten(shot.img, shot.area, area, area, doc, scale, inks())),
  ask: (data) => mini.intents.send({ intent: "ask.agent", data, beside: true }),
  task: (data) => mini.intents.send({ intent: "create.task", data }),
  keep: keepInFiles,
  notes: (params) => { mini.ui.openView({ app: "dev.mini.notes", view: "capture", slot: "pane", params }); },
  copy: (p) => copyPng({ mediaType: "image/png", data: p.data }),
  note: (text) => { quietToast(text); },
  fail: (text) => { mini.ui.toastError(text); },
  now: () => new Date(),
};
const quiet = <T,>(p: Promise<T>): Promise<T | null> => p.catch(() => null);

// ---------------------------------------------------------------- taking the picture

type Taken = { shot: Shot; longer: boolean };

async function takeView(tabId: string, d: MarkupDeps): Promise<Taken | null> {
  // Read before and after: a word whose place moved meanwhile is left out (`steadyWords`), and a page scrolled meanwhile is pictured again.
  for (let turn = 0; ; turn++) {
    const before = readWords(await quiet(d.run(tabId, wordsScript(false))));
    const src = await quiet(d.capture(tabId, "viewport"));
    const after = readWords(await quiet(d.run(tabId, wordsScript(false))));
    if (!src) return null;
    if (turn < 2 && before && after && (before.sx !== after.sx || before.sy !== after.sy)) continue;
    const img = await d.load(src);
    if (!img) return null;
    const at = after ?? { sx: 0, sy: 0, vw: 1000, dw: 0, dh: 0 };
    const area = { x: at.sx, y: at.sy, w: at.vw, h: at.vw * (img.naturalHeight / img.naturalWidth) };
    const words = steadyWords(before, after), fields = after?.fields ?? [];
    return { shot: { area, src, img, words, fields, details: findDetails(words, fields) }, longer: !!after && after.dh > after.vh * 1.04 };
  }
}

/** The whole page, scrolled through a screen at a time (stitch.ts), for an engine that pictures only what shows. */
async function stitched(tabId: string, d: MarkupDeps, on: () => boolean): Promise<{ src: string; w: number; h: number } | null> {
  const parts: { img: HTMLImageElement; y: number }[] = [];
  try {
    const first = readStep(await quiet(d.run(tabId, stepScript(0, true))));
    if (!first) return null;
    for (const y of stops(first.dh, first.vh)) {
      const at = y ? readStep(await quiet(d.run(tabId, stepScript(y, false)))) : first;
      await d.pause(140);
      const src = at && on() ? await quiet(d.capture(tabId, "viewport")) : null, img = src ? await d.load(src) : null;
      if (!at || !img) return null;
      parts.push({ img, y: at.y });
    }
    const h = Math.min(first.dh, MAX_STITCH), src = await d.join(parts, first.vw, h);
    return src ? { src, w: first.vw, h } : null;
  } finally { await quiet(d.run(tabId, BACK_SCRIPT)); }
}

/** `scrolled`: put the picture together from what shows, a screen at a time; else ask the engine for the whole page, which needs nothing on screen. */
async function takePage(tabId: string, d: MarkupDeps, scrolled: boolean, on: () => boolean): Promise<Taken | null> {
  const before = readWords(await quiet(d.run(tabId, wordsScript(true))));
  let src: string | null, width = before?.dw ?? 1000;
  if (scrolled) {
    const s = await stitched(tabId, d, on);
    src = s?.src ?? null;
    if (s) width = s.w;
  } else src = await quiet(d.capture(tabId, "fullPage"));
  const img = src ? await d.load(src) : null;
  // What came back is only what shows, on an engine that does not know the area.
  if (img && before && !scrolled && img.naturalHeight / img.naturalWidth < (before.vh / before.vw) * 1.04 && before.dh > before.vh * 1.2) return null;
  if (!src || !img) return null;
  const after = readWords(await quiet(d.run(tabId, wordsScript(true))));
  const area = { x: 0, y: 0, w: width, h: width * (img.naturalHeight / img.naturalWidth) };
  const words = steadyWords(before, after), fields = after?.fields ?? [];
  return { shot: { area, src, img, words, fields, details: findDetails(words, fields), ...(after && after.dh > area.h * 1.03 ? { short: true as const } : {}) }, longer: true };
}

export const REFUSED = "Pictures work on web pages in your own tabs, not in private or agent tabs.";
export const NO_PICTURE = "Couldn't take a picture of this page. Try again once it has loaded.";
export const NO_WHOLE = "Couldn't picture the whole page here. The picture of what shows is still open.";

/**
 * "Take a picture of this page": picture what shows and open the editor on it. `cut` (page area pixels on screen, with the size of that
 * area): start with only that part, for "Mark it up" on a part selected with "Select part of the page".
 */
export async function startMarkup(tabId: string, part?: { rect: Rect; bounds: Rect }, d: MarkupDeps = live): Promise<boolean> {
  const t = tabs.peek().tabs.find((x) => x.id === tabId);
  if (!t || !canLassoRegion(t)) { d.note(REFUSED); return false; }
  const open = markupOf(tabId);
  if (open) { if (!open.taking) return true; return false; }
  const m: Markup = { tabId, url: t.url, visit: visitOf(tabId), title: t.title, scope: "view", taking: true, longer: false, shots: {}, history: startHistory() };
  put(m);
  const got = (await d.onScreen(tabId)) ? await takeView(tabId, d) : null;
  if (markupOf(tabId) !== m) return false;
  if (!got || !still(m)) { drop(tabId); if (!got) d.fail(NO_PICTURE); return false; }
  const a = got.shot.area;
  const cut = part && part.bounds.w > 0 && part.bounds.h > 0
    ? { x: a.x + ((part.rect.x - part.bounds.x) / part.bounds.w) * a.w, y: a.y + ((part.rect.y - part.bounds.y) / part.bounds.h) * a.h, w: (part.rect.w / part.bounds.w) * a.w, h: (part.rect.h / part.bounds.h) * a.h }
    : null;
  // The cut is a step of its own, so Undo gives the rest of the picture back.
  put({ ...m, taking: false, longer: got.longer, shots: { view: got.shot }, history: cut ? edit(startHistory(), { ...EMPTY_DOC, cut }) : m.history });
  return true;
}

/** Switch between what shows and the whole page. The whole page is pictured the first time it is asked for. */
export async function setScope(tabId: string, scope: Scope, d: MarkupDeps = live): Promise<void> {
  const m = markupOf(tabId);
  if (!m || m.taking || m.whole || m.busy || m.scope === scope) return;
  if (m.shots[scope]) { change(tabId, { scope, problem: undefined, done: undefined }); return; }
  let now: Markup = { ...m, whole: true, problem: undefined, done: undefined };
  put(now);
  const on = () => markupOf(tabId) === now && !!still(now);
  let got = await takePage(tabId, d, false, on);
  if (!got && on() && activeTab.peek()?.id === tabId) {
    // The engine pictures only what shows: the editor steps aside while the page is scrolled through.
    now = { ...m, taking: true, problem: undefined, done: undefined };
    put(now);
    if ((await d.onScreen(tabId)) && on()) got = await takePage(tabId, d, true, () => on() && activeTab.peek()?.id === tabId);
  }
  if (markupOf(tabId) !== now) return;
  if (!still(now)) { drop(tabId); return; }
  if (!got) { put({ ...m, problem: { text: NO_WHOLE } }); return; }
  // A cut made on what shows would hide most of the whole page: the whole page starts whole, and Undo brings the cut back.
  put({ ...m, scope, shots: { ...m.shots, [scope]: got.shot }, history: m.history.now.cut ? edit(m.history, { ...m.history.now, cut: null }) : m.history });
}

/** Stop waiting for a picture. */
export const cancelTaking = (tabId: string): void => {
  const m = markupOf(tabId);
  if (m?.taking) { if (m.shots.view) change(tabId, { taking: false }); else drop(tabId); }
};
export const closeMarkup = (tabId: string): void => { if (!markupOf(tabId)?.busy) drop(tabId); };

/** Pages that moved on, closed or became the agent's: their pictures and remarks go. */
export function dropStaleMarkup(d: Pick<MarkupDeps, "note"> = live): void {
  for (const m of Object.values(markups.peek())) {
    if (still(m)) continue;
    drop(m.tabId);
    if (hasUnsent(m) && tabs.peek().tabs.some((t) => t.id === m.tabId)) d.note("The page changed, so its picture and your remarks were dropped.");
  }
}
onPageClosed((tabId) => drop(tabId));

// ---------------------------------------------------------------- editing

export function editDoc(tabId: string, doc: Doc, tag?: string): void {
  const m = markupOf(tabId);
  if (m && !m.busy && !m.whole && doc !== m.history.now) change(tabId, { history: edit(m.history, doc, tag), problem: undefined, done: undefined });
}
export const undoMark = (tabId: string): void => { const m = markupOf(tabId); if (m && !m.busy && !m.whole) change(tabId, { history: undo(m.history), done: undefined }); };
export const redoMark = (tabId: string): void => { const m = markupOf(tabId); if (m && !m.busy && !m.whole) change(tabId, { history: redo(m.history), done: undefined }); };

/** Is there something here that leaving would lose? */
export const hasUnsent = (m: Markup): boolean => m.sent !== m.history.now && m.history.now.marks.some((x) => x.kind !== "cover");

// ---------------------------------------------------------------- sending

/** The picture last kept in Files for a tab, so "Save to Notes" after "Save picture to Files" does not keep the same one twice. */
const kept = new Map<string, { doc: Doc; scope: Scope; picture: KeptPicture }>();

interface Going { m: Markup; shot: Shot; doc: Doc; out: Outgoing; area: Rect; dense: number }
/** Take what is on screen now and hold the editor still while it goes. Null when there is nothing to send, or the page moved on. */
function begin(tabId: string, busy: Sending, d: MarkupDeps): Going | null {
  const m = markupOf(tabId), shot = m?.shots[m.scope];
  if (!m || !shot || m.busy || m.taking || m.whole) return null;
  if (!still(m)) { drop(tabId); d.note("The page changed, so its picture was dropped."); return null; }
  const doc = m.history.now, area = keptArea(shot.area, doc.cut);
  const going = { ...m, busy, problem: undefined, done: undefined };
  put(going);
  return { m: going, shot, doc, area, dense: shot.img.naturalWidth / shot.area.w, out: outgoing(doc, { url: m.url, title: m.title, picture: shot.area, words: shot.words, fields: shot.fields }) };
}
/** The person can have closed the tab, or the page moved on, while something was on its way. */
const mine = (g: Going) => { const now = markupOf(g.m.tabId); return !!now && now.busy === g.m.busy && now.history === g.m.history; };
const finish = (g: Going, by: Partial<Markup> = {}) => { if (mine(g)) change(g.m.tabId, { busy: undefined, ...by }); };
const handed = (r: { ok: boolean; status?: string }) => r.ok || r.status === "pending";

/** "Ask the Agent": the picture, the remarks and the words shown, as a draft there. */
export async function sendToAgent(tabId: string, d: MarkupDeps = live): Promise<void> {
  const g = begin(tabId, "agent", d);
  if (!g) return;
  const parts = pieces(g.area, g.shot.words, g.doc), most = Math.floor((AGENT_PICTURES_B64 - g.out.words.length * 2) / parts.length);
  const pictures: Picture[] = [];
  for (const part of parts) {
    const p = await quiet(d.picture(g.shot, g.doc, g.area, part, agentScale(part, parts.length, g.dense), most));
    if (!p) { finish(g, { problem: { text: "Couldn't make the picture for the Agent. Cut to a smaller part and try again." } }); return; }
    pictures.push(p.picture);
  }
  if (!mine(g)) return;
  try {
    const r = await d.ask(agentAsk(g.out, pictures, parts, g.doc));
    if (handed(r)) { if (mine(g)) drop(tabId); return; }
    finish(g, r.status === "cancelled" ? {} : { problem: { text: `${r.error?.message ?? "Couldn't hand the picture to the Agent."} Your picture and remarks are still here.` } });
  } catch {
    finish(g, { problem: { text: "Mini couldn't confirm that the Agent got it. Your picture and remarks are still here. Look in Agent before trying again." } });
  }
}

/** Keep the picture in Files (its Pictures folder), or say why it could not be: Files is older, is not there, or said no. */
async function keepPicture(g: Going, d: MarkupDeps): Promise<{ kept: KeptPicture; shrunk: boolean } | { why: string }> {
  const had = kept.get(g.m.tabId);
  if (had && had.doc === g.doc && had.scope === g.m.scope) return { kept: had.picture, shrunk: false };
  // A picture to keep holds on to its detail: as sharp as it was taken, up to a page twice as sharp as the screen.
  const p = await quiet(d.picture(g.shot, g.doc, g.area, g.area, Math.min(g.dense, 2), KEEP_B64));
  if (!p) return { why: "The picture could not be made. Cut to a smaller part and try again." };
  let answer: unknown, failed: unknown;
  try { answer = await d.keep({
    name: pictureName(g.out, p.picture.mediaType, d.now()), mediaType: p.picture.mediaType, data: p.picture.data,
    ...(g.out.address ? { source: { url: g.out.address, title: g.out.title } } : {}),
  }); } catch (e) { failed = e; }
  const picture = readKept(answer);
  if (!picture) return { why: keepProblem(failed) };
  if (mine(g)) kept.set(g.m.tabId, { doc: g.doc, scope: g.m.scope, picture });
  return { kept: picture, shrunk: p.shrunk };
}

const notKept = (k: { why: string }) => `Couldn't keep the picture in Files. ${k.why} Your remarks are still here.`;

/** "Save picture to Files". */
export async function saveToFiles(tabId: string, d: MarkupDeps = live): Promise<void> {
  const g = begin(tabId, "files", d);
  if (!g) return;
  const k = await keepPicture(g, d);
  finish(g, "kept" in k ? { sent: g.doc, done: `Saved in Files as ${k.kept.path}${k.shrunk ? ". It is a little smaller, so that it fits." : ""}` } : { problem: { text: notKept(k) } });
}

/** "Save to Notes": the picture goes to Files, then Notes' own sheet opens with the remarks. Nothing is saved there until Save is pressed. */
export async function saveToNotes(tabId: string, withPicture = true, d: MarkupDeps = live): Promise<void> {
  const g = begin(tabId, "notes", d);
  if (!g) return;
  const k = withPicture ? await keepPicture(g, d) : null;
  if (!mine(g)) return;
  if (k && "why" in k) { finish(g, { problem: { text: notKept(k), without: "notes" } }); return; }
  const tab = still(g.m);
  if (!tab) { drop(tabId); return; }
  // The tab this came from, as the page's own "Save page to Notes" says it. It names the page's address too, so not when that was cut back.
  const { capture: _own, kinPage, ...from } = regionCapture(tab, "") as { capture: unknown; kinPage?: unknown };
  try { d.notes({ capture: noteCapture(g.out, k?.kept ?? null), ...from, ...(kinPage && !g.out.addressCut ? { kinPage } : {}) }); } catch {
    finish(g, { problem: { text: "Couldn't open Notes. Your picture and remarks are still here." } });
    return;
  }
  finish(g, { sent: g.doc, done: k ? `Handed to Notes. The picture is in Files as ${k.kept.path}` : "Handed to Notes" });
}

/** "Add a task": the picture goes to Files, then the task says where it is. */
export async function addTask(tabId: string, withPicture = true, d: MarkupDeps = live): Promise<void> {
  const g = begin(tabId, "task", d);
  if (!g) return;
  const k = withPicture ? await keepPicture(g, d) : null;
  if (!mine(g)) return;
  if (k && "why" in k) { finish(g, { problem: { text: notKept(k), without: "task" } }); return; }
  try {
    const r = await d.task(taskData(g.out, k?.kept ?? null));
    if (r.ok) finish(g, { sent: g.doc, done: "Task added" });
    else if (r.status === "pending") finish(g, { sent: g.doc, done: "The task is waiting for your answer in Requests" });
    else finish(g, r.status === "cancelled" ? {} : { problem: { text: `${r.error?.message ?? "Couldn't add the task."} Your picture and remarks are still here.` } });
  } catch {
    finish(g, { problem: { text: "Mini couldn't confirm that the task was added. Your picture and remarks are still here. Look at your tasks before trying again." } });
  }
}

/** "Copy picture". */
export async function copyMarked(tabId: string, d: MarkupDeps = live): Promise<void> {
  const g = begin(tabId, "copy", d);
  if (!g) return;
  const p = await quiet(d.png(g.shot, g.doc, g.area, Math.min(g.dense, 2)));
  const ok = p ? await d.copy(p).catch(() => false) : false;
  finish(g, ok ? { done: "Picture copied" } : { problem: { text: "Couldn't copy the picture. Save it to Files instead, or try again." } });
}

export const coverRects = (doc: Doc): Rect[] => covers(doc).map((c) => c.rect);
