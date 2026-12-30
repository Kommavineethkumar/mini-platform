// Controls for what's playing (Labs, `labsPlayer`, off by default; docs/design/player.md), the Browser's half. The shell's top bar
// shows what plays in a tab that is not in front. It asks this view with `sidebar.action {action: "player:…"}`, its own question, as
// for live cards: it is no action of the app, so agents and other apps can't ask it. Nothing here runs a timer that reads pages:
// a page is read when the shell asks, and only a page that is known to sound, or that stopped less than a minute ago.
//
// What is read stays in memory and goes with the tab, its load or the switch. A private or an Agent tab is never read for more than
// "does it sound", which the sidebar's mark asks already, and its answer carries nothing else.
import { computed, effect } from "@preact/signals";
import type { Tab } from "./core/types";
import { audibleScript } from "./core/scripts";
import { playerScript, type PlayerDo } from "./core/playerScript";
import { HOLD_MAX_MS, LINGER_MS, REST_MS, clock, continueAt, mayChangeSpeed, readPlayer, stepLife, type Life, type PlayerItem, type PlayerRead, type Spot } from "./core/player";
import { SYSTEM } from "./engines/model";
import { mini } from "./mini";
import { MediaError, controlTabMedia } from "./media";
import { audible, authoritativeAudio, mediaPaused, noteSound } from "./pageAudio";
import { answersScripts, engineOfTab, evalIn, pages, pollAudible, setTabMuted, visible } from "./pages";
import { restUntil } from "./playerGate";
import { activeTab, settings, tabs } from "./state";

/** At most this many tabs are read and shown at once; a page that does not answer in time keeps what it said last. */
export const MAX_PLAYERS = 8;
const READ_MS = 1100;
/** A page gets this long to take a change before it is asked how it stands. */
export const SETTLE_MS = 450;
const NEAR_S = 6;

interface Track { load: string; life: Life; read?: PlayerRead; continueAt?: number }
const tracks = new Map<string, Track>();
const spots = new Map<string, Spot>();
/** Paused for the person's voice: the load it was paused on, and when. */
const held = new Map<string, { load: string; at: number }>();
let playerVisit = 0;
const currentVisit = (visit: number): boolean => visit === playerVisit && settings.peek().labsPlayer === true;

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
const tabOf = (id: string): Tab | undefined => tabs.peek().tabs.find((t) => t.id === id);
const loadOf = (id: string): string | undefined => { const p = pages.peek()[id]; return p?.wvId ? `${p.wvId}\u0000${p.loadStart ?? 0}` : undefined; };
const plainTab = (t: Tab) => !t.private && !t.agent;

async function inTime<T>(p: Promise<T>): Promise<T | undefined> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try { return await Promise.race([p, new Promise<undefined>((r) => { timer = setTimeout(() => r(undefined), READ_MS); })]); }
  catch { return undefined; } finally { clearTimeout(timer); }
}

/** Picture in picture opens a window of the engine's own: only the built-in engine draws one on the person's screen. On Windows its
 *  scripts run without the press the engine wants, so it refuses every time and is not offered. */
function pipHere(id: string): boolean {
  const engine = engineOfTab(id);
  return (!engine || engine === SYSTEM) && pages.peek()[id]?.adapter === "native" && !/Windows/i.test(globalThis.navigator?.userAgent ?? "");
}

const forget = (id: string) => { tracks.delete(id); held.delete(id); restUntil(id, undefined); };

