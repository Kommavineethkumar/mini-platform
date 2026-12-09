// The desk at this hour, the shell's side (labs.deskhour; the model is state/deskHour.ts). It reads only what the shell
// already keeps and this device's clock: The next thing's one suggestion and Schedule's next events (nextThingStore.ts,
// which reads them each minute while this lab is on), Cairn's stones (with Cairn on), the season on now (with Seasons on)
// and the panes the Ambient rim lights (with the rim on). It loads nothing, sends nothing and runs nothing; each object on
// the desk does one thing when pressed, through the shell's own paths: The next thing's press, opening Schedule in this
// pane, Cairn's reopen, the Seasons page, or focusing the lit pane.
import { computed } from "@preact/signals";
import { audienceContext, lockedNow } from "./audience";
import { cairnState, reopenStone } from "./cairnStore";
import { deskObjects, deskPhase, deskSentence, lightAt, minuteOfDay, type DeskObject, type DeskPhase, type DeskRim, type DeskStone, type Light } from "./deskHour";
import { labCairn, labDeskHour } from "./labs";
import { columnSlots, columns, dockOf, type ViewItem } from "./layout";
import { SCHEDULE_APP } from "./mise";
import { miseTop } from "./miseStore";
import { doNextThing, nextClock, nextEvents, theNextThing } from "./nextThingStore";
import { rimPanes } from "./rimStore";
import { activeSeason } from "./seasonsStore";
import { appById, focusView, layout, openCore, openView } from "./store";

const clock = (t: number) => new Date(t).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
const appNameOf = (appId: string) => appById.peek().get(appId)?.manifest.name ?? appId.split(".").pop() ?? appId;

/** The desk scene replaces the first empty pane's plain start page while the lab is on. */
export const deskHourOn = computed(() => labDeskHour.value);

/** The lit panes on screen, with their app's name (empty with the rim off or out). */
function litPanes(): DeskRim[] {
  const lit = rimPanes.value;
  if (!lit.size) return [];
  const l = layout.value;
  const items = [...columnSlots(l, l.mode).filter((c): c is ViewItem => !!c), ...(dockOf(l) ? [dockOf(l) as ViewItem] : [])];
  const out: DeskRim[] = [];
  for (const it of items) {
    const kind = lit.get(it.id);
    if (kind) out.push({ paneId: it.id, app: appNameOf(it.appId), kind });
  }
  return out;
}

/** Cairn's stones (only with Cairn on). */
function deskStones(): DeskStone[] {
  if (!labCairn.value) return [];
  return cairnState.value.stones.map((s) => ({ id: s.id, title: s.title, app: s.app, state: s.state, createdAt: s.createdAt, ...(s.keptAt ? { keptAt: s.keptAt } : {}) }));
}

export interface DeskScene {
  phase: DeskPhase;
  /** The clock now, in the person's clock ("9:40"). */
  time: string;
  /** The light now (it follows the minute) and where it stands when it must not drift (reduced motion). */
  light: Light;
  still: Light;
  objects: DeskObject[];
  sentence: string;
}

/** The scene now, or null with the lab off. Titles stay off the desk while Mini is locked or you are presenting. */
export const deskScene = computed<DeskScene | null>(() => {
  if (!deskHourOn.value) return null;
  const now = nextClock.value;
  const minute = minuteOfDay(now);
  const phase = deskPhase(minute);
  const hidden = lockedNow.value || audienceContext.value.presenting;
  void appById.value; // app names on the laptop
  const objects = hidden ? [] : deskObjects({
    now,
    // When Mise en place has a desk to offer, its card stands alone, as The next thing's card does.
    next: miseTop.value ? null : theNextThing.value,
    events: nextEvents.value,
    stones: deskStones(),
    season: activeSeason.value?.name ?? null,
    rims: litPanes(),
    time: clock,
  });
  return { phase, time: clock(now), light: lightAt(minute), still: lightAt(minute, true), objects, sentence: deskSentence(phase, objects) };
});

/**
 * One press on an object of the desk in empty column `column`. Only opens or goes somewhere; never sends or runs. False when
 * nothing could be done (the lab off, or what it names is gone).
 */
export async function openDeskObject(o: DeskObject, column: number): Promise<boolean> {
  if (!labDeskHour.peek()) return false;
  switch (o.kind) {
    case "note": return doNextThing(o.thing);
    case "event": {
      const app = appById.peek().get(SCHEDULE_APP);
      if (!app || app.enabled === false) return false;
      const newInstance = columns(layout.peek()).some((c) => c.appId === SCHEDULE_APP);
      return openView({ appId: SCHEDULE_APP, slot: "pane", placement: "replace", column, newInstance }) !== null;
    }
    case "stone": return reopenStone(o.stoneId);
    case "calendar": openCore("seasons"); return true;
    case "laptop": {
      if (!columns(layout.peek()).some((c) => c.id === o.paneId) && dockOf(layout.peek())?.id !== o.paneId) return false;
      focusView(o.paneId);
      return true;
    }
  }
}
