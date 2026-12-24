// "Add to project…" from inside an app (Labs: `labs.projects`; docs/design/projects.md, "From inside an app"). An app in `MAY_PICK` is told
// only that it may offer the command. When the person uses it, the app names its own things and the shell opens the sidebar's own picker over
// it (sidebar/ProjectPanels.tsx): adding is the person's press there, and the app never hears of it. A drag from the app's list is taken
// by the projects in the sidebar the same way (`projectCarry`, sidebar/Projects.tsx).
//
// Whose things they are comes from the frame, never from the message. Only the frame the person is using may open the picker, only for the
// workspace in front, and nothing is said or heard with the lab off, while presenting or locked, or with someone beside the person.
//
// The Browser alone may name a page by its address (a link, a bookmark, a page visited), and is held to more: nothing while a private or
// an agent's tab is in front, no agent's tab, and no tab the sidebar does not list (`mayName`).
import { effect } from "@preact/signals";
import { CARRY_SAID, PICK_ASKED, PICK_LAB, type PickItem } from "@mini/types/projectPick";
import { labProjects } from "../state/labSignals";
import { toShellRect } from "../state/lasso";
import { liveFrames } from "../state/liveFrames";
import { onlyYou, projectCarry, projectPick, projectsLocked } from "../state/projectsStore";
import { entries } from "../state/sidebar";
import { isPrivateTab } from "../state/projects";
import type { SbEntry } from "../state/sidebarModel";
import { activeContext } from "../state/store";
import { allFrames, onFrameReady, post, tapFrameMessages, type FrameCtx } from "./bridge";
import { BROWSER_APP } from "./premendedPortal";
import { frameHasKeyboard } from "./runKeys";

/**
 * The apps that may ask. To add one: put its id here, call `watchProjectPick` and `addToProject` in it (@mini/kit projectPick.ts), and
 * give the ids its own sidebar rows have, which must open again from `sidebar.activate` when the thing is closed. One that has private
 * things must leave them out itself: the shell knows a row is private only while it is listed.
 */
export const MAY_PICK: ReadonlySet<string> = new Set(["dev.mini.files", "dev.mini.reader", BROWSER_APP]);

const on = () => labProjects.value && !projectsLocked.value && onlyYou.value;
const told = new WeakMap<FrameCtx, boolean>();
function tell(ctx: FrameCtx, now: boolean): void {
  if (!ctx.ready || !MAY_PICK.has(ctx.appId) || (told.get(ctx) ?? false) === now) return;
  told.set(ctx, now);
  post(ctx, { type: "command", name: PICK_LAB, args: { on: now } });
}

/**
 * The app's things as rows: the one the sidebar lists, else one with the id and name the app gave. A page named by its address is a
 * tab that is not open, as one found by the project's own search is (state/projectSearch.ts).
 */
export function rowsOf(appId: string, items: readonly PickItem[]): SbEntry[] {
  const live = entries.peek();
  return items.map(({ id, title, url }) => url ? { appId, id, kind: "tab" as const, title: title || "Untitled", url }
    : live.find((e) => e.appId === appId && e.id === id) ?? { appId, id, kind: "item", title: title || "Untitled" });
}

/** What the Browser may name now. Another app may not name an address at all. */
function mayName(appId: string, items: readonly PickItem[]): boolean {
  if (appId !== BROWSER_APP) return items.every((i) => !i.url);
  const tabs = entries.peek().filter((e) => e.appId === BROWSER_APP);
  const front = tabs.find((e) => e.selected);
  if (front && (isPrivateTab(front) || front.state?.agent)) return false;
  return items.every((i) => !!i.url || tabs.some((e) => e.id === i.id && !e.state?.agent));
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
    void liveFrames.value;
    for (const ctx of allFrames()) tell(ctx, now);
    if (!now) projectCarry.value = [];
  });
  onFrameReady((ctx) => { told.delete(ctx); tell(ctx, on()); });
  tapFrameMessages((ctx, msg) => {
    if ((msg.type !== PICK_ASKED && msg.type !== CARRY_SAID) || !MAY_PICK.has(ctx.appId)) return;
    if (msg.type === CARRY_SAID && !msg.items.length) { projectCarry.value = []; return; }
    const workspace = activeContext.peek()?.workspace;
    if (!on() || !workspace || ctx.context?.workspace !== workspace || !mayName(ctx.appId, msg.items)) return;
    if (msg.type === CARRY_SAID) { projectCarry.value = rowsOf(ctx.appId, msg.items); return; }
    if (frameHasKeyboard(ctx)) projectPick.value = { rows: rowsOf(ctx.appId, msg.items), ...placeOver(msg.at) };
  });
  // A frame that went away in the middle of a drag never says it is over: the pointer moves here again only once it is.
  window.addEventListener("pointermove", () => { if (projectCarry.peek().length) projectCarry.value = []; }, { passive: true });
}
