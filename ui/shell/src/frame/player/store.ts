// Controls for what's playing (Labs, the Browser's `labsPlayer`, off; docs/design/player.md): what the top bar knows. It asks the
// open Browser views what plays, only while a tab sounds or something was paused a moment ago, and never while the window is
// hidden, Mini is locked or the bar is not on screen. The answers live in this window's memory: they pass from one frame to
// another and never reach the host, a paired device, the menu bar or another app.
//
// The person's own voice comes first: while Voice listens or speaks, an app is on a call, or one has the microphone through Mini, the Browser is told to let
// what plays wait, and to go on after. Mini knows that from its own activities and switches; nothing is listened to for this.
import { computed, effect, signal, untracked } from "@preact/signals";
import { lockedNow, presenting, shieldFromGlance } from "../../state/audience";
import { screenShared } from "../../state/glanceSafeStore";
import { VOICE_ID } from "../../state/island";
import { activityState } from "../../state/islandActivities";
import { BROWSER_APP } from "../../state/labs";
import { cameBack, askIn, ASK_NEW_MS, orderPlaying, readPlaying, unnamed, type PlayerDo, type Playing } from "../../state/player";
import { playerOn, tabSounds } from "../../state/playerLab";
import { topBarShown } from "../../state/recdoStore";
import { sidebarEntries } from "../../state/sidebar";
import type { SbEntry } from "../../state/sidebarModel";
import { appViewsNow } from "../../state/viewRows";
import { micActive } from "../micRuntime";
import { sidebarCommand, sidebarQueryEach } from "../sidebar/commands";
import { takeover } from "../voice/hostState";

const items = signal<readonly Playing[]>([]);
export const playerOpen = signal(false);
/** The last thing a page did not take, for the open panel. */
export const playerNote = signal("");
/** A press is on its way: nothing else is asked until it is answered. */
const busy = signal(false);

export const rowOf = (id: string): SbEntry | undefined => sidebarEntries.value.find((e) => e.appId === BROWSER_APP && e.id === id);
/** Someone else can see the screen: presenting, the window shared, Glance-safe, or a page of the Browser that shares the screen. */
const seen = computed(() => presenting.value || shieldFromGlance.value || screenShared.value || sidebarEntries.value.some((e) => e.appId === BROWSER_APP && e.state?.sharing === true));
const inFront = (id: string) => appViewsNow.value.get(BROWSER_APP)?.by.has(id) === true;

/** Everything the player may name now, the first in front. A tab on screen needs no second control: its page is the player. */
export const playing = computed<Playing[]>(() => {
  if (!playerOn.value || lockedNow.value) return [];
  const hide = seen.value;
  return orderPlaying(items.value.filter((p) => !inFront(p.id) || p.pip === "on")).map((p) => (hide ? unnamed(p) : p));
});

/** Voice listens or speaks (its own activity says so for the whole session, `recording`, or `call` for any app's call), it has the
 *  bar, or a mini app has the microphone through Mini. */
export const voiceUp = computed(() => takeover.value !== "rest" || micActive.value !== null
  || Object.values(activityState.value.items).some((a) => !a.endedAt && (a.kind === "call" || (a.kind === "recording" && a.appId === VOICE_ID))));
const pageHidden = signal(typeof document !== "undefined" && document.hidden);
const awake = computed(() => playerOn.value && !pageHidden.value && !lockedNow.value && topBarShown());

let readAt = 0;
let turn = 0;
/** Take the views' answers. A view that did not answer (busy, or just closed) keeps what it said while its tab still sounds. */
function take(got: readonly { view: string; out: unknown }[], ms: number): void {
  const before = items.peek();
  const answered = new Set(got.map((g) => g.view));
  const sounds = (id: string) => sidebarEntries.peek().some((e) => e.id === id && e.appId === BROWSER_APP && e.state?.audible);
  let next = before.filter((p) => answered.has(p.view) || sounds(p.id) || (p.pausedAt !== undefined && Date.now() - p.pausedAt < 60_000));
  for (const { view, out } of got) {
    const list = readPlaying(out, view);
    if (list) next = [...next.filter((p) => p.view !== view), ...list];
  }
  // A tab that moved to another view is that view's now.
  const last = new Map(next.map((p) => [p.id, p]));
  next = [...last.values()].filter((p) => sidebarEntries.peek().some((e) => e.appId === BROWSER_APP && e.id === p.id));
  if (JSON.stringify(next) !== JSON.stringify(before)) items.value = next;
  readAt = Date.now();
  for (const p of before) {
    if (cameBack(p, last.get(p.id), ms) && !leaving.delete(p.id)) goTo(p.id);
  }
}

