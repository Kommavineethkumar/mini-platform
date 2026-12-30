// Notes on a video (Labs, `labsVideoNotes`; docs/design/video-notes.md), the live half. The rules are core/videoNotes.ts, the page
// script core/videoNotes.page.js, the look ui/VideoNotes.tsx.
//
// Where the notes are: the Browser's own storage on this device, one key for each page with a video, one for each picture, and one
// that lists them. No agent action, widget or message reads those keys. A private tab's notes are only in memory and go with the tab.
import { effect, signal } from "@preact/signals";
import {
  BEFORE_S, MIN_PART_S, NOTES_MAX, NOTHING, byTime, emptyPage, fileOf, isVideoFrame, keyOf, linesFor, markedTime, mayHaveVideo, noteFor, noteTitle, pageOf, plainNotes, readIndex, readPage, sameVideo, sentenceAt, tidyText, withRow, withSpeed,
  type VideoIndex, type VideoNote, type VideoPage,
} from "./core/videoNotes";
import { isPicture, readFrame, readSeen, readTracks, videoScript, PICTURE_MOST, PICTURE_WIDE, type PicturePlace, type Seen, type SeenVideo, type VideoDo, type Which } from "./core/videoNotesPage";
import { clock } from "./core/player";
import { captionTracksScript, takeTranscriptScript, transcriptScript } from "./core/scripts";
import { parseCaptions, pickTrack, videoIdOf, type CaptionTrack, type Cue } from "./core/transcript";
import { newKey } from "./core/translatePage";
import { KV, type Tab } from "./core/types";
import { hostOf } from "./core/url";
import { copyText } from "./clipboard";
import { quietToast } from "./live";
import { invokeWaiting, keepInFiles, keepProblem } from "./markup/files";
import { readKept } from "./markup/out";
import { mini } from "./mini";
import { answersScripts, cover, evalIn, pages, visible } from "./pages";
import { activeTab, tabs, uid } from "./state";
import { activate } from "./tabActions";
import { mayNote, videoHere, videoNotesOn, videoPanels } from "./videoNotesGate";
import { wv } from "./webview";

export const ASK_MS = 2500, OPEN_MS = 1000, SOON_MS = 2500, LATER_MS = 8000, SOON_FOR_MS = 25_000, BEAT_MS = 20_000;
export const videoTuning = { settleMs: 450 };
const LINK_FOR_MS = 120_000, NEAR_S = 8, PICTURES_HELD = 60;
const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
/** The name of the repeated part inside a page, new each time Mini starts. */
const LOOP = newKey();

// ---------------------------------------------------------------- what is kept

export const videoIndex = signal<VideoIndex>(NOTHING);
/** The page of each video that is looked at, by its key. A private tab's have a key of their own that never reaches storage. */
export const videoPages = signal<Readonly<Record<string, VideoPage>>>({});
const isPrivateKey = (k: string) => k.startsWith("private:");
const pageKey = (k: string) => KV.videoNotesPage + k, pictureKey = (id: string) => KV.videoNotesPicture + id;
const workspaceNow = (): string | undefined => mini.context?.workspace;

let writes: Promise<unknown> = Promise.resolve();
/** Change one key over what another Browser view may have kept since. Null when it wasn't saved, or `fn` left it as it was. */
function change<T>(key: string, read: (raw: unknown) => T, fn: (v: T) => T | null | undefined): Promise<T | null> {
  const workspace = workspaceNow();
  const run = writes.then(async () => {
    try {
      for (let attempt = 0; attempt < 4; attempt++) {
        if (attempt) mini.kv.invalidate?.(key);
        const raw = await mini.kv.get<unknown>(key);
        if (workspace !== workspaceNow()) return null;
        const next = fn(read(raw));
        if (next === null) return null;
        const swapped = await mini.kv.compareExchange?.(key, raw, next);
        if (swapped === false) continue;
        if (swapped === undefined) await (next === undefined ? mini.kv.delete(key) : mini.kv.set(key, next));
        return workspace === workspaceNow() ? (next ?? null) : null;
      }
    } catch { /* said by the caller */ }
    return null;
  });
  writes = run;
  return run;
}
const hold = (k: string, p: VideoPage) => { videoPages.value = { ...videoPages.peek(), [k]: p }; };
async function loadIndex(): Promise<void> {
  const workspace = workspaceNow();
  try { const x = readIndex(await mini.kv.get<unknown>(KV.videoNotes)); if (workspace === workspaceNow()) videoIndex.value = x; } catch { /* asked again with the next change */ }
}
const loading = new Map<string, Promise<void>>();
/** Read what is kept for a page once. Until then nothing is written over it. */
function loadPage(k: string, url: string, title: string): Promise<void> {
  if (videoPages.peek()[k]) return Promise.resolve();
  const had = loading.get(k);
  if (had) return had;
  const run = (async () => {
    if (isPrivateKey(k)) { hold(k, emptyPage(url, title)); return; }
    const workspace = workspaceNow();
    try {
      const p = readPage(await mini.kv.get<unknown>(pageKey(k)));
      if (workspace === workspaceNow()) hold(k, p ?? emptyPage(url, title));
    } catch { /* tried again with the next look */ }
  })().finally(() => { loading.delete(k); });
  loading.set(k, run);
  return run;
}
/** Change the notes of one page. False when they could not be saved: nothing changed then. */
async function edit(k: string, fn: (p: VideoPage) => VideoPage): Promise<boolean> {
  const shown = videoPages.peek()[k];
  if (!shown) return false;
  if (isPrivateKey(k)) { hold(k, fn(shown)); return true; }
  const next = await change<VideoPage>(pageKey(k), (raw) => readPage(raw) ?? { ...shown, notes: [], noteId: undefined }, (p) => { const n = fn(p); return { ...n, notes: byTime(n.notes).slice(0, NOTES_MAX) }; });
  if (!next) { mini.ui.toastError("Couldn't save your notes on this video. Try again in a moment."); return false; }
  hold(k, next);
  const x = await change<VideoIndex>(KV.videoNotes, readIndex, (i) => withRow(i, k, next, Date.now()));
  if (x) videoIndex.value = x;
  return true;
}
const changeIndex = async (fn: (x: VideoIndex) => VideoIndex): Promise<void> => {
  const x = await change<VideoIndex>(KV.videoNotes, readIndex, fn);
  if (x) videoIndex.value = x; else mini.ui.toastError("Couldn't save that. Try again in a moment.");
};
export const setPauseToWrite = (on: boolean): Promise<void> => changeIndex(({ pause: _, ...x }) => (on ? { ...x, pause: true } : x));