/** Read one tab and move its player on. Nothing is kept when the tab, its view or its load changed while the page answered. */
async function look(id: string, now = Date.now()): Promise<Track | undefined> {
  const visit = playerVisit;
  if (!currentVisit(visit)) return undefined;
  const t = tabOf(id), page = pages.peek()[id], load = loadOf(id);
  if (!t || t.sleeping || !page?.wvId || !load) { forget(id); return undefined; }
  const before = tracks.get(id);
  if (before && before.load !== load) forget(id);
  let read: PlayerRead | undefined, heard: boolean, answered = true;
  const native = authoritativeAudio.has(page.wvId);
  if (!plainTab(t)) {
    const on = native || !answersScripts(id) ? undefined : await inTime(evalIn<unknown>(id, audibleScript));
    if (!currentVisit(visit) || loadOf(id) !== load) return undefined;
    if (typeof on === "boolean") noteSound(id, on, tabOf(id)?.muted);
    heard = audible.peek().has(id);
  } else {
    const raw = answersScripts(id) ? await inTime(evalIn<unknown>(id, playerScript({ do: "read" }))) : undefined;
    const still = tabOf(id);
    if (!currentVisit(visit) || loadOf(id) !== load || !still || !plainTab(still)) return undefined;
    const got = readPlayer(raw);
    answered = !!got;
    read = got ?? tracks.get(id)?.read;
    if (got && !native) noteSound(id, got.on && got.sound, still.muted);
    // A tab the person muted still plays, though nobody hears it: it stays, so it can be unmuted here.
    heard = got ? (got.on && (got.sound || !!still.muted)) || (native && audible.peek().has(id)) : audible.peek().has(id);
  }
  const was = tracks.get(id);
  // Paused from the sidebar before this view was ever asked about it: it can go on from here too.
  const from = was?.life ?? (!heard && mediaPaused.peek().has(id) ? { since: now, shown: true } : undefined);
  const life = stepLife(from, heard, now, held.has(id));
  if (heard) held.delete(id);
  if (!life || (read?.ended && life.pausedAt !== undefined && now - life.pausedAt >= REST_MS)) { forget(id); return undefined; }
  const track: Track = { load, life, read, continueAt: was?.continueAt };
  tracks.set(id, track);
  restUntil(id, life.pausedAt === undefined ? undefined : held.has(id) ? now + HOLD_MAX_MS : life.pausedAt + LINGER_MS);
  if (answered && read && plainTab(t)) remember(t, track);
  return track;
}

let offered: { id: string; label: string } | undefined;

/** Keep where a long thing is, and offer to go on from there once when its page starts again from near the beginning. */
function remember(t: Tab, track: Track): void {
  const r = track.read;
  if (!r?.seek || r.at === undefined || r.length === undefined) return;
  const now: Spot = { url: t.url, at: r.at, length: r.length, load: track.load };
  const go = continueAt(spots.get(t.id), now);
  spots.delete(t.id);
  spots.set(t.id, now);
  while (spots.size > 50) { const first = spots.keys().next().value; if (first === undefined) break; spots.delete(first); }
  if (go === undefined) { if (track.continueAt !== undefined && r.at >= track.continueAt) track.continueAt = undefined; return; }
  track.continueAt = go;
  // In front of the person the page itself is the player, so the offer is there; elsewhere it is in the top bar's.
  if (visible.peek() && activeTab.peek()?.id === t.id) {
    // Mini's own notice, not the Browser's: it is drawn over the page.
    offered = { id: t.id, label: `Continue at ${clock(go)}` };
    mini.ui.toast("The page started over.", offered.label);
  }
}

function itemOf(id: string, plain: boolean): PlayerItem | undefined {
  const t = tabOf(id), k = tracks.get(id);
  if (!t || !k?.life.shown || k.life.closed) return undefined;
  const { life, read: r } = k, playing = life.pausedAt === undefined;
  const base = { id, playing, since: life.since, ...(playing ? {} : { pausedAt: life.pausedAt }), ...(t.muted ? { muted: true } : {}), ...(held.has(id) ? { held: true } : {}) };
  if (t.agent) return { ...base, kind: "agent" };
  if (t.private) return { ...base, kind: "private", reach: true };
  const reach = r?.reach === true;
  if (plain) return { ...base, kind: "plain", ...(reach ? { reach } : {}) };
  return {
    ...base, kind: "page", ...(reach ? { reach } : {}),
    ...(r?.title ? { title: r.title } : {}), ...(r?.by ? { by: r.by } : {}),
    ...(r?.length !== undefined ? { at: r.at, length: r.length, seek: r.seek } : {}),
    ...(r && mayChangeSpeed(r) ? { speed: true, rate: r.rate } : {}),
    ...(r?.pip && pipHere(id) ? { pip: r.pip } : {}),
    ...(k.continueAt !== undefined ? { continueAt: k.continueAt } : {}),
  };
}

