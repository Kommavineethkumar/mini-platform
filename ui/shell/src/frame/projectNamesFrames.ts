// The Agent looks up names in the person's projects (Labs: `labs.projects`; docs/design/projects.md, "What the Agent sees"). The shell tells
// the Agent's views only that there is something to look up, and answers a look with names (state/projectNames.ts): no address, id, path or
// contents. Only an Agent frame is heard, only with the lab on, and never while someone else may be looking.
import { effect } from "@preact/signals";
import { NAMES_ASKED, NAMES_LAB, NAMES_TOLD, PAIR_ASKED, PAIR_TOLD, type PairAnswer, plainName } from "@mini/types/projectNames";
import { AGENT_APP } from "../state/labs";
import { labProjects } from "../state/labSignals";
import { liveFrames } from "../state/liveFrames";
import { briefingOf, namesFor, pairFor } from "../state/projectNames";
import { paired } from "../state/projects";
import { currentProject, onlyYou, pairUp, projects, projectsLocked } from "../state/projectsStore";
import { appName } from "../state/sidebar";
import { activeContext } from "../state/store";
import { allFrames, onFrameReady, post, tapFrameMessages, type FrameCtx } from "./bridge";

const on = () => labProjects.value && !projectsLocked.value && projects.value.length > 0;
const told = new WeakMap<FrameCtx, boolean>();
function tell(ctx: FrameCtx, now: boolean): void {
  if (!ctx.ready || ctx.appId !== AGENT_APP || (told.get(ctx) ?? false) === now) return;
  told.set(ctx, now);
  post(ctx, { type: "command", name: NAMES_LAB, args: { on: now } });
}

/** May the chat ask that project. `allow` is the person's press on the Agent's card, and is kept for the two. */
function pairAnswer(chat: string, project: string, allow: boolean): PairAnswer {
  if (!onlyYou.peek()) return { problem: "hidden" };
  const find = () => pairFor(projects.peek(), currentProject.peek()?.id, chat, project);
  let r = find();
  if ("problem" in r) return r;
  if (allow && !paired(r.from, r.to)) {
    pairUp(r.from.id, r.to.id, true);
    r = find();
    if ("problem" in r) return r;
  }
  const names = { from: plainName(r.from.name), to: plainName(r.to.name) };
  return paired(r.from, r.to) ? { ...names, allowed: true, brief: briefingOf(r.to, appName) } : { ...names, allowed: false };
}

let wired = false;
/** Idempotent. */
export function wireProjectNamesFrames(): void {
  if (wired) return;
  wired = true;
  effect(() => {
    const now = on();
    void liveFrames.value;
    for (const ctx of allFrames()) tell(ctx, now);
  });
  onFrameReady((ctx) => { told.delete(ctx); tell(ctx, on()); });
  tapFrameMessages((ctx, msg) => {
    if (msg.type === PAIR_ASKED && ctx.appId === AGENT_APP && on()) {
      const answer: PairAnswer = msg.workspace && msg.workspace !== activeContext.peek()?.workspace ? { problem: "elsewhere" } : pairAnswer(msg.chat, msg.project, !!msg.allow);
      post(ctx, { type: "command", name: PAIR_TOLD, args: { re: msg.id, answer } });
      return;
    }
    if (msg.type !== NAMES_ASKED || ctx.appId !== AGENT_APP || !on()) return;
    const answer = msg.workspace && msg.workspace !== activeContext.peek()?.workspace ? { problem: "elsewhere" as const }
      : onlyYou.peek() ? namesFor(projects.peek(), currentProject.peek()?.id, msg.project, appName) : { problem: "hidden" as const };
    post(ctx, { type: "command", name: NAMES_TOLD, args: { re: msg.id, answer } });
  });
}
