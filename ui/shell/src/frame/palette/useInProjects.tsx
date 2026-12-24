// Finding by project (labs.projects; docs/design/projects.md, "Finding") as the palette uses it: "In Kitchen" in its list, the quiet mark on a
// row that is in a project, the row for a project of another workspace, and what a press on one of them does. Palette.tsx holds the state.
//
// All of it is this window's own: no app and no agent is asked or told. None of it is there with the lab off, while Mini is presenting or
// locked, or with someone beside the person; nor in the floating launcher or a window of its own, which can't tell who is looking.
import { useCallback, useMemo } from "preact/hooks";
import { computed } from "@preact/signals";
import { labProjects } from "../../state/labSignals";
import { findInProjects, inWhich, inWords, whereabouts, type Finding, type InProject } from "../../state/projectFind";
import { findElsewhere, openElsewhere, readElsewhere } from "../../state/projectsElsewhere";
import { heldBy, projectColor } from "../../state/projects";
import { currentProject, onlyYou, openKept, projects, projectsLocked } from "../../state/projectsStore";
import type { PaletteItem } from "../../state/rank";
import { appName, entries } from "../../state/sidebar";
import { contexts, isRuntimeWindow } from "../../state/store";
import { focusFrontView } from "../focusReturn";
import type { RowAction } from "../picker/Actions";
import { PROJECT_OPEN } from "../projectsCommands";
import { sidebarCommand } from "../sidebar/commands";
import type { PaletteGroup } from "./bar";
import { elsewhereOf, inProjectOf, keysOfRow, OPENS_ROW, placeInProjects, twinOf } from "./inProjects";
import "./inProjects.css";

const NONE: Finding = { found: [], looked: 0 };
/** Made once for what the projects hold, and only when a row is drawn. */
const where = computed(() => whereabouts(projects.value));

export interface InProjects {
  /** Something was found in a project, here or in another workspace. */
  any: boolean;
  place: (groups: PaletteGroup[]) => PaletteGroup[];
  /** The mark on an ordinary row; null for one that is in no project. */
  mark: (it: PaletteItem) => preact.JSX.Element | null;
  /** Where the row `gone` went when the list no longer has it, or -1. */
  twin: (gone: string, now: readonly PaletteItem[]) => number;
}

/**
 * `on`: the search is of everything, and Mini is not locked. `settled`: the apps have answered for these words, so what is missing here is
 * missing. `opening` changes each time the palette is shown.
 */
export function useInProjects(o: { on: boolean; locked: boolean; standalone: boolean; q: string; rows: readonly PaletteItem[]; settled: boolean; opening: number }): InProjects {
  const lab = labProjects.value && !o.standalone && !o.locked && !isRuntimeWindow;
  const may = lab && !projectsLocked.value && onlyYou.value, on = may && o.on;
  const list = on ? projects.value : null, current = may ? currentProject.value?.id : undefined, q = o.q.trim();
  const finding = useMemo<Finding>(() => {
    if (!list || !q) return NONE;
    const r = findInProjects(list, q, current ? { current } : {});
    // What its app keeps private now is not named, whatever it was called when it went in.
    const shown = r.found.flatMap((f): InProject[] => {
      const items = heldBy({ items: f.items }, entries.peek()).filter((h) => !h.live?.private && !h.live?.redacted).map((h) => h.item);
      return items.length || f.alone ? [{ ...f, items }] : [];
    });
    return { ...r, found: shown };
  }, [list, q, current]);
  // The other workspaces' projects are read once for each time the palette is open, and let go of with it.
  const tree = contexts.value;
  const kept = useMemo(() => (on ? readElsewhere(tree) : []), [on, tree, o.opening]);
  const elsewhere = useMemo(() => (kept.length && q.length > 1 && !finding.found.length ? findElsewhere(kept, q, tree?.active) : null), [kept, q, finding, tree]);
  const place = useCallback((groups: PaletteGroup[]) => (!finding.found.length && !elsewhere ? groups : placeInProjects(groups, {
    query: q, finding, elsewhere: o.settled ? elsewhere : null, appName, opens: (id) => o.rows.find((i) => i.id === `${OPENS_ROW}${id}`),
  })), [finding, elsewhere, o.settled, o.rows, q]);
  const mark = (it: PaletteItem) => {
    const all = may ? where.value : null;
    const w = all?.size ? inWhich(all, keysOfRow(it), current) : null;
    return w && (
      <>
        <span class="sr-only">, {inWords(w)}</span>
        <span class="pal-in" aria-hidden="true" title={w.project.name} style={{ "--pj": projectColor(w.project) }}><i /><span>{w.project.name}</span>{w.more > 0 && <b class="num">+{w.more}</b>}</span>
      </>
    );
  };
  const twin = (gone: string, now: readonly PaletteItem[]) => twinOf(gone, projects.peek(), now);
  return { any: finding.found.length > 0 || !!elsewhere, place, mark, twin };
}

/** Return on one of these rows. False when it is another kind of row. */
export function runInProject(it: PaletteItem, d: { close: () => void; onStage: () => void }): boolean {
  const away = elsewhereOf(it), here = inProjectOf(it);
  if (away) { d.close(); void openElsewhere(away); return true; }
  if (!here) return false;
  d.close();
  // The row its app lists now, else the thing as the project keeps it.
  const live = heldBy({ items: [here.item] }, entries.peek())[0]?.live;
  void (live ? sidebarCommand(live, "activate") : openKept(here.project, here.item, (e) => sidebarCommand(e, "activate"))).then(() => { d.onStage(); focusFrontView(); });
  return true;
}
/** What Return does with one, for the foot; null for any other row. */
export const inProjectVerb = (it: PaletteItem | undefined): string | null => (inProjectOf(it) || elsewhereOf(it) ? "open" : null);
/** The Actions menu of one; null for any other row. */
export function inProjectActions(it: PaletteItem, d: { open: () => void; command: (name: string) => void; close: () => void }): RowAction[] | null {
  const here = inProjectOf(it);
  if (!here && !elsewhereOf(it)) return null;
  return [
    { id: "main", title: "Open", icon: here ? "right" : "layers", run: d.open },
    ...(here && here.project !== currentProject.peek()?.id ? [{ id: "project", title: `Open project: ${here.name}`, icon: "folder", run: () => { d.close(); d.command(`${PROJECT_OPEN}${here.project}`); } }] : []),
  ];
}
/** The line beside the list: what a press does, said before it for the one that moves the window. */
export function InProjectDetail({ it }: { it: PaletteItem }) {
  const away = elsewhereOf(it), here = inProjectOf(it);
  const says = away ? `Takes this window to ${away.label} and opens the project there.` : here ? `In ${here.name}. Opens in ${appName(here.item.appId)}.` : null;
  return says && <div class="muted pal-in-says">{says}</div>;
}
