// Moments of a video, the live half (Labs, `labsMoments`; docs/design/video-moments.md): keeping one, what is kept, and what leaves for
// Notes or the clipboard. The rules are core/moments.ts, the page script core/momentScript.ts, the way in momentsOpen.ts, going back to
// a moment momentOpen.ts and the rail ui/Moments.tsx.
//
// Kept per page in the Browser's storage on this device (`KV.moments`), per workspace. A private tab's stay in memory and go with the
// tab: they are never stored and never handed to another app. The page is read only on the person's press, and never paused.
import { effect, signal } from "@preact/signals";
import { NO_MOMENTS, bounded, changeMoments, editMoment, momentAt, momentPageKey, parseMoments, readMomentAnswer, saidAround, withoutMoments, type Moment, type MomentPage, type MomentRead, type MomentStore } from "./core/moments";
import { momentScript } from "./core/momentScript";
import { captionTracksScript, takeTranscriptScript, transcriptScript } from "./core/scripts";
import { parseCaptions, pickTrack, type CaptionTrack, type Cue } from "./core/transcript";
import { KV, type Tab } from "./core/types";
import { quietToast } from "./live";
import { mini } from "./mini";
import { mayKeepMoments, momentsOn, momentsRail } from "./momentsOpen";
import { evalIn } from "./pages";
import { tabs, uid } from "./state";

export const SAY = {
  none: "There is no video or recording on this page to keep a moment of.",
  live: "This is live, so there is no fixed time to keep.",
  unread: "Mini can’t read this page’s player here.",
  unsaved: "Couldn’t save this moment. Try again in a moment.",
} as const;

const tabOf = (id: string): Tab | undefined => tabs.peek().tabs.find((t) => t.id === id);
const workspaceNow = (): string | undefined => mini.context?.workspace;

// ---------------------------------------------------------------- what is kept

export const kept = signal<MomentStore>(NO_MOMENTS);
/** Private tabs' moments, by tab. Never stored; a closed tab takes its own along. */
const secret = signal<Readonly<Record<string, MomentStore>>>({});
effect(() => {
  const open = new Set(tabs.value.tabs.map((t) => t.id)), was = secret.peek();
  if (Object.keys(was).some((id) => !open.has(id))) secret.value = Object.fromEntries(Object.entries(was).filter(([id]) => open.has(id)));
});

let loaded: { workspace: string | undefined } | null = null, watching = false;
/** Read what is kept, once for a workspace, and again when another Browser view changed it. */
export async function loadMoments(again = false): Promise<void> {
  const workspace = workspaceNow();
  if (!watching && typeof mini.on === "function") {
    watching = true;
    mini.on("storage.changed", (event) => {
      const e = event as { appId?: string; workspace?: string; key?: string } | undefined;
      if (e?.key === KV.moments && e.appId === mini.app?.id && e.workspace === workspaceNow()) void loadMoments(true);
    });
  }
  if (!again && loaded && loaded.workspace === workspace) return;
  if (loaded?.workspace !== workspace) kept.value = NO_MOMENTS;
  try {
    const next = parseMoments(await mini.kv.get<unknown>(KV.moments));
    if (workspace === workspaceNow()) { kept.value = next; loaded = { workspace }; }
  } catch { /* nothing to show; the next press reads again */ }
}

let writes: Promise<unknown> = Promise.resolve();
/** Change what is kept, over what another view may have kept since. False when it could not be saved: nothing changed then. */
function change(fn: (s: MomentStore) => MomentStore): Promise<boolean> {
  const workspace = workspaceNow();
  const run = writes.then(async () => {
    try {
      for (let attempt = 0; attempt < 4; attempt++) {
        const raw = await mini.kv.get<unknown>(KV.moments);
        if (workspace !== workspaceNow()) return false;
        const before = parseMoments(raw), next = fn(before);
        if (next === before) return true;
        const swapped = await mini.kv.compareExchange?.(KV.moments, raw, next);
        if (swapped === false) continue;
        if (swapped === undefined) await mini.kv.set(KV.moments, next);
        if (workspace === workspaceNow()) { kept.value = next; loaded = { workspace }; }
        return true;
      }
    } catch { /* said by the caller */ }
    return false;
  });
  writes = run;
  return run;
}
/** Clear browsing data and Forget this site (ui/ClearData.tsx). */
export const forgetMoments = (o: { origins?: readonly string[]; since?: number }): Promise<boolean> => change((s) => withoutMoments(s, o));

const pageOf = (t: Tab, all: MomentStore, own: Readonly<Record<string, MomentStore>>): MomentPage | undefined => { const key = momentPageKey(t.url); return key ? (t.private ? own[t.id] : all)?.[key] : undefined; };
/** The moments of the page a tab shows now, in the order of the video. */
export const momentsOf = (t: Tab): readonly Moment[] => pageOf(t, kept.value, secret.value)?.items ?? [];

