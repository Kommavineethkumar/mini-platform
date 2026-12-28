// "Who is here" (docs/design/collaboration-framework.md): this window tells the team place in front what the person has open, keeps
// who else is there and where, and follows one of them on request. All the rules are in peopleHereLogic.ts.
//
// Sending never fails out loud: a heartbeat that does not arrive is followed by the next one, and a Portal that refuses the room is
// left alone until the person goes somewhere else or comes back to the window.
import { batch, computed, effect, signal, untracked, type ReadonlySignal } from "@preact/signals";
import { COLLAB_LIMITS, type CollabScope, type MiniEvent } from "@mini/types";
import { HostError, api } from "../api/client";
import { announce } from "./announce";
import { lockedNow } from "./audience";
import { appCollabMode, scopeFor } from "./collabScope";
import { beatCoreRoom } from "./coreRooms";
import { teammatesOnline } from "./inbox";
import type { PresenceEvent } from "./inboxLogic";
import { innerIdOf, isOtherItem } from "./otherWorkspaceModel";
import { PREVIEW } from "./packPreview";
import { ALONE_MAX, applyPeople, followFront, followNext, followSays, idleWait, liveOf, peopleIn, prunePeople, reachedIn, refOf, shownAs, startFollowing, wasLed, type Following, type Front, type Live, type PeopleBook, type Person } from "./peopleHereLogic";
import { mayName, wireOpenRecords } from "./openRecords";
import { openShared, sharedViews } from "./sharedItems";
import { __resetEarlyPeopleForTests, tapPeople } from "./earlyPeople";
import { appById, connection, contexts, eventTaps, failToast, focused, readSetting } from "./store";
import { visibleInterval } from "./visibleInterval";
import { ALONE_MS, aloneFrom, followersIn, type Follower } from "./withYouLogic";

/** The list is open, from the faces in the top bar or from the command bar. */
export const peopleOpen = signal(false);
export const openPeopleHere = (): void => { peopleOpen.value = true; };

// ------------------------------------------------------------------ "Show teammates what I have open"

export const SHOW_OPEN_KEY = "privacy.showOpenToTeam";
/** Null until the settings were read: nothing is shown to anyone before the person's choice is known. */
export const showOpen = signal<boolean | null>(null);
let settingReads = 0;

export async function loadShowOpen(): Promise<void> {
  const read = ++settingReads;
  const settings = await api.coreSettings().catch(() => null);
  if (settings && read === settingReads) showOpen.value = readSetting<unknown>(settings, SHOW_OPEN_KEY, true) !== false;
}
/** Off holds from the next heartbeat, before the save returns. */
export function setShowOpen(on: boolean): void {
  const before = showOpen.peek();
  settingReads++;
  showOpen.value = on;
  api.saveCoreSettings({ [SHOW_OPEN_KEY]: on }).catch((e) => { showOpen.value = before; failToast(e); });
}

// ------------------------------------------------------------------ who is here

const book = signal<PeopleBook>(new Map());
const now = signal(Date.now());
const appOf = (id: string) => { const a = appById.value.get(id); return a && { enabled: a.enabled, name: a.manifest.name }; };

/**
 * A list made again with every heartbeat, given on only when it says something else (`says`): 25 people send 75 a minute, and
 * whatever shows them would be drawn as often.
 */
function steady<T>(of: () => T, says: (v: T) => string): ReadonlySignal<T> {
  let was: { v: T; said: string } | undefined;
  return computed(() => {
    const v = of(), said = says(v);
    if (was?.said !== said) was = { v, said };
    return was.v;
  });
}

