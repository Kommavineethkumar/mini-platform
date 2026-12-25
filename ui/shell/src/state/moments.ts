// Moments, the live half (the rules and words are in momentsModel.ts; frame/momentActions.ts does what a button says; the chip is
// the first-run hints' own, frame/FirstHint.tsx). It follows what the shell already knows and, a beat after the person did
// something in the shell itself, asks whether one moment has earned its place.
//
// Only a press in the shell, or an app coming to the front, asks. A key press or a click inside an app never reaches the shell,
// so nothing else could tell that the person is in the middle of writing there. Memory is this device's localStorage only.
//
// For tests: localStorage `mini.moments.testDelay` (milliseconds) replaces the quiet first three minutes (QUIET_START_MS). It
// changes nothing else, and nothing in Mini writes it.
import { computed, effect, signal } from "@preact/signals";
import { activityState } from "./islandActivities";
import { audienceContext, lockedNow } from "./audience";
import { micActive } from "../frame/micRuntime";
import { anchorOf, endMoment, showMoment, shownHint, tipsOff, type Anchor } from "./firstHints";
import { launcher, launcherOpen, pinnedNow } from "./launcher";
import { layoutMode } from "./layoutMode";
import { CORE, columnSlots } from "./layout";
import { appsClosedByRow, openRows } from "./openApps";
import { lastApp } from "./openAppsModel";
import { occluded } from "./occlusion";
import { dnd } from "./proactive";
import { savedLayouts } from "./savedLayouts";
import { keyFor, keyRunTaps, shortcutOs } from "./shortcuts";
import { chordKeys, formatChord, LAST_APP, spokenChord } from "./shortcutsModel";
import { sidebarEntries } from "./sidebar";
import { shellStageMode } from "./stageMode";
import {
  activeWorkspaceId, agentApp, appById, boot, eventTaps, firstRun, firstRunShown, focused, isAuxiliaryWindow, isRuntimeWindow, layout, maxPanes, paletteOpen,
  sidebarSheet, toasts, windowAttended,
} from "./store";
import type { WidgetData } from "@mini/types";
import { NEXT, type NextReady } from "./nextStepsModel";
import { usageInfo } from "./usage";
import { WIDGET_SETS } from "./widgetSets";
import { ticks } from "./widgetsFind";
import { sidebarFull, sidebarWidgets } from "./widgets";
import { MINIS_OWN } from "./widgetsModel";
import {
  EMPTY_MOMENTS, EMPTY_TRACK, MOMENTS_KEY, dayOf, gateVerdict, markDone, markShown, momentNow, momentWords, noteAlert, noteFront, noteOpened, noteSet,
  parseMoments, serializeMoments, setKey, type GateVerdict, type Moment, type MomentId, type MomentMemory, type Scene, type Track,
} from "./momentsModel";

/** Between the person's press and a moment: what they pressed has happened and settled. */
export const SETTLE_MS = 900;
/** Panes stay together this long before the day counts: passing through an arrangement is not making one. */
export const SET_STAYS_MS = 20_000;
/** An app that comes to the front this soon after All apps or search closed was opened from there. */
const FROM_LIST_MS = 1_500;
/** No tip this soon after a key was typed in the shell. */
const TYPED_MS = 3_000;
const TEST_DELAY_KEY = "mini.moments.testDelay";
const SESSION_KEY = "mini.moments.session";

const storage = (): Storage | null => { try { return typeof localStorage === "undefined" ? null : localStorage; } catch { return null; } };
let kept: MomentMemory = EMPTY_MOMENTS;
const read = (): MomentMemory => { try { return parseMoments(storage()?.getItem(MOMENTS_KEY)); } catch { return kept; } };

/** What this device remembers. */
export const momentMemory = signal<MomentMemory>(read());
/** Change the memory, from what is stored now, so two windows add to one. */
function remember(change: (m: MomentMemory) => MomentMemory): void {
  const before = read();
  const next = change(before);
  kept = next;
  if (next !== before) try { storage()?.setItem(MOMENTS_KEY, serializeMoments(next)); } catch { /* a full or refused store: kept for this session */ }
  if (serializeMoments(next) !== serializeMoments(momentMemory.peek())) momentMemory.value = next;
}

