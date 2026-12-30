// Canvas and a project's own board (Labs: `labs.projects`; docs/design/projects.md, "On a board"). While a Canvas view has the board of a
// project open, that view hears what is in that one project, so it can offer what is new; it hears `{}` once when the board is no longer the
// one open there, someone else may be looking, or the lab is off. Every other view of Canvas, and every other app, hears nothing.
// The other way, Canvas says which board the person just made in it, and it goes in the project the window is in.
import { effect } from "@preact/signals";
import { BOARD_ASK, BOARD_ASKED, BOARD_MADE, BOARD_TOLD, type BoardWord } from "@mini/types/projectBoard";
import { sameContext } from "../state/contextSwitch";
import { labProjects } from "../state/labSignals";
import { liveFrames } from "../state/liveFrames";
import { CANVAS_APP, wordOf } from "../state/projectBoard";
import { currentProject, expectMade, onlyYou, projects, projectsLocked } from "../state/projectsStore";
import { appName, entries } from "../state/sidebar";
import { activeContext } from "../state/store";
import { viewForgot, viewRows } from "../state/viewRows";
import { allFrames, onFrameReady, post, tapFrameMessages, type FrameCtx } from "./bridge";
import { canLayOut, openProjectBoard } from "./sidebar/projectBoard";

/** A view of Canvas that works in the workspace in front: one kept from another workspace, or shown beside it, is not this project's. */
const here = (ctx: FrameCtx): boolean => ctx.appId === CANVAS_APP && (!ctx.context || !activeContext.value || sameContext(ctx.context, activeContext.value));

/** What this view may be told now, or null for nothing. */
function wordFor(ctx: FrameCtx): BoardWord | null {
  if (!labProjects.value || projectsLocked.value || !onlyYou.value || !here(ctx)) return null;
  const board = viewRows.value.get(ctx.itemId);
  const p = board ? projects.value.find((x) => x.board === board) : undefined;
  return p?.board ? wordOf({ ...p, board: p.board }, entries.value, appName) : null;
}

const EMPTY = "{}";
const told = new WeakMap<FrameCtx, string>();
function tell(ctx: FrameCtx): void {
  if (!ctx.ready || ctx.appId !== CANVAS_APP) return;
  const word = wordFor(ctx) ?? {}, sig = JSON.stringify(word);
  if ((told.get(ctx) ?? EMPTY) === sig) return;
  told.set(ctx, sig);
  post(ctx, { type: "command", name: BOARD_TOLD, args: word });
}

let wired = false;
/** Idempotent. */
export function wireProjectBoardFrames(): void {
  if (wired) return;
  wired = true;
  effect(() => {
    // Read here, not only in tell(): a view that is not ready yet reads nothing there, and nothing would wake this for it later.
    void liveFrames.value; void labProjects.value; void onlyYou.value; void projectsLocked.value; void activeContext.value;
    void viewRows.value; void projects.value; void entries.value;
    for (const ctx of allFrames()) tell(ctx);
  });
  // A new document starts knowing nothing, and what the last one had open no longer holds: Canvas says it again once it has a board.
  onFrameReady((ctx) => {
    if (ctx.appId !== CANVAS_APP) return;
    told.delete(ctx);
    viewForgot(ctx.itemId);
    tell(ctx);
  });
  // "Lay out pages…" in Canvas, with a project chosen: the same as "Lay out on a board" in the project's own menu, for a view in sight.
  tapFrameMessages((ctx, msg) => {
    if (msg.type !== BOARD_ASK || !ctx.ready || !here(ctx)) return;
    const asked = msg.name?.toLowerCase() ?? "", locked = !labProjects.peek() || projectsLocked.peek() || !onlyYou.peek();
    const p = locked ? undefined : asked ? projects.peek().find((x) => x.name.trim().toLowerCase() === asked) : currentProject.peek(), ok = !!p && canLayOut(p);
    post(ctx, { type: "command", name: BOARD_ASKED, args: { ok } });
    if (p && ok) void openProjectBoard(p.id);
  });
  tapFrameMessages((ctx, msg) => {
    if (msg.type !== BOARD_MADE || !labProjects.peek() || projectsLocked.peek() || !here(ctx)) return;
    const p = currentProject.peek();
    if (p) expectMade(p.id, CANVAS_APP, msg.board, true);
  });
}