const wanted = (): string[] => {
  const p = pages.peek();
  const ids = new Set([...audible.peek(), ...mediaPaused.peek(), ...tracks.keys()].filter((id) => !!p[id]?.wvId || tracks.has(id)));
  return [...ids].slice(0, MAX_PLAYERS * 2);
};

/** What plays, or stopped a moment ago, in the pages this view runs. `plain`: someone else can see the screen, so no page is named. */
export async function listPlayers(plain: boolean): Promise<PlayerItem[]> {
  startPlayer();
  const visit = playerVisit;
  await Promise.all(wanted().map((id) => look(id)));
  if (!currentVisit(visit)) return [];
  return [...tracks.keys()].flatMap((id) => itemOf(id, plain) ?? []).slice(0, MAX_PLAYERS);
}

export type PlayerAct = "pause" | "play" | "seek" | "skip" | "rate" | "pip" | "unpip" | "mute" | "unmute" | "close" | "continue";
const ACTS: ReadonlySet<unknown> = new Set<PlayerAct>(["pause", "play", "seek", "skip", "rate", "pip", "unpip", "mute", "unmute", "close", "continue"]);
/** What is left for a tab whose page is never read. */
const FOR_PRIVATE: ReadonlySet<PlayerAct> = new Set(["pause", "play", "close"]);
const FOR_AGENT: ReadonlySet<PlayerAct> = new Set(["mute", "unmute", "close"]);

const REFUSED = {
  gone: "That tab isn't playing any more.",
  reach: "Mini can't reach this page's player. You can mute the tab or go to it.",
  seek: "This page didn't let Mini move to another place.",
  rate: "This page keeps its own speed.",
  pip: "This page didn't open picture in picture.",
} as const;

/** Change something in the page, let it settle, and look again: some sites put back what they were set to. */
async function change(id: string, op: PlayerDo): Promise<{ first: PlayerRead; after: PlayerRead } | null> {
  const load = loadOf(id);
  if (!load || !answersScripts(id)) return null;
  const first = readPlayer(await inTime(evalIn<unknown>(id, playerScript(op))));
  if (!first) return null;
  await sleep(SETTLE_MS);
  if (loadOf(id) !== load) return null;
  const after = readPlayer(await inTime(evalIn<unknown>(id, playerScript({ do: "read" }))));
  return after && { first, after };
}

/** Do one thing for the person. Answers a plain sentence when the page didn't take it. */
async function perform(id: string, what: PlayerAct, to: number): Promise<string | undefined> {
  const t = tabOf(id), k = tracks.get(id);
  if (!t || !k) return REFUSED.gone;
  if ((t.private && !FOR_PRIVATE.has(what)) || (t.agent && !FOR_AGENT.has(what))) return REFUSED.gone;
  switch (what) {
    case "close": k.life = { ...k.life, closed: true }; held.delete(id); return undefined;
    case "mute": case "unmute": await setTabMuted(id, what === "mute"); return undefined;
    case "pause": case "play":
      held.delete(id);
      try { await controlTabMedia(id, what, evalIn, !!t.muted && !t.private); return undefined; }
      catch (e) { return e instanceof MediaError ? e.message : REFUSED.reach; }
    case "seek": case "skip": case "continue": {
      const goal = what === "continue" ? k.continueAt : to;
      k.continueAt = undefined;
      if (goal === undefined || !k.read?.seek) return REFUSED.seek;
      const c = await change(id, { do: what === "skip" ? "skip" : "seek", to: goal });
      if (c?.first.from === undefined || c.first.length === undefined || c.after.at === undefined) return REFUSED.seek;
      const want = Math.min(Math.max(0, what === "skip" ? c.first.from + goal : goal), c.first.length);
      // A page may land on the nearest place it can (a key frame), and goes on playing meanwhile.
      return Math.abs(c.after.at - want) > NEAR_S ? REFUSED.seek : undefined;
    }
    case "rate": {
      const r = (await change(id, { do: "rate", to }))?.after;
      return r?.rate === undefined || Math.abs(r.rate - to) > 0.01 ? REFUSED.rate : undefined;
    }
    case "pip": case "unpip": {
      if (!pipHere(id)) return REFUSED.pip;
      const r = (await change(id, { do: what }))?.after;
      return what === "pip" && r?.pip !== "on" ? REFUSED.pip : undefined;
    }
  }
}