/** The person did what `id` teaches: no tip for it, and the one on screen goes. */
export function momentKnown(id: MomentId): void {
  if (!momentMemory.peek().done.includes(id)) remember((m) => markDone(m, id));
  endMoment(id);
}

let track: Track = EMPTY_TRACK;
/** What the person just finished and what it can lead to (frame/nextSteps.ts), until it has shown or is no longer so. */
let next: NextReady | null = null;
export const nextNow = (): NextReady | null => next;
export function setNext(n: NextReady | null): void {
  if (next && next.id !== n?.id) endMoment(next.id);
  next = n;
}
let startedAt = Date.now();
let session = startedAt;
let typedAt = 0;
let listClosedAt = 0;
let keyedAt = 0;

const nameOf = (id: string): string => appById.peek().get(id)?.manifest.name ?? "";
const frontApp = computed<string | null>(() => { const f = focused.value; return f && f.appId !== CORE && f.slot !== "sidebar-panel" ? f.appId : null; });
/** The apps in the panes; empty when one of Mini's own pages is among them. */
export const paneApps = computed<string[]>(() => {
  const on = columnSlots(layout.value, layout.value.mode).filter((i) => !!i);
  return on.some((i) => i.appId === CORE) ? [] : [...new Set(on.map((i) => i.appId))];
});

/** The sidebar widget of `app` that ticks things off, when the person has none of that app's and there is room for one: of several,
 *  the one the ready-made sets name first. */
export function tickWidget(app: string | null): { id: string; title: string } | null {
  if (!app || sidebarFull.peek() || sidebarWidgets.peek().some((w) => w.app === app)) return null;
  const known = WIDGET_SETS.flatMap((s) => s.widgets);
  const rank = (id: string) => { const i = known.indexOf(`${app}/${id}`); return i < 0 ? known.length : i; };
  const w = (appById.peek().get(app)?.manifest.widgets ?? []).filter((x) => x.placements?.includes("sidebar") && ticks(x.preview as WidgetData | undefined))
    .sort((a, b) => rank(a.id) - rank(b.id))[0];
  return w ? { id: w.id, title: w.title } : null;
}
export const opensOf = (app: string): number => usageInfo.peek()?.enabled ? usageInfo.peek()?.apps.find((x) => x.app === app)?.opens ?? 0 : 0;

/** What the shell shows now, as the model reads it. */
export function sceneNow(now = Date.now()): Scene {
  const rows = openRows.peek();
  const usable = (id: string | null): string | null => (id && appById.peek().get(id)?.enabled ? id : null);
  const front = usable(frontApp.peek());
  const widget = tickWidget(front);
  return {
    widget: front && widget ? { ...widget, opens: opensOf(front) } : null,
    next,
    now, front, panes: paneApps.peek(), roomBeside: maxPanes.peek() >= 2,
    pinned: pinnedNow.peek(), pinnedSelf: launcher.pinned.peek() !== null, savedLayouts: savedLayouts.peek().length, dnd: dnd.peek(),
    last: usable(lastApp(rows, front)), lastHasKey: !!keyFor(LAST_APP),
    open: rows.map((r) => ({ appId: r.appId, at: r.at, held: r.shown || r.calls || r.working })),
  };
}

const inCall = (): boolean => !!micActive.peek()
  || Object.values(activityState.peek().items).some((a) => !a.endedAt && (a.kind === "call" || a.kind === "recording"))
  || sidebarEntries.peek().some((e) => e.state?.sharing === true);
const editing = (): boolean => { const a = document.activeElement; return !!a && a.matches("input, textarea, select, [contenteditable]:not([contenteditable='false'])"); };
function testDelay(): number | undefined {
  const v = storage()?.getItem(TEST_DELAY_KEY);
  return v && Number.isFinite(Number(v)) ? Number(v) : undefined;
}

