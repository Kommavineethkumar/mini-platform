// Seasons, the shell's side (labs.seasons; the model is state/seasons.ts). Keeps the person's seasons on this device
// (`localStorage["mini.seasons.v1"]`), looks at the clock once a minute while the lab is on, and changes season through
// the shell's own actions:
//   - the room: entered with `enterRoom` (one undo step, the old views parked, not closed);
//   - the rooms at the top of the list: `placeRooms`;
//   - the start page: the core setting `general.startPage` (never when the organisation fixed it);
//   - quiet: Mini's one Do Not Disturb (`setDnd`), timed to the schedule's next change when there is one.
// Each change remembers what it changed, so Go back puts exactly that back (one step).
//
// What it never does: send or load anything, run an agent, or change season behind the person's back. The schedule only
// offers a season unless the person let it change without asking, and even then a toast says so with Go back. Nothing
// changes while Mini is locked or while presenting.
import { computed, effect, signal, untracked } from "@preact/signals";
import { api } from "../api/client";
import { announce } from "./announce";
import { lockedNow, presenting } from "./audience";
import { labSeasons } from "./labs";
import type { Mode, ShellLayout } from "./layout";
import { dnd, dndEnds, setDnd, wireProactive } from "./proactive";
import { isRoomOnScreen } from "./rooms";
import { currentRoomId, enterRoom, leaveRoom, placeRooms, roomsState } from "./roomsStore";
import {
  SEASONS_KEY, addSeason, bringsText, editSeason, emptySeasons, freeName, makeSeason, moveSeason, newSeasonId, nextChange, offerWords, parseSeasons, placedOf, planSeason,
  pruneSeasons, removeSeason, restoreSeason, seasonWhy, snoozeOffer, starterSeasons,
  type Season, type SeasonBack, type SeasonHow, type SeasonPlan, type SeasonWords, type SeasonsState,
} from "./seasons";
import { startOptions } from "./startPage";
import { activeWorkspaceId, launchable, layout, maxPanes, readSetting, toast, undoLayout } from "./store";
import { visibleInterval } from "./visibleInterval";

/** How often the schedule is looked at while the lab is on. */
export const SEASONS_TICK_MS = 60_000;
export const START_KEY = "general.startPage";

const local = typeof localStorage === "undefined" ? undefined : localStorage;
const read = (): SeasonsState => { try { return parseSeasons(local?.getItem(SEASONS_KEY) ?? null); } catch { return emptySeasons(); } };

/** The person's seasons, the one on now, the step back. */
export const seasonsState = signal<SeasonsState>(read());
/** The minute clock the schedule is read against. */
export const seasonsClock = signal(Date.now());

/** When an offer was last turned away, this session: the start page then waits a short quiet before it suggests something else. */
export const seasonTurnedAwayAt = signal(0);

function commit(next: SeasonsState) {
  if (next === seasonsState.peek()) return;
  seasonsState.value = next;
  try { local?.setItem(SEASONS_KEY, JSON.stringify(next)); } catch { /* private mode or full: kept for this session */ }
}
if (typeof window !== "undefined") window.addEventListener("storage", (e) => { if (e.key === SEASONS_KEY) seasonsState.value = read(); });

const timeOf = (t: number) => new Date(t).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
/** The words the model writes with, in the person's clock. */
export const WORDS: SeasonWords = {
  clock: (min) => timeOf(new Date(2000, 0, 1, 0, min % 1440).getTime()),
  time: timeOf,
  dayTime: (t) => `${new Date(t).toLocaleDateString([], { weekday: "long" })} ${timeOf(t)}`,
};

/** The season on now (none with the lab off). */
export const activeSeason = computed<Season | null>(() => {
  if (!labSeasons.value) return null;
  const s = seasonsState.value;
  return s.on ? s.seasons.find((x) => x.id === s.on!.id) ?? null : null;
});
/** What the schedule asks for now. Nothing with the lab off, while locked or while presenting. */
export const seasonPlan = computed<SeasonPlan>(() => (!labSeasons.value || lockedNow.value || presenting.value ? { kind: "stay" } : planSeason(seasonsState.value, seasonsClock.value)));
/** The schedule's offer, when it asks first. */
export const seasonOffer = computed(() => { const p = seasonPlan.value; return p.kind === "offer" ? p : null; });
/** Which season is on and why. */
export const seasonWhyNow = computed(() => seasonWhy(seasonsState.value, seasonsClock.value, WORDS));
/** The season Go back returns to (null: none), or undefined when there is no step back. */
export const backTo = computed<Season | null | undefined>(() => {
  const b = seasonsState.value.back;
  if (!b) return undefined;
  return b.from ? seasonsState.value.seasons.find((x) => x.id === b.from) ?? null : null;
});

