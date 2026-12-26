// The command bar with nothing typed (opening.ts): what goes in each part, and what a person does with a part from its heading or
// from the Actions menu of a row in it.
import { useMemo, useRef } from "preact/hooks";
import * as MINI from "@mini/types/appIds";
import { changeOpening, habits, isLeftOut, leaveOut, leftOut, movedSection, noteRun, openingLayout, pinnedSection, reloadOpening, sectionsShown, SECTION_NAME, shownSection, usualNow, type SectionId } from "../../state/openingView";
import type { Thing } from "../../state/dayGlance";
import { takesBack } from "../../state/launcherUndo";
import type { PaletteItem } from "../../state/rank";
import { openedOn, type Opened } from "../../state/openedLately";
import { recents, toast } from "../../state/store";
import type { RowAction } from "../picker/Actions";
import type { PaletteGroup } from "./bar";
import type { LateAfter } from "./useNextUp";
import { AGAIN_MAX, USUAL_MAX, arrange, lastOpen, laterRows, sectionOf } from "./opening";

const KINDS = { [MINI.notes]: "note", [MINI.browser]: "tab", [MINI.agent]: "chat" } as const;
const NONE: PaletteItem[] = [];

export function useOpening({ on, opening, all, today, shownNext, late, selected, isOpen, rows, rowsRead, arrangeAll }: {
  /** Nothing typed, everything looked in, unlocked. */
  on: boolean; opening: number; all: readonly PaletteItem[];
  /** Today and tomorrow, as Schedule answered (useNextUp.ts), and the event that "Next" shows. */
  today: readonly Thing[]; shownNext: string | undefined; late: LateAfter; selected: () => string | null;
  isOpen: (appId: string, viewId: string) => boolean;
  rows: () => Parameters<typeof lastOpen>[0];
  /** Goes up when they were read from the host: this window may not hold them as it is drawn. */
  rowsRead: number;
  /** Open the page where all of it is arranged. */
  arrangeAll: () => void;
}) {
  useMemo(reloadOpening, [opening]);
  const layout = openingLayout.value, kept = habits.value;
  const shows = (s: SectionId) => on && layout.on && !layout.hidden.includes(s);
  // The floating launcher follows no changes, and a window whose sidebar was never shown has no rows: they come once it is drawn.
  const came = useRef<{ opening: number; read: number; had: boolean; after: string | null }>({ opening: -1, read: 0, had: false, after: null });
  if (came.current.opening !== opening) came.current = { opening, read: rowsRead, had: rows().length > 0, after: null };
  if (!came.current.had && came.current.read !== rowsRead) came.current = { ...came.current, had: true, after: selected() };
  const usual = useMemo(() => { if (!shows("usual")) return NONE; const by = new Map(all.map((i) => [i.id, i])); return usualNow(kept, Date.now(), USUAL_MAX).flatMap((id) => by.get(id) ?? []); }, [on, layout, kept, all, opening]);
  const later = useMemo(() => (shows("later") ? laterRows(today, shownNext, Date.now()) : NONE), [on, layout, today, shownNext, opening]);
  const does = (to: Parameters<typeof changeOpening>[0], said: string, done: string) => {
    const was = openingLayout.peek();
    changeOpening(to);
    toast(`${said}.`, { icon: "check", action: "Undo", onAction: takesBack(said, () => { changeOpening(() => was); return Promise.resolve(true); }, { done }) });
  };
  const verbs = (s: SectionId, among: readonly SectionId[]): RowAction[] => {
    const name = SECTION_NAME[s], pinned = layout.pinned.includes(s), peers = among.filter((x) => layout.pinned.includes(x) === pinned), at = peers.indexOf(s);
    return [
      { id: "part-pin", title: pinned ? `Unpin “${name}”` : `Keep “${name}” at the top`, icon: "pin", run: () => changeOpening((l) => pinnedSection(l, s, !pinned)) },
      ...(at > 0 ? [{ id: "part-up", title: `Move “${name}” up`, icon: "up", run: () => changeOpening((l) => movedSection(l, s, -1, among)) }] : []),
      ...(at >= 0 && at < peers.length - 1 ? [{ id: "part-down", title: `Move “${name}” down`, icon: "down", run: () => changeOpening((l) => movedSection(l, s, 1, among)) }] : []),
      { id: "part-hide", title: `Hide “${name}”`, icon: "eyeoff", run: () => does((l) => shownSection(l, s, false), `Hid “${name}” from the command bar`, `“${name}” is in the command bar again.`) },
      { id: "part-all", title: "Arrange all of this…", icon: "sliders", run: arrangeAll },
    ];
  };
  const seen = (groups: readonly PaletteGroup[]) => groups.flatMap((g) => sectionOf(g) ?? []);
  return {
    /** The things that were open last join those opened from here; an app that was closed comes back by its own row. */
    again: (opened: readonly Opened[], ws: string): { things: Opened[]; apps: PaletteItem[] } => {
      if (!shows("again") || !openedOn.value) return { things: [], apps: [] };
      const have = new Set<string>(), things = [...opened, ...lastOpen(rows(), KINDS, ws).filter((x) => !isLeftOut(leftOut.value, x.id, x.at))].sort((a, b) => b.at - a.at).filter((x) => !have.has(x.id) && have.add(x.id)).slice(0, AGAIN_MAX - 1);
      const by = new Map(all.map((i) => [i.id, i])), names = new Set(things.map((h) => h.appId));
      const apps = recents.value.filter((r) => !isOpen(r.appId, r.viewId) && !names.has(r.appId)).flatMap((r) => by.get(`view:${r.appId}/${r.viewId}`) ?? by.get(`app:${r.appId}`) ?? []).slice(0, AGAIN_MAX - things.length);
      return { things, apps };
    },
    place: (groups: PaletteGroup[]): PaletteGroup[] => (on ? arrange(groups, layout, { later, usual, late: { ...late, again: came.current.after } }) : groups),
    menu: (g: PaletteGroup, groups: readonly PaletteGroup[]): RowAction[] | null => { const s = on && layout.on ? sectionOf(g) : null; return s && verbs(s, sectionsShown(layout).filter((x) => seen(groups).includes(x))); },
    /** "Remove from this list": off also for the sidebar's own rows. */
    leaveOut: (id: string) => leaveOut(id),
    note: (it: PaletteItem) => noteRun(it.id),
  };
}
/** Whether "Pick up again" is listed, so the sidebar's rows are wanted where a window does not hold them. */
export const wantsLastOpen = (isOn: (appId: string) => boolean): boolean => openingLayout.value.on && !openingLayout.value.hidden.includes("again") && openedOn.value && Object.keys(KINDS).some(isOn);