const named = (p: Person): Person => { if (!p.item || !p.app || mayName(p.app.id, p.item.key)) return p; const { item: _, ...rest } = p; return rest; };
/** Teammates in the team place in front, with what they have open. */
export const peopleHere = steady<Person[]>(() => peopleIn(book.value, contexts.value?.active, Math.max(now.value, latest(book.value)), appOf, teammatesOnline.value).map(named), shownAs);
/** Of them, the ones heard from in exactly this place (`reachedIn`). */
export const peopleReached = steady<ReadonlySet<string>>(() => reachedIn(book.value, contexts.value?.active, Math.max(now.value, latest(book.value))), (ids) => JSON.stringify([...ids].sort()));
export const myId = computed(() => { const at = contexts.value?.active; return contexts.value?.accounts.find((a) => a.id === at?.account)?.user.id; });
/** Who follows this person now, and who asked them to go on alone (state/withYou.ts). */
export const followersHere = steady<readonly Follower[]>(() => followersIn(book.value, contexts.value?.active, Math.max(now.value, latest(book.value)), myId.value), JSON.stringify);
export const leftAloneBy = steady<readonly Follower[]>(() => aloneFrom(book.value, contexts.value?.active, Math.max(now.value, latest(book.value)), myId.value), JSON.stringify);
/** The clock ticks every 15 s, and an entry can be newer than that. */
const latest = (b: PeopleBook): number => { let at = 0; for (const s of b.values()) at = Math.max(at, s.seenAt); return at; };

// ------------------------------------------------------------------ what this window has in front

const windowShown = signal(false);
/** The pane in front and the shared item it shows. A pane of another workspace has its view under an id of its own. */
const paneInFront = computed(() => {
  const f = focused.value;
  if (!f) return null;
  return { pane: f.id, appId: f.appId, view: sharedViews.value.get(isOtherItem(f) ? innerIdOf(f.id) : f.id) };
});
const frontOf = (p: typeof paneInFront.value): Front | null => p && { pane: p.pane, appId: p.view?.appId ?? p.appId, key: p.view?.key ?? null };

/** This window in the room. Each window is one: a person shows the one they used last. */
const session = `shell_${Math.random().toString(36).slice(2, 12)}${Date.now().toString(36)}`;
const CHANGE_MS = 1000;
/** After this many changes told in `SPAN_MS` the next ones wait longer: an app that changes its title every second must not make a
 *  heartbeat a second for everybody. */
const QUICK_MAX = 6, SPAN_MS = 20_000, SLOW_MS = 5000;
let quick: number[] = [];
let since = Date.now();
let place = "";
/** Where the last heartbeat went, whether it named anything, and what it said. */
let sent: { scope: CollabScope; named: boolean; said: string } | null = null;
/** The scope whose Portal refused the room. */
const refused = signal<string | null>(null);
let changeTimer: ReturnType<typeof setTimeout> | undefined;

const team = (s: CollabScope | null | undefined): CollabScope | null => (s && s.kind !== "personal" && s.account && s.orgId ? s : null);

/** The active place with teammates in it, while its Portal takes this window's heartbeats. */
export const peopleScope = computed<CollabScope | null>(() => { const s = team(scopeFor(contexts.value)); return s && s.key !== refused.value ? s : null; });
/** The shared item in front, when it is one of the active place's: the one a teammate can be asked to (state/joinMe.ts). */
export const itemInFront = computed(() => { const v = paneInFront.value?.view; return v && v.scope.key === peopleScope.value?.key ? v : null; });

/** Whether the Portal of this place can be told anything now, as far as this window knows. */
const inReach = (s: CollabScope): boolean => {
  const at = contexts.value?.accounts.find((a) => a.id === s.account);
  return connection.value === "online" && at?.status !== "offline" && at?.status !== "signed_out";
};

/** What Mini says in `live` beside where the person is: asks and answers (state/joinMe.ts), for one scope only. Said even when the choice above is off, because the person said it. */
let extras: (scopeKey: string) => Record<string, unknown> | null = () => null;
export function setBeatExtras(of: typeof extras | null): void { extras = of ?? (() => null); }

/** Whom the person asked to follow them no longer, and until when that stands. */
let alone: { ids: readonly string[]; until: number } = { ids: [], until: 0 };
/** Tell these teammates' Minis to stop following. They may follow again after a minute. */
export function goOnAlone(ids: readonly string[]): void {
  const at = Date.now();
  alone = { ids: [...new Set([...ids, ...(at < alone.until ? alone.ids : [])])].slice(0, ALONE_MAX), until: at + ALONE_MS };
  void send();
}