/** Pictures in hand, the latest last. */
export const videoPictures = signal<Readonly<Record<string, string>>>({});
function holdPicture(id: string, src: string): void {
  const all = Object.entries({ ...videoPictures.peek(), [id]: src });
  videoPictures.value = Object.fromEntries(all.slice(-PICTURES_HELD));
}
export async function loadPicture(id: string): Promise<string | null> {
  const had = videoPictures.peek()[id];
  if (had) return had;
  try {
    const src = await mini.kv.get<unknown>(pictureKey(id));
    if (!isPicture(src)) return null;
    holdPicture(id, src);
    return src;
  } catch { return null; }
}

// ---------------------------------------------------------------- the page

type PageRef = { tabId: string; url: string; load: string };
const tabOf = (id: string): Tab | undefined => tabs.peek().tabs.find((t) => t.id === id);
/** The page as it is now, when it may be asked at all. */
function pageRef(tabId: string): PageRef | null {
  const tab = tabOf(tabId), p = pages.peek()[tabId];
  if (!videoNotesOn.peek() || !mayNote(tab) || !p?.wvId || p.failed || !answersScripts(tabId) || !mayHaveVideo(tab.url)) return null;
  return { tabId, url: tab.url, load: `${p.wvId}|${p.loadStart ?? 0}` };
}
/** Run a script in that very page. Null when it moved on, or did not answer in time. */
async function ask(r: PageRef, script: string): Promise<unknown> {
  if (pageRef(r.tabId)?.load !== r.load) return null;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<null>((done) => { timer = setTimeout(() => done(null), ASK_MS); });
  const got = await Promise.race([evalIn<unknown>(r.tabId, script).catch(() => null), late]);
  clearTimeout(timer);
  return pageRef(r.tabId)?.load === r.load ? got : null;
}

export interface VideoView {
  tabId: string; load: string; k: string; url: string; title: string; private: boolean;
  /** The page's long videos, and the one the notes are for. None: a short one, an advert, or nothing. */
  list: SeenVideo[]; now: SeenVideo | null;
  /** The one that was here a moment ago, while something short plays in its place. */
  last: SeenVideo | null;
  /** The address of the frame from another site that holds the page's video. */
  frame?: string;
  loop?: { a: number; b?: number };
  /** The page's captions are in hand. */
  said: boolean;
  /** When it was read. */
  at: number;
}
/** What is known of each tab that was looked at. In memory only, and gone with the tab. */
export const videoViews = signal<Readonly<Record<string, VideoView>>>({});
const put = (v: VideoView) => { videoViews.value = { ...videoViews.peek(), [v.tabId]: v }; };
const patch = (tabId: string, by: Partial<VideoView>) => { const v = videoViews.peek()[tabId]; if (v) put({ ...v, ...by }); };

/** The video the person chose by hand, on a page with more than one, until it plays: then the one that plays is meant again. */
const chosen = new Map<string, Which>();
/** Videos whose end keeps moving are live streams the page does not say so of. */
const ends = new Map<string, { id: string; len: number; grew: number }>();
const speeded = new Set<string>();
const wanted = new Map<string, { page: string; at: number; since?: number }>();