export async function act(id: string, what: PlayerAct, to = 0): Promise<string | undefined> {
  if (!settings.peek().labsPlayer) return REFUSED.gone;
  const note = await perform(id, what, to);
  if (what !== "close") await look(id);
  return note;
}

/** Pause everything that plays here and can be paused: never an Agent's page, which is at work. */
async function pauseAll(): Promise<string | undefined> {
  const ids = [...tracks].filter(([id, k]) => k.life.shown && k.life.pausedAt === undefined && !tabOf(id)?.agent).map(([id]) => id);
  const notes = await Promise.all(ids.map((id) => act(id, "pause")));
  const left = notes.filter(Boolean).length;
  return !left ? undefined : left === 1 && ids.length === 1 ? notes.find(Boolean) : `Couldn't pause ${left} of ${ids.length} tabs.`;
}

/**
 * The person talks to Voice, or a mini app has the microphone: what plays waits, and goes on after. Only something with an end is
 * paused, so a call or a live stream in a tab never is. What the person started or paused themselves meanwhile is left alone.
 */
export async function holdForVoice(on: boolean): Promise<void> {
  if (on) {
    await Promise.all(wanted().map((id) => look(id)));
    await Promise.all([...tracks].map(async ([id, k]) => {
      const t = tabOf(id);
      if (!t || !plainTab(t) || t.muted || k.life.pausedAt !== undefined || !k.read?.on || k.read.length === undefined || k.read.pip === "on") return;
      try { await controlTabMedia(id, "pause"); } catch { return; }
      if (loadOf(id) === k.load) { held.set(id, { load: k.load, at: Date.now() }); k.life = { ...k.life, shown: true }; await look(id); }
    }));
    return;
  }
  const back = [...held];
  await Promise.all(back.map(async ([id, h]) => {
    if (loadOf(id) !== h.load || !mediaPaused.peek().has(id) || Date.now() - h.at > HOLD_MAX_MS) { held.delete(id); return; }
    try { await controlTabMedia(id, "play"); } catch { /* it stays paused, with its Play */ }
    held.delete(id);
    await look(id);
  }));
}

/** Whether the page in front can put its video in a picture in picture window now, for the page menu. */
export async function pipOffer(id: string): Promise<"can" | "on" | undefined> {
  const t = tabOf(id), load = loadOf(id);
  if (!settings.peek().labsPlayer || !t || !plainTab(t) || !load || !pipHere(id) || !answersScripts(id)) return undefined;
  const r = readPlayer(await inTime(evalIn<unknown>(id, playerScript({ do: "read" }))));
  return loadOf(id) === load && r && (r.on || r.pip === "on") ? r.pip : undefined;
}
/** The page menu's press. Says a plain sentence when the page refuses. */
export async function togglePip(id: string, on: boolean): Promise<void> {
  if (!pipHere(id)) return;
  const r = (await change(id, { do: on ? "pip" : "unpip" }))?.after;
  if (on && r?.pip !== "on") mini.ui.toastError(REFUSED.pip);
}