/** Ask now. Only the latest question counts: an answer that a press overtook is dropped. */
export async function ask(): Promise<void> {
  if (busy.peek()) return;
  const mine = ++turn;
  const since = readAt;
  const got = await sidebarQueryEach(BROWSER_APP, { action: "player:list", plain: seen.peek() });
  if (mine === turn && playerOn.peek()) take(got, Date.now() - since);
}

/** Pictures in picture the person closes from here: they go to the tab by the press itself, not twice. */
const leaving = new Set<string>();

/** Press one of a tab's controls. The Browser answers with how things stand after, and why not when the page refused. Presses may
 *  follow each other fast (Forward, Forward): each is sent, and the last answer is the one that is drawn. */
export async function press(p: Playing, what: PlayerDo, to?: number): Promise<void> {
  const mine = ++turn;
  busy.value = true;
  playerNote.value = "";
  if (what === "unpip") leaving.add(p.id);
  try {
    const got = await sidebarQueryEach(BROWSER_APP, { action: "player:do", id: p.id, do: what, ...(to !== undefined ? { to } : {}), plain: seen.peek() }, p.view, 6000);
    if (mine !== turn) return;
    if (!got.length) { playerNote.value = "The Browser didn't answer. Try again."; return; }
    take(got, 0);
    const note = (got[0]?.out as { note?: unknown } | null)?.note;
    if (typeof note === "string") playerNote.value = note.slice(0, 200);
    if (what === "unpip") goTo(p.id);
  } finally { leaving.delete(p.id); if (mine === turn) busy.value = false; }
}

export async function pauseAll(): Promise<void> {
  if (busy.peek()) return;
  const mine = ++turn;
  busy.value = true;
  const got = await sidebarQueryEach(BROWSER_APP, { action: "player:pauseAll", plain: seen.peek() }, undefined, 6000);
  if (mine !== turn) return;
  busy.value = false;
  take(got, 0);
  const note = got.map((g) => (g.out as { note?: unknown } | null)?.note).find((n) => typeof n === "string");
  playerNote.value = typeof note === "string" ? note.slice(0, 200) : "";
}

/** Show the tab, as a press on its row does. */
export function goTo(id: string): void {
  playerOpen.value = false;
  const e = untracked(() => rowOf(id));
  if (e) void sidebarCommand(e, "activate");
}

/** Voice takes a moment between two sentences: what plays goes on only once it is really over. */
export const VOICE_OVER_MS = 900;

let stop: (() => void) | null = null;
export function startPlayer(): void {
  if (stop) return;
  const onHide = () => { pageHidden.value = document.hidden; };
  onHide();
  document.addEventListener("visibilitychange", onHide);
  let told = false;
  const tell = (on: boolean) => { told = on; void sidebarQueryEach(BROWSER_APP, { action: "player:hold", on, plain: seen.peek() }, undefined, 6000).then((got) => { if (playerOn.peek()) take(got, 0); }); };
  const heardKey = computed(() => sidebarEntries.value.filter((e) => e.appId === BROWSER_APP && e.state?.audible).map((e) => e.id).sort().join("\u0001"));
  let key = "", soon = 0;
  const offs = [
    // The loop: one timer at a time, none while there is nothing to ask about.
    effect(() => {
      if (!awake.value) { if (!playerOn.value) { turn++; items.value = []; playerOpen.value = false; } return; }
      const heard = heardKey.value, now = Date.now();
      if (heard !== key) { key = heard; soon = heard ? now + ASK_NEW_MS : 0; readAt = now; untracked(() => void ask()); }
      const every = askIn({ items: items.value, heard: heard !== "", open: playerOpen.value, inFront });
      if (every === null) return;
      const wait = Math.max(0, Math.min(every, every - (now - readAt), soon > now ? soon - now : Infinity));
      let live = true, timer: ReturnType<typeof setTimeout>;
      const next = () => { void ask().finally(() => { if (live) timer = setTimeout(next, every); }); };
      timer = setTimeout(next, wait);
      return () => { live = false; clearTimeout(timer); };
    }),
    // Presenting or sharing begins or ends: what is held already is unnamed at once (`playing`), and asked again.
    effect(() => { void seen.value; untracked(() => { if (awake.peek() && items.peek().length) void ask(); }); }),
    effect(() => {
      if (!playerOn.value) return;
      if (voiceUp.value) { if (!told && (tabSounds.peek() || items.peek().some((p) => p.playing))) tell(true); return; }
      if (!told) return;
      const t = setTimeout(() => tell(false), VOICE_OVER_MS);
      return () => clearTimeout(t);
    }),
    effect(() => { if (!playing.value.length && playerOpen.value) playerOpen.value = false; }),
  ];
  stop = () => { for (const off of offs) off(); document.removeEventListener("visibilitychange", onHide); };
}
export function resetPlayerForTest(): void { stop?.(); stop = null; turn++; readAt = 0; leaving.clear(); items.value = []; playerOpen.value = false; playerNote.value = ""; busy.value = false; }