function notLive(tabId: string, load: string, seen: Seen): Seen {
  const v = seen.now, id = v ? `${load}|${v.n}|${pageOf(seen.href)}` : "", was = ends.get(tabId);
  if (!v) return seen;
  const grew = was?.id === id ? (v.len - was.len > 0.9 ? was.grew + 1 : was.grew) : 0;
  ends.set(tabId, { id, len: v.len, grew });
  return grew >= 2 ? { ...seen, list: seen.list.filter((x) => x.n !== v.n), now: null } : seen;
}

/** One look at a page, and at most one thing done to the video the notes are for. */
async function look(tabId: string, op: VideoDo = { do: "read" }, which?: Which | null): Promise<Seen | null> {
  const r = pageRef(tabId);
  if (!r) return null;
  const was = videoViews.peek()[tabId], mine = was?.load === r.load ? was : undefined;
  const pick = which ?? chosen.get(tabId) ?? (mine?.now ? { n: mine.now.n, len: mine.now.len } : null);
  const raw = readSeen(await ask(r, videoScript(op, pick, LOOP)));
  const tab = tabOf(tabId);
  if (!raw || !mayNote(tab)) return null;
  const seen = notLive(tabId, r.load, raw);
  // The page says where it is now, also when it moved on without a new load, but only within its own site.
  let url = tab.url;
  try { if (new URL(seen.href).origin === new URL(tab.url).origin) url = seen.href; } catch { /* the tab's stands */ }
  if (seen.now?.on && chosen.get(tabId)?.n === seen.now.n) chosen.delete(tabId);
  const page = pageOf(url), k = `${tab.private ? `private:${tabId}:` : ""}${keyOf(page)}`;
  const moved = mine?.k !== k, frame = !seen.list.length && isVideoFrame(seen.away) ? seen.away : undefined;
  const title = (seen.title || tab.title || "").replace(/^\(\d+\+?\)\s+/, "");
  if (moved) await leave(tabId);
  put({
    tabId, load: r.load, k, url: page, title, private: !!tab.private, list: seen.list, now: seen.now, last: seen.now ?? (moved ? null : mine?.last ?? null), ...(frame ? { frame } : {}),
    // A repeated part stands only as long as the page has it.
    ...(!moved && mine?.loop && (mine.loop.b === undefined || seen.loop || op.do === "loop") ? { loop: mine.loop } : {}),
    said: !moved && !!mine?.said, at: Date.now(),
  });
  if (seen.now) { await loadPage(k, page, title); void begin(tabId, r.load, k, seen.now); }
  tell();
  return seen;
}
/** The page showed another video: what was being written stays with the one it was about. */
async function leave(tabId: string): Promise<void> {
  chosen.delete(tabId);
  if (videoDrafts.peek()[tabId]) await keepDraft(tabId, true);
}

/** A video that has just been found: its site's speed, and the moment a link asked for. Each once. */
async function begin(tabId: string, load: string, k: string, v: SeenVideo): Promise<void> {
  const tab = tabOf(tabId), once = `${load}|${k}`, go = wanted.get(tabId);
  if (go) {
    go.since ??= Date.now();
    if (go.page !== videoViews.peek()[tabId]?.url || Date.now() - go.since > LINK_FOR_MS) wanted.delete(tabId);
    else if (go.at < v.len) {
      wanted.delete(tabId);
      // The site's own link may have brought it there already.
      if (Math.abs(v.at - go.at) > NEAR_S) await look(tabId, { do: "seek", to: go.at }, { n: v.n, len: v.len, stay: true });
    }
  }
  if (speeded.has(once)) return;
  speeded.add(once);
  const rate = tab && !tab.private ? videoIndex.peek().speeds[hostOf(tab.url)] : undefined;
  if (rate && v.rate === 1) await look(tabId, { do: "rate", to: rate }, { n: v.n, len: v.len, stay: true });
}

/** What the bar and the menu offer for the tab in front. */
function tell(): void {
  const tab = activeTab.peek(), v = tab ? videoViews.peek()[tab.id] : undefined;
  // What was read counts for the page it was read on, not for the one that loads after it.
  const next = tab && v && pageRef(tab.id)?.load === v.load && (v.now || v.last || v.frame) ? { tabId: tab.id, n: videoPages.peek()[v.k]?.notes.length ?? 0, ...(v.now || v.last ? {} : { framed: true as const }) } : null;
  const cur = videoHere.peek();
  if (cur?.tabId !== next?.tabId || cur?.n !== next?.n || cur?.framed !== next?.framed) videoHere.value = next;
}

// ---------------------------------------------------------------- the video's controls

