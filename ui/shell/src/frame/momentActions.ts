// What a moment's button does (state/moments.ts shows them; the rules are in state/momentsModel.ts), and the list of tips in
// Settings › General › Tips so far with the same actions. Each action is the shell's own: the one a menu, a key or a page runs.
import { LAST_APP } from "../state/shortcutsModel";
import { hintMemory } from "../state/firstHints";
import { HINT_IDS, HINTS, hintLine, type HintId } from "../state/firstHintsModel";
import { labQuiet } from "../state/labSignals";
import { launcherApps, launcher, pinInSight, pinnedNow } from "../state/launcher";
import { momentKnown, momentMemory, nextNow, tickWidget } from "../state/moments";
import { NEXT, NEXT_IDS, NEXT_NEEDS, isNext, nextWords, type NextId } from "../state/nextStepsModel";
import { momentWords, unusedApps, type Moment, type MomentId } from "../state/momentsModel";
import { closeOpenApps, goToLastApp, openRows, showApp } from "../state/openApps";
import { dnd, dndEnds, setDnd } from "../state/proactive";
import { dndEndText } from "../state/proactiveModel";
import { startQuiet } from "../state/quietHour";
import { deleteSavedLayout, layoutRoom, saveCurrentLayout, savedLayouts } from "../state/savedLayouts";
import { chordKeys, spokenChord } from "../state/shortcutsModel";
import { keyFor, shortcutOs } from "../state/shortcuts";
import { openOnStage } from "../state/stageMode";
import { appById, layout, maxPanes, openViewUndoable, setMode, toast } from "../state/store";
import { columnSlots } from "../state/layout";
import { addAllToSidebar, removeAllFromSidebar } from "../state/widgets";
import { runCommandSoon } from "./commandsLoader";
import { setLayoutsOpen } from "./sidebar/PinnedLayouts";
import { nextNeedsThing, runNext } from "./nextSteps";

const HOUR = 60;
const nameOf = (id: string): string => appById.peek().get(id)?.manifest.name ?? "";
const onScreen = (id: string): boolean => columnSlots(layout.peek(), layout.peek().mode).some((i) => i?.appId === id);

/** `other` beside `one`: `one` comes to the front first when it is not there. The toast that names `other` has Undo. */
export function putBeside(one: string, other: string): void {
  openOnStage(() => {
    if (!onScreen(one)) showApp(one);
    openViewUndoable({ appId: other, placement: "beside" }, nameOf(other));
    // It was already in a pane kept out of sight: make room for it.
    if (!onScreen(other)) setMode(2, true);
  });
}

async function quietForAnHour(): Promise<void> {
  if (labQuiet.peek()) { if (await startQuiet(HOUR)) toast("Quiet for an hour.", { icon: "bell" }); return; }
  await setDnd(true, HOUR * 60_000);
  if (dnd.peek()) toast(`Quiet ${dndEndText(dndEnds.peek(), Date.now())}. Only urgent alerts come through.`, { icon: "bell", action: "Turn off", onAction: () => void setDnd(false) });
}

function saveThese(): void {
  if (!layoutRoom()) return;
  const s = saveCurrentLayout({ pinned: true });
  setLayoutsOpen(true);
  toast(`Saved “${s.name}”. Press it in the sidebar to bring these panes back.`, { icon: "check", action: "Undo", undo: true, onAction: () => { deleteSavedLayout(s.id); } });
}

function addTickWidget(app: string, w: Moment["widget"]): void {
  const ids = w ? addAllToSidebar([{ app, widget: w.id, size: "m" }]) : [];
  if (w && ids.length) toast(`${w.title} is in the sidebar. Open it there to tick things off.`, { icon: "check", action: "Undo", undo: true, onAction: () => removeAllFromSidebar(ids) });
}

/** Do what the button of `m` says. */
export function runMoment(m: Moment): void {
  const [a = "", b = ""] = m.apps;
  if (m.id !== "closeUnused") momentKnown(m.id);
  if (isNext(m.id)) { void runNext(m.next ?? { id: m.id, done: { what: NEXT[m.id].what } }); return; }
  switch (m.id) {
    case "quiet": void quietForAnHour(); return;
    case "beside": putBeside(a, b); return;
    case "pin": pinInSight([a]); return;
    case "lastApp": goToLastApp(); return;
    case "arrangement": saveThese(); return;
    case "widget": addTickWidget(a, m.widget); return;
    case "closeUnused": closeOpenApps(m.apps);
  }
}

// ---------------------------------------------------------------- Settings › General › Tips so far

export interface TipRow {
  id: MomentId | HintId;
  text: string;
  keys: string[];
  spokenKeys: string;
  /** It showed once here (or, for a key, the person used it). */
  seen: boolean;
  /** Its button, when it can be done now. */
  action?: { label: string; run: () => void };
  /** What it needs first, when it cannot. */
  needs?: string;
}

/** The two apps used last, for "side by side" from a page of Mini's own. */
export function lastTwoApps(): [string, string] | null {
  const [a, b] = [...openRows.value].sort((x, y) => y.at - x.at);
  return a && b ? [a.appId, b.appId] : null;
}
/** The app used most lately that the sidebar does not hold. */
const toPin = (): string | undefined => launcher.recent.value.find((id) => !pinnedNow.value.includes(id) && launcherApps.value.some((a) => a.id === id));

