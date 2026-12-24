// What the person's workspaces are called, for History by workspace in the Browser (Labs, the Browser's `labsWorkspaceHistory`;
// docs/design/history-by-workspace.md). An app knows only the workspace it is in, and the Browser's History lists pages of all of them. So
// the shell tells the Browser, and no other app, the id and name of each workspace the person can open now: one they left or signed out
// of is not among them, and neither is anything else about one. With the switch off nothing is said (`{}` once when it goes off), and
// while someone else may be looking (presenting, locked, someone beside the person) the ids are said without their names.
import { effect, signal } from "@preact/signals";
import type { ContextsTree, MiniEvent } from "@mini/types";
import { BROWSER_APP, labById, labOn, readLab } from "../state/labs";
import { liveFrames } from "../state/liveFrames";
import { onlyYou } from "../state/projectsStore";
import { contexts, eventTaps } from "../state/store";
import { allFrames, onFrameReady, post, type FrameCtx } from "./bridge";

/** The command the Browser listens for (apps/browser/src/core/historyWhere.ts `WORKSPACE_NAMES_COMMAND`). */
export const WORKSPACE_NAMES_COMMAND = "labs.workspaceNames";
const NAME_MAX = 80, WORKSPACES_MAX = 500;

export interface WorkspaceNamesWord { workspaces?: { id: string; name?: string }[] }
/** The word itself. Two workspaces of one name are told apart by their organization. */
export function workspaceNamesWord(on: boolean, tree: ContextsTree | null | undefined, named: boolean): WorkspaceNamesWord {
  if (!on || !tree) return {};
  const all = [
    ...tree.local.map((w) => ({ id: w.id, name: w.name, org: "" })),
    ...tree.accounts.filter((a) => a.status !== "signed_out" && a.status !== "pending_approval")
      .flatMap((a) => a.orgs.flatMap((o) => o.workspaces.map((w) => ({ id: w.id, name: w.name, org: o.name })))),
  ].slice(0, WORKSPACES_MAX);
  const times = new Map<string, number>();
  for (const w of all) times.set(w.name, (times.get(w.name) ?? 0) + 1);
  return { workspaces: all.map(({ id, name, org }) => (named ? { id, name: (org && (times.get(name) ?? 0) > 1 ? `${name} (${org})` : name).slice(0, NAME_MAX) } : { id })) };
}

const on = signal(false);
const EMPTY = "{}";
const told = new WeakMap<FrameCtx, string>();
function tell(ctx: FrameCtx): void {
  if (!ctx.ready || ctx.appId !== BROWSER_APP) return;
  const word = workspaceNamesWord(on.peek(), contexts.peek(), onlyYou.peek()), sig = JSON.stringify(word);
  if ((told.get(ctx) ?? EMPTY) === sig) return;
  told.set(ctx, sig);
  post(ctx, { type: "command", name: WORKSPACE_NAMES_COMMAND, args: word });
}

let undo: (() => void) | null = null;
/** Keep the Browser told. The switch is read once a Browser is open, and followed from then on. Idempotent. */
export function wireWorkspaceNamesFrames(): void {
  if (undo) return;
  let seq = 0, asked = false;
  const pull = () => {
    const lab = labById("workspacehistory");
    if (!lab) return;
    asked = true;
    const mine = ++seq;
    readLab(lab).then((v) => { if (mine === seq) on.value = v; }, () => { asked = false; });
  };
  const tap = (ev: MiniEvent) => {
    if (!asked || ev.type !== "app.settings" || ev.appId !== BROWSER_APP) return;
    if (ev.settings && typeof ev.settings === "object") { seq++; on.value = labOn((ev.settings as Record<string, unknown>).labsWorkspaceHistory); } else pull();
  };
  eventTaps.add(tap);
  const stop = effect(() => {
    void on.value; void contexts.value; void onlyYou.value; void liveFrames.value;
    for (const ctx of allFrames()) tell(ctx);
  });
  // A new document starts knowing nothing.
  const offReady = onFrameReady((ctx) => {
    if (ctx.appId !== BROWSER_APP) return;
    told.delete(ctx);
    if (!asked) pull();
    tell(ctx);
  });
  undo = () => { stop(); eventTaps.delete(tap); offReady(); };
}
export function resetWorkspaceNamesForTest(): void { undo?.(); undo = null; on.value = false; }