/** The heartbeat as it would be sent now, or null when this window says nothing: hidden, locked, or in nobody's company. */
function beatNow(): { scope: CollabScope; live?: Live & Record<string, unknown> } | null {
  if (!windowShown.value || lockedNow.value) return null;
  const f = paneInFront.value;
  const scope = team(f?.view?.scope ?? scopeFor(contexts.value));
  if (!scope) return null;
  // Off, or not known yet: online, and nothing else.
  // Following someone is told to them in any case, as is asking to go on alone: the person did it.
  const here = scope.key === peopleScope.value?.key, lead = here ? following.value?.id : undefined, left = here && Date.now() < alone.until ? alone.ids : [];
  const news = { ...extras(scope.key), ...(lead ? { with: lead } : {}), ...(left.length ? { alone: left } : {}) }, more = Object.keys(news).length ? news : null;
  if (showOpen.value !== true) return { scope, ...(more ? { live: { v: 1, since: 0, ...more } } : {}) };
  return {
    scope,
    live: { ...liveOf({
      app: f ? appById.value.get(f.appId) : undefined, ...(f?.view ? { item: f.view } : {}),
      personalCopy: !!f && appCollabMode.value[f.appId] === "personal", since, followed: wasLed(following.value, frontOf(f)),
    }), ...more },
  };
}

/** Send the heartbeat now. False when it did not reach the Portal, or there was none to send. */
async function send(): Promise<boolean> {
  clearTimeout(changeTimer); changeTimer = undefined;
  const beat = untracked(beatNow);
  if (sent && sent.scope.key !== beat?.scope.key) leave();
  if (!beat || beat.scope.key === refused.peek() || !untracked(() => inReach(beat.scope))) return false;
  sent = { scope: beat.scope, named: !!beat.live?.app, said: JSON.stringify(beat.live ?? null) };
  try {
    await beatCoreRoom(beat.scope, "people", { session, ...(beat.live ? { live: { ...beat.live } } : {}) });
    return true;
  } catch (e) {
    // The Portal is older, or this person may not: asking again every 20 s would change nothing.
    // The others here say nothing about the room: signed in again soon, too slow, too long this once, too many at once.
    if (e instanceof HostError && e.status >= 400 && e.status < 500 && ![401, 408, 413, 429].includes(e.status)) {
      if (sent?.scope.key === beat.scope.key) sent = null;
      refused.value = beat.scope.key;
    }
    return false;
  }
}
export const sendBeatNow = send;

/** Says goodbye to the place this window was last seen in. `last`: the page is going away. */
function leave(last = false): void {
  clearTimeout(changeTimer); changeTimer = undefined;
  const was = sent;
  sent = null;
  if (was) void beatCoreRoom(was.scope, "people", { session, bye: true }, last).catch(() => {});
}

/** Something about this window changed: tell the team within a second, or at once when it leaves or stops naming something. */
function changed(): void {
  const f = paneInFront.value;
  const beat = beatNow();
  const at = f ? JSON.stringify([f.pane, f.appId, f.view?.key]) : "";
  // Coming somewhere by hand is news; being brought there by following is not.
  if (at !== place) { place = at; if (!wasLed(following.value, frontOf(f))) since = Date.now(); }
  if (refused.peek() && beat?.scope.key !== refused.peek()) refused.value = null;
  if (!beat) { leave(); return; }
  // Out of reach: nothing is sent, and where the person is goes out again once somebody can be told.
  if (!inReach(beat.scope)) { clearTimeout(changeTimer); changeTimer = undefined; sent = null; return; }
  if (sent && (sent.scope.key !== beat.scope.key || (sent.named && !beat.live?.app))) { void send(); return; }
  if (sent?.said === JSON.stringify(beat.live ?? null)) return;
  if (changeTimer !== undefined) return;
  const nowAt = Date.now();
  quick = quick.filter((t) => nowAt - t < SPAN_MS);
  changeTimer = setTimeout(() => { quick.push(Date.now()); void send(); }, quick.length < QUICK_MAX ? CHANGE_MS : SLOW_MS);
}

// ------------------------------------------------------------------ following

/** Whom this window follows, if anyone. */
export const following = signal<Following | null>(null);
/** The followed teammate as they are now. */
export const followedPerson = computed(() => { const f = following.value; return f ? peopleHere.value.find((p) => p.id === f.id) ?? null : null; });