const HINT_ACTIONS: Record<HintId, () => { label: string; run: () => void }> = {
  sidebar: () => ({ label: "Show or hide it", run: () => runCommandSoon("toggleSidebar") }),
  split: () => ({ label: "Split now", run: () => setMode(2) }),
  palette: () => ({ label: "Open search", run: () => runCommandSoon("openPalette") }),
};

/** One that showed can be done later too, while the thing it was about is known, or when it needs none. */
function nextRow(id: NextId): Omit<TipRow, "id" | "seen"> {
  const now = nextNow(), n = now?.id === id ? now : undefined, w = nextWords(id, n), here = appById.value.get(NEXT[id].from)?.enabled;
  const row = { text: w.text, keys: [], spokenKeys: "" };
  return here && (n || !nextNeedsThing(id)) ? { ...row, action: { label: w.action, run: () => void runNext(n ?? { id, done: { what: NEXT[id].what } }) } } : { ...row, needs: NEXT_NEEDS[id] };
}

function momentRow(id: MomentId): Omit<TipRow, "id" | "seen"> {
  const act = (m: Moment, over: { text?: string; label?: string } = {}) => {
    const w = momentWords(m, nameOf);
    return { text: over.text ?? w.text, keys: [], spokenKeys: "", action: { label: over.label ?? w.action, run: () => runMoment(m) } };
  };
  if (isNext(id)) return nextRow(id);
  const bare = (text: string, needs: string) => ({ text, keys: [], spokenKeys: "", needs });
  switch (id) {
    case "quiet": return dnd.value ? bare("Quiet all but urgent alerts for an hour.", `On ${dndEndText(dndEnds.value, Date.now())}`) : act({ id, apps: [] }, { text: "Quiet all but urgent alerts for an hour." });
    case "beside": {
      const two = maxPanes.value >= 2 ? lastTwoApps() : null;
      return two ? act({ id, apps: two }) : bare("Two apps can sit side by side.", maxPanes.value >= 2 ? "Open two apps first" : "Make this window wider first");
    }
    case "pin": {
      const app = toPin();
      return app ? act({ id, apps: [app] }) : bare("Keep the apps you use most in the sidebar.", "The apps you used lately are there");
    }
    case "lastApp": {
      const chord = keyFor(LAST_APP), last = lastTwoApps()?.[0];
      const row = last ? act({ id, apps: [last] }) : bare("Go back to the app you were in with", "Open two apps first");
      return chord ? { ...row, keys: chordKeys(chord, shortcutOs), spokenKeys: spokenChord(chord, shortcutOs) } : { ...row, text: "Go back to the app you were in." };
    }
    case "arrangement": return { text: "Save the panes you have open to bring them back in one press.", keys: [], spokenKeys: "", action: { label: "Open the layout menu", run: () => runCommandSoon("saveLayout") } };
    case "widget": {
      const app = [...openRows.value].sort((x, y) => y.at - x.at).find((r) => tickWidget(r.appId))?.appId, widget = tickWidget(app ?? null);
      return app && widget ? act({ id, apps: [app], widget }) : bare("Tick things off in the sidebar, without opening the app.", "Open an app with tasks first");
    }
    case "closeUnused": {
      const apps = unusedApps({ now: Date.now(), open: openRows.value.map((r) => ({ appId: r.appId, at: r.at, held: r.shown || r.calls || r.working })) });
      return apps.length ? act({ id, apps, open: openRows.value.length }, { label: apps.length === 1 ? "Close it" : `Close those ${apps.length}` }) : bare("Close the open apps you have not used for a day.", "Nothing to close now");
    }
  }
}

const LISTED: readonly MomentId[] = [...NEXT_IDS, "beside", "lastApp", "pin", "widget", "arrangement", "quiet", "closeUnused"];
/** A list is easy to take in up to about this many rows (docs/dev/SIMPLE_FIRST.md). */
const ROWS = 6;
/**
 * The tips that have shown here, then ones the person can try now, the most useful first and only as many as keep the list short.
 * One they already know how to do, and that never showed, is left out.
 */
export function tipRows(): { seen: TipRow[]; now: TipRow[] } {
  const m = momentMemory.value;
  const hints = HINT_IDS.flatMap((id): TipRow[] => {
    const chord = keyFor(HINTS[id].cmd);
    if (!chord) return [];
    const l = hintLine(id, chord, shortcutOs);
    return [{ id, text: l.lead, keys: l.keys, spokenKeys: l.spokenKeys, seen: hintMemory.value.seen.includes(id), action: HINT_ACTIONS[id]() }];
  });
  const moments = LISTED.map((id): TipRow => ({ id, ...momentRow(id), seen: m.shown.includes(id) }));
  const rows = [...moments, ...hints];
  const seen = rows.filter((r) => r.seen);
  const known = (r: TipRow) => m.done.includes(r.id as MomentId) || (r.id === "arrangement" && savedLayouts.value.length > 0);
  return { seen, now: rows.filter((r) => !r.seen && !isNext(r.id) && r.action && !known(r)).slice(0, Math.max(2, ROWS - seen.length)) };
}