const onIt = (v: VideoView): Which | null => (v.now ? { n: v.now.n, len: v.now.len, stay: true } : null);
const view = (tabId: string) => videoViews.peek()[tabId];
const OTHER = "Something else is playing there now, maybe an advert. Try again when your video is back.";
/** One thing for the video in hand. False, with a word, when the page doesn't have it now. */
async function press(tabId: string, op: VideoDo, which?: Which): Promise<boolean> {
  const v = view(tabId), w = which ?? (v ? onIt(v) : null);
  const seen = w ? await look(tabId, op, w) : null;
  if (seen && seen.did !== false && seen.did !== null) return true;
  quietToast(v?.last ? OTHER : "Mini can't reach this video now.");
  return false;
}
/** Go to a note's moment, in the video it was written about. */
export async function goTo(tabId: string, note: Pick<VideoNote, "at" | "src" | "len">): Promise<void> {
  const v = view(tabId);
  if (!v) return;
  const it = v.list.length > 1 ? v.list.find((x) => sameVideo(note, { src: fileOf(x.src), len: x.len })) ?? v.now : v.now;
  if (it && it.n !== v.now?.n) chosen.set(tabId, { n: it.n, len: it.len, stay: true });
  await press(tabId, { do: "seek", to: note.at }, it ? { n: it.n, len: it.len, stay: true } : undefined);
}
export const skip = (tabId: string, by: number): Promise<boolean> => press(tabId, { do: "skip", to: by });
export const playOrPause = (tabId: string): Promise<boolean> => press(tabId, { do: view(tabId)?.now?.on ? "pause" : "play" });
export function chooseVideo(tabId: string, n: number): void {
  const it = view(tabId)?.list.find((x) => x.n === n);
  if (!it) return;
  void unloop(tabId);
  chosen.set(tabId, { n, len: it.len, stay: true });
  void look(tabId);
}
export async function setSpeed(tabId: string, rate: number): Promise<void> {
  if (!(await press(tabId, { do: "rate", to: rate }))) return;
  await sleep(videoTuning.settleMs);
  const now = (await look(tabId))?.now, tab = tabOf(tabId);
  if (!now || !tab) return;
  if (Math.abs(now.rate - rate) > 0.01) { quietToast("This page keeps its own speed."); return; }
  if (!tab.private) await changeIndex((x) => withSpeed(x, hostOf(tab.url), rate));
}
/** The three presses of one button: where the part begins, where it ends, and no more of it. */
export async function stepLoop(tabId: string): Promise<void> {
  const v = view(tabId);
  if (v?.loop?.b !== undefined) { await unloop(tabId); return; }
  const now = (await look(tabId))?.now, cur = view(tabId);
  if (!now || !cur) { quietToast("Mini can't reach this video now."); return; }
  if (!cur.loop) { patch(tabId, { loop: { a: now.at } }); return; }
  const a = Math.min(cur.loop.a, now.at), b = Math.max(cur.loop.a, now.at);
  if (b - a < MIN_PART_S) { quietToast("Let it play on a little, then press where the part ends."); return; }
  patch(tabId, { loop: { a, b } });
  if (!(await press(tabId, { do: "loop", a, b }))) patch(tabId, { loop: undefined });
}
export async function unloop(tabId: string): Promise<void> {
  if (!view(tabId)?.loop) return;
  patch(tabId, { loop: undefined });
  await look(tabId, { do: "unloop" });
}

// ---------------------------------------------------------------- writing

export interface VideoDraft { text: string; at?: number; quote?: string; picture?: string; /** Mini paused the video for this note, so it goes on after. */ paused?: boolean; k?: string; src?: string; len?: number; busy?: true }
/** What is being written, by tab. It outlives the panel and another tab in front. */
export const videoDrafts = signal<Readonly<Record<string, VideoDraft>>>({});
const setDraft = (tabId: string, d: VideoDraft | null) => {
  const { [tabId]: _, ...rest } = videoDrafts.peek();
  videoDrafts.value = d ? { ...rest, [tabId]: d } : rest;
};
const patchDraft = (tabId: string, by: Partial<VideoDraft>) => { const d = videoDrafts.peek()[tabId]; if (d) setDraft(tabId, { ...d, ...by }); };
const stamps = new Map<string, Promise<void>>();
const place = (v: VideoView, it: SeenVideo): Pick<VideoDraft, "k" | "src" | "len"> => ({ k: v.k, len: it.len, ...(fileOf(it.src) ? { src: fileOf(it.src) } : {}) });