let lastInputAt = 0, lastTalkAt = 0;
/** The item it is waiting to open, and since when. */
let waiting = { ref: "", since: 0 };
let idleTimer: ReturnType<typeof setTimeout> | undefined;
let said = "";
const say = (text: string) => announce(text, { key: "people-follow" });

/** Go to what a teammate has open. False when it does not open here. */
export function goToPerson(p: Person): boolean {
  stopFollowing();
  return !!p.app && !!p.item && openShared(p.app.id, p.item.key, p.item.viewId) !== null;
}

export function follow(p: Person): void {
  if (following.peek()?.id === p.id) return;
  said = followSays(p);
  following.value = startFollowing(p, frontOf(paneInFront.peek()));
  say(`Following ${p.name}. ${said}`);
  // Asked for just now, so this first step waits for nothing.
  catchUp(true);
}

export function stopFollowing(why?: string): void {
  const f = following.peek();
  if (!f) return;
  clearTimeout(idleTimer); idleTimer = undefined;
  following.value = null;
  say(why ?? `You stopped following ${f.name}.`);
}

/** Bring this window to where the followed teammate is, once the person here is not in the middle of something. */
function catchUp(atOnce = false): void {
  clearTimeout(idleTimer); idleTimer = undefined;
  const f = following.peek(), p = followedPerson.peek();
  if (!f || !p?.app || !p.item) return;
  const app = p.app, item = p.item, front = frontOf(paneInFront.peek());
  const next = followNext(f, p, front);
  if (next === "stay") return;
  if (next === "here") { following.value = { ...f, seen: refOf(p), key: item.key, landed: true, jumped: false }; return; }
  const ref = refOf(p) ?? "", at = Date.now();
  if (waiting.ref !== ref) waiting = { ref, since: at };
  const talk = at - waiting.since < FRAME_TALK_MS ? lastTalkAt : 0;
  const wait = atOnce ? 0 : idleWait(Math.max(lastInputAt, talk), at);
  if (wait > 0) { idleTimer = setTimeout(() => catchUp(), wait); return; }
  waiting = { ref: "", since: 0 };
  // One batch: whoever watches the pane in front learns in the same moment that following brought it there.
  batch(() => {
    const pane = openShared(app.id, item.key, item.viewId);
    following.value = pane ? { ...f, seen: refOf(p), pane, key: item.key, landed: false, jumped: true } : { ...f, seen: refOf(p) };
  });
}

/** The person typed or pressed in Mini's own window. */
const onInput = () => { lastInputAt = Date.now(); };
/** Focus went into an app's frame, which takes a press. */
const onBlur = () => { if (document.hasFocus()) onInput(); };
/**
 * Keys typed in an app's frame never reach the window, but an app that is being typed in talks to Mini (it saves). So a message from
 * the frame that has the keyboard counts too, for a while: an app that talks all the time must not hold following up for good.
 */
const FRAME_TALK_MS = 12_000;
const onFrameTalk = (e: MessageEvent) => {
  const el = document.activeElement;
  if (el instanceof HTMLIFrameElement && e.source === el.contentWindow) lastTalkAt = Date.now();
};

const INPUT = ["pointerdown", "keydown", "wheel", "touchstart"] as const;
const listen = (on: boolean) => {
  const act = on ? "addEventListener" : "removeEventListener";
  for (const type of INPUT) window[act](type, onInput, { capture: true, passive: true } as AddEventListenerOptions);
  window[act]("blur", onBlur);
  window[act]("message", onFrameTalk as EventListener);
};

/** The active team place, as one string. */
const placeKey = computed(() => { const a = contexts.value?.active; return a ? JSON.stringify([a.account, a.org, a.workspace, a.project]) : ""; });
const orgKey = computed(() => { const a = contexts.value?.active; return a?.account && a.org ? JSON.stringify([a.account, a.org]) : ""; });