/** The shell's question or press (`player:…`). Every field is checked: it comes over the same bridge as an app's commands. */
export async function playerWord(action: string, a: Record<string, unknown>): Promise<Record<string, unknown>> {
  if (!settings.peek().labsPlayer) return { players: null };
  const plain = a.plain !== false;
  let note: string | undefined;
  if (action === "player:hold") await holdForVoice(a.on === true);
  else if (action === "player:pauseAll") note = await pauseAll();
  else if (action === "player:do") {
    if (typeof a.id !== "string" || !ACTS.has(a.do)) return { players: null };
    const to = typeof a.to === "number" && Number.isFinite(a.to) ? a.to : 0;
    note = await act(a.id, a.do as PlayerAct, to);
  } else if (action !== "player:list") return { players: null };
  return { players: action === "player:list" ? await listPlayers(plain) : [...tracks.keys()].flatMap((id) => itemOf(id, plain) ?? []).slice(0, MAX_PLAYERS), ...(note ? { note } : {}) };
}

const AGAIN_MS = [1_500, 4_000, 9_000];
const LEFT_MS = [4_000, 10_000, 20_000, 35_000];
/** Whether a tab that was silent began to sound, on an engine that doesn't say so itself. */
async function begun(id: string): Promise<void> {
  const load = loadOf(id), wvId = pages.peek()[id]?.wvId;
  if (!load || !wvId || authoritativeAudio.has(wvId) || audible.peek().has(id) || !answersScripts(id)) return;
  const on = await inTime(evalIn<unknown>(id, audibleScript));
  if (on === true && loadOf(id) === load) noteSound(id, true, tabOf(id)?.muted);
}

let stop: (() => void) | undefined;
/**
 * Runs while the switch is on. Built-in engines tell nothing about sound by themselves, and the check that asks them stops while the
 * Browser is behind another app: so they are asked once more as the person leaves, and the page they left a few times after. The switch going off, a closed tab and a changed
 * workspace take away what was kept.
 */
export function startPlayer(): void {
  if (stop) return;
  const shown = computed(() => visible.value);
  const ids = computed(() => new Set(tabs.value.tabs.map((t) => t.id)));
  const again = computed(() => {
    const t = activeTab.value, p = t && pages.value[t.id];
    return t && p?.wvId && !p.loading && spots.has(t.id) && spots.get(t.id)?.load !== `${p.wvId}\u0000${p.loadStart ?? 0}` ? t.id : undefined;
  });
  let was = shown.peek();
  const offs = [
    effect(() => {
      if (settings.value.labsPlayer) return;
      playerVisit++;
      queueMicrotask(() => { if (!settings.peek().labsPlayer) resetPlayer(); });
    }),
    effect(() => {
      const now = shown.value, left = was && !now;
      was = now;
      if (!left) return;
      void pollAudible();
      // The page the person just left may only now begin (a slow player, an advert before it): that one tab is asked a few times more.
      const front = activeTab.peek()?.id;
      const timers = front ? LEFT_MS.map((ms) => setTimeout(() => void begun(front), ms)) : [];
      return () => { for (const t of timers) clearTimeout(t); };
    }),
    // A long thing whose page loaded again, in front: looked at soon, so "Continue at" comes while the person is still at the start.
    effect(() => {
      const id = again.value;
      if (!id) return;
      const timers = AGAIN_MS.map((ms) => setTimeout(() => void look(id), ms));
      return () => { for (const t of timers) clearTimeout(t); };
    }),
    effect(() => { const open = ids.value; for (const m of [tracks, spots, held]) for (const id of [...m.keys()]) if (!open.has(id)) { m.delete(id); restUntil(id, undefined); } }),
  ];
  const offCommand = mini.on("command", (cmd: { name: string; args?: unknown }) => {
    if (cmd?.name !== "toast.action" || !offered || (cmd.args as { action?: unknown } | undefined)?.action !== offered.label) return;
    const { id } = offered;
    offered = undefined;
    void act(id, "continue").then((note) => { if (note) mini.ui.toastError(note); });
  });
  stop = () => { offCommand(); offered = undefined; for (const off of offs) off(); };
}
export function resetPlayer(): void { playerVisit++; stop?.(); stop = undefined; for (const id of tracks.keys()) restUntil(id, undefined); tracks.clear(); spots.clear(); held.clear(); }