/** Change the moments of a tab's page: in memory for a private tab, else in the store. */
async function edit(t: Tab, fn: (items: readonly Moment[]) => readonly Moment[]): Promise<boolean> {
  const to = (s: MomentStore) => changeMoments(s, { url: t.url, title: t.title }, Date.now(), fn);
  if (t.private) { secret.value = { ...secret.peek(), [t.id]: bounded(to(secret.peek()[t.id] ?? NO_MOMENTS)) }; return true; }
  const ok = await change(to);
  if (!ok) mini.ui.toastError(SAY.unsaved);
  return ok;
}
export const setNote = (t: Tab, id: string, note: string): Promise<boolean> => edit(t, editMoment(id, { note }));
export const moveMoment = (t: Tab, id: string, at: number): Promise<boolean> => edit(t, editMoment(id, { at: Math.max(0, at) }));
export const removeMoment = (t: Tab, id: string): Promise<boolean> => edit(t, (items) => items.filter((m) => m.id !== id));
export const putBack = (t: Tab, m: Moment): Promise<boolean> => edit(t, (items) => (items.some((x) => x.id === m.id) ? items : [...items, m]));

// ---------------------------------------------------------------- keeping one

/** The moment kept last, so the rail shows it and gives its line the keyboard. */
export const justKept = signal<{ id: string; n: number } | null>(null);
let presses = 0;
const READ_MS = 2500;
const inTime = <T>(p: Promise<T>, ms = READ_MS): Promise<T | null> => new Promise((done) => {
  const timer = setTimeout(() => done(null), ms);
  p.then((v) => { clearTimeout(timer); done(v); }, () => { clearTimeout(timer); done(null); });
});
const askPlayer = async (tabId: string): Promise<MomentRead | null> => readMomentAnswer(await inTime(evalIn<unknown>(tabId, momentScript())));

/** Note where the page's player is. The video goes on. Says a plain line when there is nothing to note. */
export async function keep(tabId: string): Promise<boolean> {
  const t = tabOf(tabId);
  if (!momentsOn.peek() || !mayKeepMoments(t)) return false;
  const url = t.url, [read] = await Promise.all([askPlayer(tabId), t.private ? undefined : loadMoments()]);
  const now = tabOf(tabId);
  // The page moved on while it answered: the time belongs to the page before.
  if (!now || !momentsOn.peek() || !mayKeepMoments(now) || momentPageKey(now.url) !== momentPageKey(url)) return false;
  const no = !read ? SAY.unread : !read.found ? SAY.none : read.live ? SAY.live : null;
  if (!read || no) { quietToast(no ?? SAY.unread); return false; }
  let id = uid("mo");
  const there = momentAt(momentsOf(now), read.at);
  if (there) id = there.id;
  else if (!(await edit(now, (items) => [...items, { id, at: Math.floor(read.at), made: Date.now(), ...(read.said ? { said: read.said } : {}) }]))) return false;
  momentsRail.value = tabId;
  justKept.value = { id, n: ++presses };
  if (!there && !read.said) void addWords(now, id, read.at);
  return true;
}

/** The captions of the video in a tab, read once for a page. In memory only, and one page's at a time. */
let captions: { page: string; cues: Promise<readonly Cue[]> } | null = null;
/** The captions a page lists for its video, when it lists any and the page itself can load them (core/scripts.ts). */
async function readCaptions(tabId: string): Promise<readonly Cue[]> {
  const info = await inTime(evalIn<{ state?: string; spoken?: string | null; tracks?: CaptionTrack[] }>(tabId, captionTracksScript));
  const track = info?.state === "ok" ? pickTrack(info.tracks ?? [], null, info.spoken) : null;
  if (!track) return [];
  const key = `__miniCaptions_${crypto.randomUUID()}`;
  if ((await inTime(evalIn<boolean>(tabId, transcriptScript(key, track.src)))) !== true) return [];
  for (let i = 0; i < 28; i++) {
    await new Promise((r) => setTimeout(r, 250));
    const got = await inTime(evalIn<"pending" | { ok: boolean; body?: string } | null>(tabId, takeTranscriptScript(key)));
    if (got !== "pending") return got?.ok && typeof got.body === "string" ? parseCaptions(got.body) : [];
  }
  return [];
}
/** What is being said at a moment, when the page shows no captions but has them. The row is there already; its words come after. */
async function addWords(t: Tab, id: string, at: number): Promise<void> {
  const page = `${t.id}\n${momentPageKey(t.url)}`;
  if (captions?.page !== page) captions = { page, cues: readCaptions(t.id).catch(() => []) };
  const mine = captions, cues = await mine.cues;
  if (!cues.length && captions === mine) captions = null; // it may have them later
  const said = saidAround(cues, at), now = tabOf(t.id);
  if (said && now && momentsOn.peek() && `${now.id}\n${momentPageKey(now.url)}` === page && momentsOf(now).some((m) => m.id === id && !m.said)) await edit(now, editMoment(id, { said }));
}