/** The words for "Mini opens … when it starts". */
export function startLabel(v: string): string {
  const o = startOptions(launchable.peek().map((a) => ({ id: a.id, name: a.manifest.name }))).find((x) => x.value === v);
  return o ? (v === "restore" ? "where you left off" : o.label) : "a page that is not installed";
}
/** What a season brings, in lines. */
export function brings(season: Season): string[] {
  return bringsText(season, { workspace: activeWorkspaceId.peek(), roomName: (id) => roomsState.peek().rooms.find((r) => r.id === id)?.name, startLabel });
}

/** Which views stand where (ids and slots, not sizes): a resize is not a change of desk. */
const sigOf = (l: ShellLayout) => l.items.map((i) => `${i.id}:${i.slot}:${i.col ?? ""}`).join("|");
/** The panes the last change of season put on screen (this session only), so Go back can tell whether they are still there. */
let changedTo: string | null = null;
let switching = false;
const sentence = (parts: string[]) => (parts.length ? ` ${parts.join(". ")}.` : "");

async function readCore(): Promise<Record<string, unknown> | null> {
  try { return (await api.coreSettings()) as Record<string, unknown>; } catch { return null; }
}
async function restoreDnd(was: { on: boolean; until: number | null }, now: number) {
  if (was.on && was.until && was.until > now) await setDnd(true, was.until - now);
  else await setDnd(was.on && !was.until);
}
/** After an await: the lab is still on and the season still exists. */
const stillHere = (id: string) => labSeasons.peek() && seasonsState.peek().seasons.some((x) => x.id === id);
/** A change that stopped part-way: put back the start page and Do Not Disturb it had already set (the panes stay). */
async function undoAwaited(b: SeasonBack): Promise<void> {
  if (b.start !== null) { try { await api.saveCoreSettings({ [START_KEY]: b.start }); } catch { /* the start page stays as it was saved */ } }
  if (b.dnd) await restoreDnd(b.dnd, Date.now());
}

/**
 * Change season: enter its room, place its rooms, set its start page and its quiet, then say so with Go back. `how` says
 * why it came on (by hand, or the schedule). False when the lab is off, the season is gone, or a change is under way.
 */
export async function turnOnSeason(id: string, how: Exclude<SeasonHow, "back"> = "hand"): Promise<boolean> {
  if (!labSeasons.peek() || switching) return false;
  const st = seasonsState.peek();
  const season = st.seasons.find((x) => x.id === id);
  if (!season) return false;
  if (st.on?.id === id) { announce(`${season.name} is already on.`); return true; }
  switching = true;
  try {
    const now = Date.now();
    const ws = activeWorkspaceId.peek();
    const here = season.workspace === ws;
    const said: string[] = [];
    const back: SeasonBack = { at: now, from: st.on?.id ?? null, workspace: ws, room: currentRoomId.peek(), entered: false, pins: null, start: null, dnd: null, quietOwned: st.quietOwned };
    // The room first, at once: the screen changes in one undo step.
    if (season.room) {
      const room = here ? roomsState.peek().rooms.find((r) => r.id === season.room) : undefined;
      const before = layout.peek();
      if (room && enterRoom(room.id)) { back.entered = layout.peek() !== before; if (back.entered) said.push(`Opened ${room.name}`); }
      else if (!room) said.push(here ? "Its room was deleted, so the panes stay" : "Its room is in another workspace, so the panes stay");
    }
    if (season.pins && here) {
      const was = placedOf(roomsState.peek());
      placeRooms(season.pins);
      const now2 = placedOf(roomsState.peek());
      if (now2.join() !== was.join()) { back.pins = was; said.push(now2.length ? "Placed its rooms at the top of Rooms" : "Cleared the top of Rooms"); }
    }
    if (season.start) {
      const cs = await readCore();
      const locked = readSetting<boolean>(cs, "general.startPageLocked", false) === true;
      const was = readSetting<string>(cs, START_KEY, "restore");
      if (cs && !locked && was !== season.start) {
        try { await api.saveCoreSettings({ [START_KEY]: season.start }); back.start = was; said.push(`Mini opens ${startLabel(season.start)} when it starts`); }
        catch { said.push("The start page could not be changed"); }
      }
    }
    // The lab was turned off, or the season deleted, while the start page was being saved: put that back and stop.
    if (!stillHere(id)) { await undoAwaited(back); return false; }
    let quietOwned = st.quietOwned;
    const dndWas = { on: dnd.peek(), until: dndEnds.peek() ?? null };
    if (season.quiet && (!dndWas.on || st.quietOwned)) {
      // Also when a quiet season replaces a quiet season that owned Do Not Disturb: its timer ends at the old season's end.
      const next = nextChange(st.seasons, now);
      await setDnd(true, next ? next.at - now : undefined);
      back.dnd = dndWas;
      quietOwned = true;
      said.push(next ? `Do Not Disturb until ${WORDS.dayTime(next.at)}` : "Do Not Disturb on");
    } else if (!season.quiet && dndWas.on && st.quietOwned) {
      await setDnd(false);
      back.dnd = dndWas;
      quietOwned = false;
      said.push("Do Not Disturb off");
    }
    if (!stillHere(id)) { await undoAwaited(back); return false; }
    commit({ ...seasonsState.peek(), on: { id, how, at: now }, back, snoozed: null, quietOwned });
    changedTo = back.entered ? sigOf(layout.peek()) : null;
    seasonsClock.value = now;
    const why = seasonWhy(seasonsState.peek(), now, WORDS).because;
    toast(`${season.name} is on.${sentence(said)} ${why}`, {
      icon: "check", action: "Go back",
      // Only the latest change can be undone from its toast: an older toast must not undo a newer step.
      onAction: () => { if (seasonsState.peek().back?.at === now) void goBackSeason(); else announce("That is not the latest change. Go back is in the season chip."); },
    });
    announce(`${season.name} is on.${sentence(said)} ${why} Go back is in the season chip.`);
    return true;
  } finally {
    switching = false;
  }
}