/** The moment a note begins: three seconds before the first letter, and the video waits if the person wants that. */
function stamp(tabId: string): Promise<void> {
  const had = stamps.get(tabId);
  if (had) return had;
  const run = (async () => {
    const v = view(tabId), w = v && onIt(v), wait = videoIndex.peek().pause === true && !!v?.now?.on;
    const seen = w ? await look(tabId, { do: wait ? "pause" : "read" }, w) : null, it = seen?.now ?? v?.now ?? v?.last, cur = view(tabId) ?? v;
    if (!it || !cur) return;
    // With no answer, or an advert in its place, the last place it was seen at is the best there is.
    patchDraft(tabId, { at: Math.max(0, Math.floor(it.at - (seen?.now ? BEFORE_S : 0))), ...place(cur, it), ...(wait && seen?.did === true ? { paused: true } : {}) });
  })().finally(() => { stamps.delete(tabId); });
  stamps.set(tabId, run);
  return run;
}
export function writeDraft(tabId: string, text: string): void {
  const d = videoDrafts.peek()[tabId];
  if (!text && !d?.quote && !d?.picture) { if (d) void dropDraft(tabId); return; }
  setDraft(tabId, { ...d, text });
  if (d?.at === undefined) void stamp(tabId);
}
/** Nothing is left of the note: its time goes too, and a video that waited for it goes on. */
export async function dropDraft(tabId: string): Promise<void> {
  await stamps.get(tabId);
  const d = videoDrafts.peek()[tabId];
  setDraft(tabId, null);
  if (d?.paused && d.k === view(tabId)?.k) await look(tabId, { do: "play" });
}
async function ensureDraft(tabId: string): Promise<VideoDraft | undefined> {
  if (!videoDrafts.peek()[tabId]) setDraft(tabId, { text: "" });
  if (videoDrafts.peek()[tabId]?.at === undefined) await stamp(tabId);
  return videoDrafts.peek()[tabId];
}
/** Enter, or the video changed under it (`moved`). */
export async function keepDraft(tabId: string, moved = false): Promise<boolean> {
  if (!moved) await stamps.get(tabId);
  const d = videoDrafts.peek()[tabId];
  if (!d || d.busy) return false;
  const text = tidyText(d.text);
  if ((!text && !d.quote && !d.picture) || d.at === undefined || !d.k || d.len === undefined) { if (moved) setDraft(tabId, null); else if (d.at === undefined && text) quietToast("Mini can't tell where the video is. Play it, then try again."); return false; }
  const page = videoPages.peek()[d.k];
  if (page && page.notes.length >= NOTES_MAX) { quietToast(`One video holds ${NOTES_MAX} notes. Put them in Notes, then delete some here.`); return false; }
  patchDraft(tabId, { busy: true });
  const id = uid("vn"), note: VideoNote = { id, at: d.at, text, len: d.len, ...(d.src ? { src: d.src } : {}), ...(d.quote ? { quote: d.quote } : {}), ...(d.picture ? { picture: true } : {}) };
  if (d.picture) {
    holdPicture(id, d.picture);
    if (!isPrivateKey(d.k)) { try { await mini.kv.set(pictureKey(id), d.picture); } catch { delete note.picture; quietToast("The picture couldn't be kept. The note is there without it."); } }
  }
  // A page that moved on without a load often says its new title a moment late, so the latest one counts.
  const v = view(tabId), name = v?.k === d.k && v.title ? v.title : undefined;
  const ok = (note.text || note.quote || note.picture) ? await edit(d.k, (p) => ({ ...p, title: name ?? p.title, notes: [...p.notes, note] })) : false;
  if (!ok) { patchDraft(tabId, { busy: undefined }); return false; }
  // What was typed while it was being saved is the start of the next note.
  const typed = videoDrafts.peek()[tabId]?.text ?? "";
  setDraft(tabId, null);
  if (!moved && typed !== d.text && typed.startsWith(d.text)) writeDraft(tabId, typed.slice(d.text.length));
  else if (d.paused && !moved) void look(tabId, { do: "play" });
  tell();
  return true;
}
export const changeNote = (k: string, id: string, text: string): Promise<boolean> => edit(k, (p) => ({ ...p, notes: p.notes.map((n) => (n.id === id && (tidyText(text) || n.quote || n.picture) ? { ...n, text: tidyText(text) } : n)) }));
/** Take notes away, with a way back for a moment. Their pictures go once that is over. */
export async function removeNotes(k: string, ids: readonly string[]): Promise<void> {
  const page = videoPages.peek()[k], gone = page?.notes.filter((n) => ids.includes(n.id)) ?? [];
  if (!gone.length || !(await edit(k, (p) => ({ ...p, notes: p.notes.filter((n) => !ids.includes(n.id)) })))) return;
  tell();
  let back = false;
  const ms = 8000;
  quietToast(gone.length === 1 ? "Note deleted" : `${gone.length} notes deleted`, { label: "Undo", run: () => { back = true; void edit(k, (p) => ({ ...p, notes: [...p.notes, ...gone.filter((g) => !p.notes.some((n) => n.id === g.id))] })).then(tell); } }, ms);
  if (isPrivateKey(k)) return;
  setTimeout(() => { if (!back) for (const g of gone) if (g.picture) void mini.kv.delete(pictureKey(g.id)).catch(() => {}); }, ms + 500);
}

// ---------------------------------------------------------------- a picture, and what was said

