// What the shell hears from Terminal about its sessions (Labs: `labs.projectdesk`; docs/design/projects.md, "In Terminal"): which project
// each running one is of, for the sidebar (state/projectSessions.ts), and the ask for a project's variables in one that Terminal just
// started. Only a Terminal frame of the workspace in front is heard, only of projects the person has, and all of it is forgotten when the
// frame goes, the workspace changes or the switch is off. Terminal never gets a variable's name or value: the shell types the line that
// sets them, as the sidebar's "New terminal" does (sidebar/projectSetup.ts).
import { effect } from "@preact/signals";
import { labProjectDesk, labProjects } from "../state/labSignals";
import { liveFrames } from "../state/liveFrames";
import { deskId, sessionsSaid, TERMINAL_APP, tellPutsTo } from "../state/projectSessions";
import { onlyYou, projects, projectsLocked } from "../state/projectsStore";
import { activeWorkspaceId } from "../state/store";
import { allFrames, onFrameReady, post, tapFrameMessages, type FrameCtx } from "./bridge";
import { setVariables } from "./sidebar/projectSetup";

const on = () => labProjectDesk.value && labProjects.value && !projectsLocked.value;
/** What each Terminal said, the one that spoke last at the end. */
const said = new Map<FrameCtx, ReadonlyMap<string, string>>();
/** Sessions whose variables were asked for: once each. */
const given = new Set<string>();
const show = () => {
  const all = new Map([...said.values()].flatMap((m) => [...m])), was = sessionsSaid.peek();
  if (all.size !== was.size || [...all].some(([s, p]) => was.get(s) !== p)) sessionsSaid.value = all;
  for (const s of given) if (!all.has(s)) given.delete(s); // it ended: another may get its id
};
const forget = (gone: (ctx: FrameCtx) => boolean) => { for (const ctx of [...said.keys()]) if (gone(ctx)) said.delete(ctx); show(); };

async function giveVariables(ctx: FrameCtx, session: string, project: string): Promise<void> {
  const p = projects.peek().find((x) => deskId(x) === project), env = p?.env;
  // Its value shows in the terminal as it is typed, so not while someone else may be looking.
  const may = !!env?.vars.length && onlyYou.peek() && said.get(ctx)?.get(session) === project && !given.has(session);
  if (may) given.add(session);
  const set = may && (await setVariables(session, env));
  post(ctx, { type: "command", name: "labs.projectDesk.vars", args: { session, set } });
}

let wired = false;
/** Idempotent. */
export function wireProjectSessionFrames(): void {
  if (wired) return;
  wired = true;
  let workspace = activeWorkspaceId.peek();
  effect(() => {
    const now = on(), ws = activeWorkspaceId.value;
    void liveFrames.value;
    const live = new Set(allFrames()), moved = ws !== workspace;
    workspace = ws;
    forget((ctx) => !now || moved || !live.has(ctx));
  });
  // A new document has said nothing yet.
  onFrameReady((ctx) => { if (said.has(ctx)) forget((x) => x === ctx); });
  tellPutsTo((put) => {
    for (const ctx of allFrames()) {
      if (ctx.appId !== TERMINAL_APP || !ctx.ready || ctx.context?.workspace !== activeWorkspaceId.peek()) continue;
      // What it said is changed with it, so another word of another Terminal does not bring the row back.
      const own = new Map(said.get(ctx));
      for (const s of put.sessions) if (put.in) own.set(s, put.project); else if (own.get(s) === put.project) own.delete(s);
      if (said.has(ctx)) said.set(ctx, own);
      post(ctx, { type: "command", name: "labs.projectDesk.put", args: { workspace: activeWorkspaceId.peek(), ...put } });
    }
  });
  tapFrameMessages((ctx, msg) => {
    if ((msg.type !== "project.sessions" && msg.type !== "project.vars") || ctx.appId !== TERMINAL_APP || !on() || ctx.context?.workspace !== activeWorkspaceId.peek()) return;
    if (msg.type === "project.vars") { void giveVariables(ctx, msg.session, msg.project); return; }
    const known = new Set(projects.peek().map(deskId));
    said.delete(ctx);
    said.set(ctx, new Map(msg.sessions.filter(([, p]) => known.has(p))));
    show();
  });
}