/** Go back one step: the season before, and exactly what the change changed. False when there is no step back. */
export async function goBackSeason(): Promise<boolean> {
  const st = seasonsState.peek();
  const b = st.back;
  if (!labSeasons.peek() || !b || switching) { if (!b) announce("There is no season to go back to."); return false; }
  switching = true;
  try {
    const now = Date.now();
    const ws = activeWorkspaceId.peek();
    const said: string[] = [];
    if (b.entered) {
      if (changedTo !== null && sigOf(layout.peek()) === changedTo && b.workspace === ws) {
        const room = b.room ? roomsState.peek().rooms.find((r) => r.id === b.room) : undefined;
        if (room) {
          const alreadyBack = currentRoomId.peek() === room.id && isRoomOnScreen(room, layout.peek(), maxPanes.peek() as Mode);
          if (!alreadyBack) {
            if (!enterRoom(room.id)) {
              toast("Mini could not reopen the previous room. Go back is still available in Seasons.", { icon: "warn" });
              return false;
            }
            said.push("Put the panes back");
          }
        } else {
          leaveRoom();
          undoLayout();
          said.push("Put the panes back");
        }
      } else said.push("Your panes changed since, so they stay as they are");
    }
    if (b.pins && b.workspace === ws) placeRooms(b.pins);
    if (b.start !== null) { try { await api.saveCoreSettings({ [START_KEY]: b.start }); } catch { said.push("The start page could not be put back"); } }
    if (b.dnd) await restoreDnd(b.dnd, now);
    // The lab was turned off while this was under way: turning it off already cleared the seasons, so say nothing.
    if (!labSeasons.peek()) return false;
    const to = b.from ? seasonsState.peek().seasons.find((x) => x.id === b.from) ?? null : null;
    commit({ ...seasonsState.peek(), on: to ? { id: to.id, how: "back", at: now } : null, back: null, quietOwned: b.quietOwned });
    changedTo = null;
    seasonsClock.value = now;
    const msg = to ? `Back to ${to.name}.` : "Back to no season.";
    const why = to ? seasonWhy(seasonsState.peek(), now, WORDS).because : `Because you went back at ${WORDS.time(now)}.`;
    toast(`${msg}${sentence(said)} ${why}`, { icon: "refresh" });
    announce(`${msg}${sentence(said)} ${why}`);
    return true;
  } finally {
    switching = false;
  }
}

/** "Not now" on the schedule's offer: not again until its stretch of time ends. */
export function notNowSeason(p: { key: string; until: number; season: Season }): void {
  commit(snoozeOffer(seasonsState.peek(), p));
  seasonTurnedAwayAt.value = Date.now();
  announce(`Not now. Mini won't offer ${p.season.name} again until ${WORDS.dayTime(p.until)}.`);
}

// ------------------------------------------------------------------ editing (Settings › General › Seasons)