const loadImage = (src: string): Promise<HTMLImageElement | null> => new Promise((done) => { const i = new Image(); i.onload = () => done(i); i.onerror = () => done(null); i.src = src; });
/** The video cut out of Mini's own picture of the page, for a site that doesn't let its video be copied by a script. */
async function cutOut(tabId: string, p: PicturePlace): Promise<string | null> {
  const id = pages.peek()[tabId]?.wvId;
  if (!id || p.vw <= 0) return null;
  const r = await wv.capture(id, { format: "png" }).catch(() => null);
  const src = r && (r.dataUrl ?? (r.data ? `data:${r.mime || "image/png"};base64,${r.data}` : r.png ? `data:image/png;base64,${r.png}` : null)), img = src ? await loadImage(src) : null;
  if (!img) return null;
  const x = Math.max(0, p.x), y = Math.max(0, p.y), w = Math.min(p.vw, p.x + p.w) - x, h = Math.min(p.vh, p.y + p.h) - y, dense = img.naturalWidth / p.vw;
  if (w < 60 || h < 40) return null;
  const c = document.createElement("canvas"), shrink = Math.min(1, PICTURE_WIDE / (w * dense));
  c.width = Math.round(w * dense * shrink); c.height = Math.round(h * dense * shrink);
  c.getContext("2d")?.drawImage(img, x * dense, y * dense, w * dense, h * dense, 0, 0, c.width, c.height);
  const out = c.toDataURL("image/jpeg", 0.8);
  return isPicture(out) && out.length <= PICTURE_MOST ? out : null;
}
const NO_PICTURE = { protected: "This video is protected, so Mini takes no picture of it.", wait: "The video has no picture yet. Try again when it plays.", large: "That picture is too large to keep.", site: "This site doesn't let Mini take a picture of its video." } as const;
export async function addPicture(tabId: string): Promise<void> {
  const v = view(tabId), w = v && onIt(v);
  if (!w || !v) { quietToast(v?.last ? OTHER : "Mini can't reach this video now."); return; }
  const seen = await look(tabId, { do: "frame" }, w);
  if (!seen || seen.did === false) { quietToast(OTHER); return; }
  const got = readFrame(seen.did);
  const src = "src" in got ? got.src : got.place ? await cutOut(tabId, got.place) : null;
  if (!src) { quietToast(NO_PICTURE["no" in got ? got.no : "wait"]); return; }
  if (view(tabId)?.k !== v.k) return;
  // With nothing written yet, the note is about this very picture, so its time is the picture's.
  if (!videoDrafts.peek()[tabId] && seen.now) setDraft(tabId, { text: "", at: Math.floor(seen.now.at), ...place(v, seen.now) });
  patchDraft(tabId, { picture: src });
}
export const dropPicture = (tabId: string) => { patchDraft(tabId, { picture: undefined }); if (!videoDrafts.peek()[tabId]?.text) writeDraft(tabId, ""); };

const said = new Map<string, Cue[]>();
const saidKey = (v: VideoView) => `${v.load}|${v.k}|${v.now?.n ?? v.last?.n ?? 0}`;
const reading = new Set<string>();
/** The video's captions, read once while its panel is open. The page asks its own site for the file, as its captions button would. */
export async function readSaid(tabId: string): Promise<void> {
  const v = view(tabId), r = pageRef(tabId);
  if (!v?.now || !r) return;
  const key = saidKey(v), have = said.get(key);
  if (have) { if (v.said !== have.length > 0) patch(tabId, { said: have.length > 0 }); return; }
  if (reading.has(key)) return;
  reading.add(key);
  try {
    let tracks: CaptionTrack[] = [], spoken: string | null = null;
    if (videoIdOf(v.url)) {
      const info = (await ask(r, captionTracksScript)) as { state?: unknown; tracks?: unknown; spoken?: unknown } | null;
      if (!info || info.state === "loading") return;
      if (info.state === "ok" && Array.isArray(info.tracks)) tracks = (info.tracks as CaptionTrack[]).filter((t) => typeof t?.src === "string" && typeof t.lang === "string").slice(0, 40);
      spoken = typeof info.spoken === "string" ? info.spoken : null;
    } else tracks = readTracks(readSeen(await ask(r, videoScript({ do: "tracks" }, onIt(v), LOOP)))?.did);
    const track = pickTrack(tracks, null, spoken);
    const cues = track ? parseCaptions((await fetchSaid(r, track.src)) ?? "") : [];
    if (pageRef(tabId)?.load !== r.load) return;
    said.set(key, cues);
    while (said.size > 8) said.delete(said.keys().next().value as string);
    const cur = view(tabId);
    if (cur && saidKey(cur) === key) patch(tabId, { said: cues.length > 0 });
  } finally { reading.delete(key); }
}
async function fetchSaid(r: PageRef, src: string): Promise<string | null> {
  const key = `__miniCaptions_${crypto.randomUUID()}`;
  if ((await ask(r, transcriptScript(key, src))) !== true) return null;
  for (let n = 0; n < 32; n++) {
    const got = (await ask(r, takeTranscriptScript(key))) as "pending" | { ok?: unknown; body?: unknown } | null;
    if (got !== "pending") return got?.ok === true && typeof got.body === "string" ? got.body : null;
    await sleep(250);
  }
  return null;
}
export async function addQuote(tabId: string): Promise<void> {
  const d = await ensureDraft(tabId), v = view(tabId), cues = v && said.get(saidKey(v));
  const quote = cues && d?.at !== undefined ? sentenceAt(cues, d.at + BEFORE_S - 1) ?? sentenceAt(cues, d.at + BEFORE_S + 3) : null;
  if (quote) { patchDraft(tabId, { quote }); return; }
  if (!d?.text && !d?.picture) await dropDraft(tabId);
  quietToast("Nothing was said just then.");
}
export const dropQuote = (tabId: string) => { patchDraft(tabId, { quote: undefined }); if (!videoDrafts.peek()[tabId]?.text) writeDraft(tabId, ""); };

