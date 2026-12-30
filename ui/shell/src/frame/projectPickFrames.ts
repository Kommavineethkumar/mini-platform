// "Add to project…" from inside an app (Labs: `labs.projects`; docs/design/projects.md, "From inside an app"). An app in `MAY_PICK` is told
// only that it may offer the command. When the person uses it, the app names its own things and the shell opens the sidebar's own picker over
// it (sidebar/ProjectPanels.tsx): adding is the person's press there, and the app never hears of it. A drag from the app's list is taken
// by the projects in the sidebar the same way (`projectCarry`, sidebar/Projects.tsx).
//
// Whose things they are comes from the frame, never from the message. Only the frame the person is using may open the picker, only for the
// workspace in front, and nothing is said or heard with the lab off, while presenting or locked, or with someone beside the person.
//
// Schedule is one of them while events have a place in projects (Labs: `labs.projectEvents`). It alone may say `here`: an event the person
// just made, while it shows only the events of the project the window is in, goes in that project (docs/design/projects.md, "Events").
import * as MINI from "@mini/types/appIds";
import { effect } from "@preact/signals";
import { CARRY_SAID, PICK_ASKED, PICK_LAB, type PickItem } from "@mini/types/projectPick";
import { labProjectEvents, labProjects } from "../state/labSignals";
import { toShellRect } from "../state/lasso";
import { liveFrames } from "../state/liveFrames";
import { SCHEDULE_APP } from "../state/projects";
import { addToProject, currentProject, onlyYou, projectCarry, projectPick, projectsLocked } from "../state/projectsStore";
import { entries } from "../state/sidebar";
import type { SbEntry } from "../state/sidebarModel";
import { activeContext } from "../state/store";
import { allFrames, onFrameReady, post, tapFrameMessages, type FrameCtx } from "./bridge";
import { frameHasKeyboard } from "./runKeys";

/**
 * The apps that may ask. To add one: put its id here, call `watchProjectPick` and `addToProject` in it (@mini/kit projectPick.ts), and
 * give the ids its own sidebar rows have, which must open again from `sidebar.activate` when the thing is closed. One that has private
 * things must leave them out itself: the shell knows a row is private only while it is listed.
 */
export const MAY_PICK: ReadonlySet<string> = new Set([MINI.files, MINI.reader, MINI.teamboard]);

const mayPick = (appId: string) => MAY_PICK.has(appId) || (appId === SCHEDULE_APP && labProjectEvents.value);
const on = () => labProjects.value && !projectsLocked.value && onlyYou.value;
const told = new WeakMap<FrameCtx, boolean>();
function tell(ctx: FrameCtx, may: boolean): void {
  const now = may && mayPick(ctx.appId);
  if (!ctx.ready || (told.get(ctx) ?? false) === now) return;
  told.set(ctx, now);
  post(ctx, { type: "command", name: PICK_LAB, args: { on: now } });
}

/** The app's things as rows: the one the sidebar lists, else one with the id and name the app gave. `place`: the schedule an event is on. */
export function rowsOf(appId: string, items: readonly PickItem[], place?: string): SbEntry[] {
  const live = entries.peek();
  return items.map(({ id, title }) => live.find((e) => e.appId === appId && e.id === id) ?? { appId, id, kind: "item", title: title || "Untitled", ...(place && !id.startsWith("me:") ? { place } : {}) });
}

const WIDTH = 244, DROP = 56;
/** Where the picker opens: where the app's menu was, inside its view, else near the top of the view. */
function placeOver(at: { x: number; y: number } | undefined): { x: number; y: number } {
  const el = document.activeElement as HTMLElement | null, r = el?.getBoundingClientRect();
  if (!el || !r) return { x: 0, y: 0 };
  if (!at) return { x: r.left + Math.max(0, (r.width - WIDTH) / 2), y: r.top + Math.min(DROP, r.height) };
  const { x, y } = toShellRect(r, { w: el.offsetWidth, h: el.offsetHeight }, { ...at, w: 0, h: 0 });
  return { x, y };
}

let wired = false;
/** Idempotent. */
export function wireProjectPickFrames(): void {
  if (wired) return;
  wired = true;
  effect(() => {
    const now = on();
    void liveFrames.value; void labProjectEvents.value;
    for (const ctx of allFrames()) tell(ctx, now);
    if (!now) { projectCarry.value = []; projectPick.value = null; }
  });
  onFrameReady((ctx) => { told.delete(ctx); tell(ctx, on()); });
  tapFrameMessages((ctx, msg) => {
    if ((msg.type !== PICK_ASKED && msg.type !== CARRY_SAID) || !mayPick(ctx.appId)) return;
    if (msg.type === CARRY_SAID && !msg.items.length) { projectCarry.value = []; return; }
    const workspace = activeContext.peek()?.workspace;
    if (!on() || !workspace || ctx.context?.workspace !== workspace) return;
    if (msg.type === CARRY_SAID) { projectCarry.value = rowsOf(ctx.appId, msg.items); return; }
    const rows = rowsOf(ctx.appId, msg.items, ctx.appId === SCHEDULE_APP ? ctx.context?.project : undefined);
    if (msg.here) {
      const p = ctx.appId === SCHEDULE_APP ? currentProject.peek() : null;
      if (p) addToProject(p.id, rows);
    } else if (frameHasKeyboard(ctx)) projectPick.value = { rows, ...placeOver(msg.at) };
  });
  // A frame that went away in the middle of a drag never says it is over: the pointer moves here again only once it is.
  window.addEventListener("pointermove", () => { if (projectCarry.peek().length) projectCarry.value = []; }, { passive: true });
}