/** A new season from what is on now: the room this window is in, the rooms at the top of the list, Do Not Disturb as it is. */
export function addSeasonFromNow(name = ""): Season | null {
  const s = seasonsState.peek();
  const season = makeSeason({
    id: newSeasonId(), name: freeName(s, name || "Season"), workspace: activeWorkspaceId.peek(),
    room: currentRoomId.peek(), pins: placedOf(roomsState.peek()).length ? placedOf(roomsState.peek()) : null, quiet: dnd.peek(),
  });
  const next = addSeason(s, season);
  if (next === s) { toast("You have the most seasons Mini keeps. Delete one to add another.", { icon: "warn" }); return null; }
  commit(next);
  announce(`Added the season ${season.name}.`);
  return season;
}
/** Fifteen seconds (state/fifteenStore.ts): add a season made elsewhere, quietly (its caller says so). False when it is refused. */
export function addSeasonQuietly(season: Season): boolean {
  const s = seasonsState.peek();
  const next = addSeason(s, season);
  if (next === s) return false;
  commit(next);
  return true;
}
/** Fifteen seconds' Put it back: remove a season it added, with no toast of its own. */
export function removeSeasonQuietly(id: string): boolean {
  const { state, removed } = removeSeason(seasonsState.peek(), id);
  if (!removed) return false;
  commit(state);
  return true;
}
/** Work and Weekend to start from (only when there are none yet). */
export function addStarterSeasons(): void {
  let s = seasonsState.peek();
  if (s.seasons.length) return;
  for (const season of starterSeasons(activeWorkspaceId.peek())) s = addSeason(s, season);
  commit(s);
  announce("Added Work and Weekend. Each has a schedule and nothing else yet.");
}
export const updateSeason = (id: string, patch: Partial<Omit<Season, "id">>) => commit(editSeason(seasonsState.peek(), id, patch));
export const moveSeasonBy = (id: string, dir: -1 | 1) => commit(moveSeason(seasonsState.peek(), id, dir));
export const setSeasonsAsk = (ask: boolean) => commit({ ...seasonsState.peek(), ask });
/** Delete with an Undo for ten seconds. Nothing the season set is changed back, except Do Not Disturb it turned on: no chip is left to explain it. */
export function deleteSeason(id: string): boolean {
  const before = seasonsState.peek();
  const { state, removed, index } = removeSeason(before, id);
  if (!removed) return false;
  const release = before.on?.id === id && before.quietOwned && dnd.peek();
  commit(release ? { ...state, quietOwned: false } : state);
  if (release) void setDnd(false);
  toast(`Deleted the season ${removed.name}.${release ? " Do Not Disturb is off." : ""}`, { icon: "trash", ttl: 10_000, action: "Undo", onAction: () => commit(restoreSeason(seasonsState.peek(), removed, index)) });
  return true;
}

// ------------------------------------------------------------------ the clock

let wired = false;
let stops: Array<() => void> = [];
let stopTick: (() => void) | null = null;
/** The offer last said in a toast, so it is said once. */
let offered: string | null = null;

/** Follow the lab: while it is on, look at the schedule every minute the window can be seen, and act on what it asks. Idempotent. */
export function wireSeasons(): void {
  if (wired) return;
  wired = true;
  wireProactive();
  let labWas = labSeasons.peek();
  stops.push(effect(() => {
    const on = labSeasons.value;
    stopTick?.();
    stopTick = null;
    if (!on) {
      // Turned off: no chip is left to explain what a season set, so no season is on and its Do Not Disturb ends. Do Not Disturb
      // the person turned on themselves stays. The start page and the order of Rooms stay too: the store keeps one step back, not
      // what they were before every season, and they may have changed them since.
      if (labWas) untracked(() => {
        const st = seasonsState.peek();
        if (st.quietOwned && dnd.peek()) void setDnd(false);
        commit({ ...st, on: null, back: null, quietOwned: false, snoozed: null });
        changedTo = null;
      });
      labWas = false;
      return;
    }
    labWas = true;
    const tick = () => { seasonsClock.value = Date.now(); commit(pruneSeasons(seasonsState.peek(), Date.now())); };
    tick();
    stopTick = visibleInterval(tick, SEASONS_TICK_MS);
  }));
  stops.push(effect(() => {
    const p = seasonPlan.value;
    untracked(() => {
      if (p.kind === "switch") { void turnOnSeason(p.season.id, "schedule"); return; }
      if (p.kind !== "offer" || offered === p.key) return;
      offered = p.key;
      const w = offerWords(p, seasonsClock.peek(), WORDS);
      toast(`${w.because} Change to ${p.season.name}?`, { icon: "info", action: `Change to ${p.season.name}`, onAction: () => { void turnOnSeason(p.season.id, "schedule"); } });
    });
  }));
  // Do Not Disturb turned off by hand: it is not the season's any more, so leaving the season will not touch it.
  // Only a change from on to off counts: before the settings load, Do Not Disturb reads as off.
  let was = dnd.peek();
  stops.push(effect(() => {
    const on = dnd.value;
    if (was && !on && untracked(() => seasonsState.peek().quietOwned)) commit({ ...seasonsState.peek(), quietOwned: false });
    was = on;
  }));
}

/** Test hook. */
export function __resetSeasonsForTests(): void {
  for (const s of stops) s();
  stops = [];
  stopTick?.();
  stopTick = null;
  wired = false;
  offered = null;
  changedTo = null;
  switching = false;
  seasonsState.value = emptySeasons();
  seasonTurnedAwayAt.value = 0;
  seasonsClock.value = Date.now();
}
