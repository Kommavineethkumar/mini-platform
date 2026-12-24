// "Keep pages I open here" (labs.projects; docs/design/projects.md), the live half. While the person is in a project that has it on, the
// Browser is told so (`labs.projects.keep {on}`, no name) and answers with the id of each tab the person opens there themselves
// (`project.opened`): only it knows a typed address from a link another app sent. Which page is in front, for how long, and whether it may
// go in is the shell's (state/projectKeep.ts). Off, while presenting or locked, or with someone beside the person, nothing is said or heard.
import { computed, effect, untracked } from "@preact/signals";
import { KEEP_LAB, OPENED_SAID } from "@mini/types/projectPick";
import { labProjects } from "../state/labSignals";
import { liveFrames } from "../state/liveFrames";
import { stay, stayingOn, type Stay } from "../state/projectKeep";
import type { Project } from "../state/projects";
import { currentProject, isRefused, keepPage, onlyYou, projectsLocked, visit } from "../state/projectsStore";
import { entries } from "../state/sidebar";
import { activeContext } from "../state/store";
import { allFrames, onFrameReady, post, tapFrameMessages, type FrameCtx } from "./bridge";
import { BROWSER_APP } from "./premendedPortal";

/** The project the person is in, while it keeps what they open and nobody else may be looking. */
const keeping = computed<Project | null>(() => (labProjects.value && !projectsLocked.value && onlyYou.value && currentProject.value?.keep ? currentProject.value : null));

const told = new WeakMap<FrameCtx, boolean>();
function tell(ctx: FrameCtx, on: boolean): void {
  if (!ctx.ready || ctx.appId !== BROWSER_APP || (told.get(ctx) ?? false) === on) return;
  told.set(ctx, on);
  post(ctx, { type: "command", name: KEEP_LAB, args: { on } });
}

/** The tabs the person opened, in which visit to which project, and whether the first one was said. */
let here: { visit: object; project: string; opened: Set<string>; said: boolean } | null = null;
let staying: Stay | null = null;
let timer: ReturnType<typeof setTimeout> | undefined;

function look(): void {
  clearTimeout(timer);
  const p = keeping.peek(), v = visit.peek();
  if (!p) { here = null; staying = null; return; }
  if (here?.visit !== v || here.project !== p.id) here = { visit: v, project: p.id, opened: new Set(), said: false };
  // Once a tab is in, it is the person's to take out, in this window or another: it is never put in a second time.
  for (const i of p.items) if (i.appId === BROWSER_APP) here.opened.delete(i.id);
  const front = document.visibilityState === "hidden" ? undefined : entries.peek().find((e) => e.selected);
  const next = stay(staying, stayingOn(p, front, BROWSER_APP, { opened: here.opened, refused: isRefused }), Date.now());
  staying = next.stay;
  if (!staying) return;
  if (next.left > 0) { timer = setTimeout(look, next.left); return; }
  staying = null;
  if (front && keepPage(p.id, front, !here.said)) here.said = true;
}

let wired = false;
/** Idempotent. */
export function wireProjectKeepFrames(): void {
  if (wired) return;
  wired = true;
  effect(() => {
    const on = !!keeping.value;
    void liveFrames.value;
    for (const ctx of allFrames()) tell(ctx, on);
  });
  // With the choice off the sidebar is not even read here.
  effect(() => { if (keeping.value) { void visit.value; void entries.value; } untracked(look); });
  document.addEventListener("visibilitychange", look);
  onFrameReady((ctx) => { told.delete(ctx); tell(ctx, !!keeping.peek()); });
  tapFrameMessages((ctx, msg) => {
    const workspace = activeContext.peek()?.workspace;
    if (msg.type !== OPENED_SAID || ctx.appId !== BROWSER_APP || !keeping.peek() || !workspace || ctx.context?.workspace !== workspace) return;
    here?.opened.add(msg.id);
    look();
  });
}