// ---------------------------------------------------------------- Notes

const here = () => { const c = mini.context; return JSON.stringify([c?.account, c?.workspace, c?.project]); };
/** Notes' own words for a note that is not there any more, or is in its Trash. */
const GONE = /^No note with id |\bin Trash\b/;
export const videoSending = signal<string | null>(null);
/** "Put in Notes": one note for the video, or the new lines added to the note it already has. Pictures go to Files first. */
export async function putInNotes(k: string): Promise<void> {
  const page = videoPages.peek()[k];
  if (!page || isPrivateKey(k) || videoSending.peek()) return;
  const fresh = page.notes.filter((n) => !n.sent);
  if (!fresh.length) { if (page.noteId) openNote(page.noteId); return; }
  const at = here();
  videoSending.value = k;
  try {
    const paths = new Map<string, string>();
    // The words are what was asked for: with no place for the pictures they go without them, and that is said.
    let left = "";
    for (const n of fresh) {
      if (!n.picture || n.path) continue;
      const src = await loadPicture(n.id);
      if (!src) continue;
      let file: ReturnType<typeof readKept>;
      try { file = readKept(await keepInFiles({ name: `${fileWords(noteTitle(page))} ${clock(n.at).replace(/:/g, ".")}.jpg`, mediaType: "image/jpeg", data: src.slice(src.indexOf(",") + 1) })); }
      catch (e) { if (here() !== at) return; left = keepProblem(e, "Files"); break; }
      if (here() !== at) return;
      if (file) paths.set(n.id, file.path);
    }
    const withPaths = (n: VideoNote): VideoNote => (paths.has(n.id) ? { ...n, path: paths.get(n.id) } : n);
    let noteId = page.noteId;
    if (noteId) {
      try { await invokeWaiting("notes.append.v1", { id: noteId, text: linesFor(page.url, fresh.map(withPaths)) }); }
      catch (e) { if (!GONE.test(String((e as { message?: unknown })?.message ?? ""))) throw { app: "Notes", e }; noteId = undefined; }
    }
    if (!noteId) {
      const made = (await invokeWaiting("notes.create.v1", noteFor({ ...page, notes: page.notes.map(withPaths) })).catch((e) => { throw { app: "Notes", e }; })) as { id?: unknown } | null;
      noteId = typeof made?.id === "string" ? made.id : undefined;
    }
    if (here() !== at) return;
    const sent = new Set(page.notes.map((n) => n.id));
    await edit(k, (p) => ({ ...p, ...(noteId ? { noteId } : {}), notes: p.notes.map((n) => (sent.has(n.id) ? { ...withPaths(n), sent: true } : n)) }));
    const id = noteId;
    const done = page.noteId === noteId ? `Added ${fresh.length} to your note` : "In Notes now";
    quietToast(left ? `${done}, without the pictures. ${left}` : done, id ? { label: "Open", run: () => openNote(id) } : undefined);
  } catch (x) {
    const { e } = (x ?? {}) as { e?: unknown };
    mini.ui.toastError(`Couldn't put this in Notes. ${keepProblem(e, "Notes")} Your notes are still here.`);
  } finally { videoSending.value = null; }
}
// biome-ignore lint/suspicious/noControlCharactersInRegex: characters a file name cannot hold
const fileWords = (s: string) => s.replace(/[\\/:*?"<>|\u0000-\u001f]+/g, " ").replace(/\s+/g, " ").trim().slice(0, 60) || "Video";
export const openNote = (id: string): void => { mini.ui.openView({ app: "dev.mini.notes", view: "main", params: { noteId: id, mode: "preview" } }); };
export async function copyNotes(k: string): Promise<void> {
  const page = videoPages.peek()[k];
  if (page?.notes.length) quietToast((await copyText(plainNotes(page))) ? "Notes copied" : "Couldn't copy the notes");
}

// ---------------------------------------------------------------- links to a moment

/** Go to the moment in a tab that has the video open already. False: open the link as any other. */
export async function goToMoment(url: string): Promise<boolean> {
  const at = markedTime(url), page = pageOf(url);
  if (at === null) return false;
  const front = activeTab.peek()?.id;
  const open = tabs.peek().tabs.filter((t) => mayNote(t) && !t.private && !t.sleeping && !t.profile && pageOf(videoViews.peek()[t.id]?.url ?? t.url) === page && pageRef(t.id));
  const tab = open.find((t) => t.id === front) ?? open[0];
  if (!tab) return false;
  const seen = await look(tab.id);
  if (!seen?.now || seen.now.len <= at) return false;
  await activate(tab.id);
  if (at < 0) return true;
  return (await look(tab.id, { do: "seek", to: at }, { n: seen.now.n, len: seen.now.len, stay: true }))?.did === true;
}

// ---------------------------------------------------------------- the watch

let stop: (() => void) | null = null;
const since = new Map<string, number>();
const last = new Map<string, number>();
/** Whether this tab is due a look: often while its panel is open, soon after a load, seldom after. */
function due(tabId: string, load: string, now: number): boolean {
  const at = `${load}|${tabOf(tabId)?.url ?? ""}`;
  if (!since.has(at)) { since.clear(); since.set(at, now); }
  const every = videoPanels.peek().has(tabId) ? OPEN_MS : now - (since.get(at) ?? now) < SOON_FOR_MS && !view(tabId)?.now ? SOON_MS : LATER_MS;
  return now - (last.get(tabId) ?? 0) >= every - 50 || view(tabId)?.load !== load;
}
export async function tick(now = Date.now()): Promise<void> {
  const tab = activeTab.peek(), r = tab ? pageRef(tab.id) : null;
  // A part that repeats goes on behind other tabs and apps; its page only needs to hear that Mini is still there.
  for (const [id, v] of Object.entries(videoViews.peek())) if (v.loop?.b !== undefined && id !== r?.tabId && now - (last.get(id) ?? 0) >= BEAT_MS) { last.set(id, now); void look(id); }
  if (!tab || !visible.peek()) { if (!tab) tell(); return; }
  if (!r) {
    // The tab went to a page that is never asked: its panel must not go on about the video before.
    if (view(tab.id)) { await leave(tab.id); dropView(tab.id); }
    tell();
    return;
  }
  if (cover.peek() || !due(tab.id, r.load, now)) return;
  last.set(tab.id, now);
  await look(tab.id);
  if (videoPanels.peek().has(tab.id)) void readSaid(tab.id);
}
function dropView(tabId: string): void {
  const { [tabId]: gone, ...views } = videoViews.peek();
  if (gone) videoViews.value = views;
}
async function forget(tabId: string): Promise<void> {
  // A note half written goes with its video, except in a private tab.
  if (videoDrafts.peek()[tabId] && !videoViews.peek()[tabId]?.private) await keepDraft(tabId, true);
  dropView(tabId);
  if (videoDrafts.peek()[tabId]) setDraft(tabId, null);
  for (const m of [chosen, ends, wanted, last]) m.delete(tabId);
  const kept = Object.fromEntries(Object.entries(videoPages.peek()).filter(([k]) => !k.startsWith(`private:${tabId}:`)));
  if (Object.keys(kept).length !== Object.keys(videoPages.peek()).length) videoPages.value = kept;
}
const clearAll = () => {
  videoViews.value = {}; videoPages.value = {}; videoDrafts.value = {}; videoPictures.value = {}; videoIndex.value = NOTHING; videoSending.value = null;
  for (const m of [chosen, ends, wanted, last, since, said, speeded, stamps, loading]) m.clear();
};
export function startVideoNotes(): void {
  if (stop) return;
  void loadIndex();
  let busy = false;
  const timer = setInterval(() => { if (busy) return; busy = true; void tick().catch(() => {}).finally(() => { busy = false; }); }, 500);
  const seenUrls = new Map<string, string>();
  const offs = [
    effect(() => {
      const open = new Set(tabs.value.tabs.map((t) => t.id));
      for (const t of tabs.value.tabs) {
        if (seenUrls.get(t.id) === t.url) continue;
        seenUrls.set(t.id, t.url);
        const at = mayNote(t) ? markedTime(t.url) : null;
        if (at !== null && at >= 0) wanted.set(t.id, { page: pageOf(t.url), at });
      }
      for (const id of [...seenUrls.keys()]) if (!open.has(id)) { seenUrls.delete(id); queueMicrotask(() => void forget(id)); }
    }),
    effect(() => { void activeTab.value?.id; queueMicrotask(tell); }),
  ];
  const offContext = mini.on?.("context", () => { clearAll(); videoHere.value = null; void loadIndex(); });
  stop = () => { clearInterval(timer); offContext?.(); for (const off of offs) off(); };
}
/** The switch went off: nothing runs, shows or repeats any more. What was written stays for when it is on again. */
export function stopVideoNotes(): void {
  if (!stop) return;
  stop(); stop = null;
  // The switch is off already, so `look` won't ask any more: the pages that repeat a part are told directly.
  for (const [id, v] of Object.entries(videoViews.peek())) if (v.loop?.b !== undefined) void evalIn(id, videoScript({ do: "unloop" }, null, LOOP)).catch(() => {});
  clearAll(); videoHere.value = null;
}