/** Why no moment may show now ("show" when one may). */
export function momentGate(now = Date.now()): GateVerdict {
  const elsewhere = layoutMode.peek() !== "shell" || shellStageMode.peek() === "launcher-strip" || firstRun.peek() || firstRunShown.peek() || boot.peek().state !== "ready";
  return gateVerdict(read(), {
    off: tipsOff.peek(), hidden: lockedNow.peek() || !!audienceContext.peek().presenting, dnd: dnd.peek(), call: inCall(),
    typing: editing() || now - typedAt < TYPED_MS,
    busy: elsewhere || !windowAttended() || occluded.peek() || paletteOpen.peek() || launcherOpen.peek() || sidebarSheet.peek() || toasts.peek().length > 0 || !!shownHint.peek(),
    up: now - startedAt, quietStart: testDelay(),
  }, dayOf(now));
}

// ---------------------------------------------------------------- where it stands

const boxOf = (css: string): Element | null => [...document.querySelectorAll(css)].find((e) => { const r = e.getBoundingClientRect(); return r.width > 0 && r.height > 0; }) ?? null;
/** Above the footer of the full sidebar, where it covers no page; else by the top bar's buttons; else at the top of the window. */
export const momentAnchor: Anchor = () => {
  const foot = boxOf(".sidebar:not(.rail):not(.sheet) .sb-foot");
  if (foot) {
    const r = foot.getBoundingClientRect();
    if (r.width >= 200 && r.left >= 0) return { left: r.left + 8, top: r.top, width: r.width - 16, height: window.innerHeight - r.top };
  }
  const band = boxOf(".topband .tb-right");
  return band ? anchorOf(band)() : { left: window.innerWidth / 2, top: 0, width: 0, height: 4 };
};

// ---------------------------------------------------------------- showing one

let run: (m: Moment) => void = () => {};
let timer: ReturnType<typeof setTimeout> | undefined;
/** The person did something in the shell: look once it has settled. Each new press starts the wait again. */
function lookSoon(): void {
  clearTimeout(timer);
  timer = setTimeout(() => { timer = undefined; lookNow(); }, SETTLE_MS);
}

/** Show the moment that has earned its place, if one has and nothing holds it back. */
export function lookNow(now = Date.now()): Moment | null {
  if (momentGate(now) !== "show") return null;
  const m = momentNow(read(), track, sceneNow(now));
  if (!m) return null;
  const w = momentWords(m, nameOf);
  const chord = m.id === "lastApp" ? keyFor(LAST_APP) : null;
  const line = {
    id: m.id, lead: w.text, action: w.action, keys: chord ? chordKeys(chord, shortcutOs) : [], spokenKeys: chord ? spokenChord(chord, shortcutOs) : "",
    text: chord ? `${w.text} ${formatChord(chord, shortcutOs)}` : w.text,
    spoken: `Tip: ${w.text}${chord ? ` ${spokenChord(chord, shortcutOs)}.` : ""} It is also in Settings › General › Tips so far.`,
  };
  const placed = () => remember((x) => markShown(x, m.id, dayOf(Date.now())));
  return showMoment(line, momentAnchor, { placed, run: () => run(m) }) ? m : null;
}

// ---------------------------------------------------------------- what is followed

/** An app came to the front. Exported for tests. */
export function appInFront(app: string, now = Date.now()): void {
  track = noteFront(track, app, now, now - keyedAt < 500);
  if (next && NEXT[next.id].from !== app) endMoment(next.id);
  if (launcherOpen.peek() || paletteOpen.peek() || now - listClosedAt < FROM_LIST_MS) remember((m) => noteOpened(m, app, session));
  lookSoon();
}
/** An alert Do Not Disturb would have held back came in. Exported for tests. */
export function alertCame(now = Date.now()): void { track = noteAlert(track, now); }
/** The person put these panes together and left them so. Exported for tests. */
export function panesMade(apps: readonly string[], now = Date.now()): void {
  const key = setKey(apps);
  if (key) remember((m) => noteSet(m, key, dayOf(now)));
}

const isAlert = (ev: Record<string, unknown>): boolean => {
  const a = ev.activity as { proactive?: unknown; priority?: unknown } | undefined;
  return ev.type === "island.activity" && ev.op === "start" && !!a?.proactive && a.priority !== "urgent";
};