function wireFollowing(): (() => void)[] {
  let was = placeKey.peek();
  const active = computed(() => following.value !== null);
  return [
    // Another workspace or project: whoever was followed is not there.
    effect(() => { const at = placeKey.value; if (at !== was) { was = at; untracked(() => stopFollowing()); } }),
    // The pane in front changed: by following, or by hand, which ends it.
    effect(() => {
      const f = following.value, front = frontOf(paneInFront.value);
      if (!f) return;
      const next = followFront(f, front);
      if (next !== f) untracked(() => { if (next) following.value = next; else stopFollowing(); });
    }),
    // They moved, or left.
    effect(() => {
      const f = following.value;
      if (!f) return;
      const p = followedPerson.value;
      untracked(() => {
        if (!p) { stopFollowing(`${f.name} left. You stopped following.`); return; }
        const text = followSays(p);
        if (text !== said) { said = text; say(text); }
        if (idleTimer === undefined) catchUp();
      });
    }),
    effect(() => { if (!active.value) return; listen(true); return () => listen(false); }),
  ];
}

// ------------------------------------------------------------------ wiring

let stops: (() => void)[] | null = null;

/** Start sending and listening. Every shell window with a frame does; safe to call twice. */
export function wirePeopleHere(): void {
  if (stops || PREVIEW || typeof document === "undefined") return;
  const seen = () => { const v = document.visibilityState !== "hidden"; if (v && !windowShown.peek()) refused.value = null; windowShown.value = v; };
  // Back at this window from another one: it is the one the person uses now. (Focus also comes and goes between Mini and its app frames.)
  let away = false;
  const blurred = () => { if (!document.hasFocus()) away = true; };
  const front = () => {
    if (!away) return;
    away = false;
    if (!wasLed(following.peek(), frontOf(paneInFront.peek()))) since = Date.now();
    untracked(changed);
  };
  const gone = () => leave(true);
  const back = (e: PageTransitionEvent) => { if (e.persisted) untracked(changed); };
  const tap = (ev: MiniEvent) => {
    if (ev.type === "settings.changed") {
      const keys = Array.isArray(ev.keys) ? (ev.keys as unknown[]) : [];
      if (!keys.length || keys.some((k) => k === SHOW_OPEN_KEY || k === "privacy")) void loadShowOpen();
    }
    // The Portal was away and may be another version now, or have let this person in.
    else if (ev.type === "portal.resync") refused.value = null;
    else if (ev.type === "portal.collab.presence") { const next = applyPeople(book.peek(), ev as unknown as PresenceEvent, Date.now()); if (next !== book.peek()) book.value = next; }
  };
  now.value = Date.now();
  seen();
  void loadShowOpen();
  tapPeople(tap);
  document.addEventListener("visibilitychange", seen);
  window.addEventListener("blur", blurred);
  window.addEventListener("focus", front);
  window.addEventListener("pagehide", gone);
  window.addEventListener("pageshow", back);
  let org = orgKey.peek();
  stops = [
    effect(changed),
    // Another organisation or account: nobody from the last one is kept. Within one, `peopleIn` shows only the place in front.
    // As Mini opens, the host may say who is here before this window knows where it is: they stay.
    effect(() => { if (orgKey.value !== org) { const known = org; org = orgKey.value; if (known) book.value = new Map(); } }),
    effect(() => { if (!orgKey.value) peopleOpen.value = false; }),
    ...wireFollowing(),
    wireOpenRecords(),
    visibleInterval(() => { if (untracked(beatNow)) void send(); }, COLLAB_LIMITS.presenceMs),
    visibleInterval(() => { now.value = Date.now(); const kept = prunePeople(book.peek(), now.value); if (kept !== book.peek()) book.value = kept; }, 15_000),
    () => { eventTaps.delete(tap); document.removeEventListener("visibilitychange", seen); window.removeEventListener("blur", blurred); window.removeEventListener("focus", front); window.removeEventListener("pagehide", gone); window.removeEventListener("pageshow", back); },
  ];
}

/** Tests: stop, and forget everyone. */
export function __resetPeopleHereForTests(): void {
  for (const stop of stops ?? []) stop();
  stops = null;
  __resetEarlyPeopleForTests();
  clearTimeout(changeTimer); clearTimeout(idleTimer); changeTimer = idleTimer = undefined;
  sent = null; quick = []; refused.value = null; place = ""; said = ""; lastInputAt = 0; lastTalkAt = 0; waiting = { ref: "", since: 0 }; since = Date.now(); alone = { ids: [], until: 0 };
  batch(() => { book.value = new Map(); following.value = null; peopleOpen.value = false; showOpen.value = null; windowShown.value = false; now.value = Date.now(); });
}