let wired = false;
let unwire: (() => void)[] = [];
/** Follow the shell and show moments; `act` does what a moment's button says. Only the main window has them. Idempotent. */
export function wireMoments(act: (m: Moment) => void): void {
  run = act;
  if (wired || typeof window === "undefined" || isRuntimeWindow || isAuxiliaryWindow) return;
  wired = true;
  startedAt = Date.now();
  // A reload is the same session: the id lives as long as the window's own session storage.
  try { const s = Number(sessionStorage.getItem(SESSION_KEY)); session = s > 0 ? s : startedAt; sessionStorage.setItem(SESSION_KEY, String(session)); } catch { session = startedAt; }

  const onPress = (e: Event) => { if (!(e.target instanceof Element && e.target.closest(".first-hint"))) lookSoon(); };
  const onKey = (e: KeyboardEvent) => { if (e.key.length === 1 && !e.ctrlKey && !e.metaKey) typedAt = Date.now(); };
  const onStorage = (e: StorageEvent) => { if (e.key === MOMENTS_KEY || e.key === null) { kept = EMPTY_MOMENTS; momentMemory.value = read(); } };
  const onRun = (cmd: string) => { if (cmd === LAST_APP) { keyedAt = Date.now(); momentKnown("lastApp"); } };
  const onEvent = (ev: Record<string, unknown>) => { if (isAlert(ev) && windowAttended()) alertCame(); };
  window.addEventListener("pointerdown", onPress, true);
  window.addEventListener("keydown", onKey, true);
  window.addEventListener("storage", onStorage);
  keyRunTaps.add(onRun);
  eventTaps.add(onEvent as never);

  // The panes: `seen` is what was up when this workspace came on screen, which Mini put back and the person did not make.
  let place = "", seen: string | null = null, stay: ReturnType<typeof setTimeout> | undefined;
  let listOpen = false;
  let front: string | null = null;
  unwire = [
    effect(() => {
      const open = launcherOpen.value || paletteOpen.value;
      if (listOpen && !open) listClosedAt = Date.now();
      listOpen = open;
      if (open) endMoment();
    }),
    effect(() => {
      const app = frontApp.value;
      if (!app || boot.value.state !== "ready" || app === front) return;
      front = app;
      appInFront(app);
    }),
    effect(() => {
      if (boot.value.state !== "ready") return;
      const ws = activeWorkspaceId.value, key = setKey(paneApps.value);
      if (ws !== place) { place = ws; seen = key; track = EMPTY_TRACK; }
      clearTimeout(stay);
      if (!key) { seen = null; return; }
      // Two apps side by side that Mini's own Agent button did not make: the person knows how.
      if (paneApps.value.filter((a) => a !== agentApp.value?.id).length >= 2) momentKnown("beside");
      if (key === seen) return;
      const apps = paneApps.value;
      stay = setTimeout(() => { seen = key; panesMade(apps); }, SET_STAYS_MS);
    }),
    effect(() => { if (dnd.value) { momentKnown("quiet"); endMoment(); } }),
    effect(() => { if (launcher.pinned.value !== null) momentKnown("pin"); }),
    effect(() => { if (savedLayouts.value.length) momentKnown("arrangement"); }),
    // Two widgets of their own: they know where widgets are.
    effect(() => { if (sidebarWidgets.value.filter((w) => w.id !== MINIS_OWN).length >= 2) momentKnown("widget"); }),
    effect(() => { if (appsClosedByRow.value) momentKnown("closeUnused"); }),
    () => {
      clearTimeout(stay); clearTimeout(timer);
      window.removeEventListener("pointerdown", onPress, true);
      window.removeEventListener("keydown", onKey, true);
      window.removeEventListener("storage", onStorage);
      keyRunTaps.delete(onRun);
      eventTaps.delete(onEvent as never);
    },
  ];
}

/** Test hook: nothing followed, nothing seen this session, and the memory as stored. `up`: how long ago Mini started. */
export function resetMomentsForTest(up = 0): void {
  for (const off of unwire) off();
  unwire = [];
  wired = false;
  track = EMPTY_TRACK;
  next = null;
  startedAt = Date.now() - up;
  typedAt = listClosedAt = keyedAt = 0;
  kept = EMPTY_MOMENTS;
  momentMemory.value = read();
}
