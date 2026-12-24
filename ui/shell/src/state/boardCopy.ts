// "Copy to another workspace…" in Canvas, the shell's side (Labs, Canvas's `labsCarry`; docs/design/workspaces.md, "A board copied to another
// workspace"). Canvas hands over what to copy; the workspaces, the choice and the press are the shell's (frame/CopySheet.tsx), and the app
// is told none of it. The copy goes to Canvas's worker in the workspace chosen, as the person: a board of their own on this device. The
// workspace it comes from is only read.
import { computed, signal } from "@preact/signals";
import type { Context } from "@mini/types";
import { COPY_ACTION, type BoardCopy } from "@mini/types/boardCopy";
import { isTeamWorkspace } from "@mini/types/workspace";
import { api, explain } from "../api/client";
import { resolveContext } from "./contextSwitch";
import { CANVAS_APP } from "./labs";
import { loadOtherApps, otherApps } from "./otherWorkspace";
import { onlyYou } from "./projectsStore";
import { contexts, openView, refreshContexts, toast } from "./store";
import { orderedWorkspaces, type WorkspaceTarget } from "./workspaceStepModel";

export interface CopyAsk { copy: BoardCopy; from: Context; /** Which press this was: each opens a sheet of its own. */ n: number }
let presses = 0;
const asked = signal<CopyAsk | null>(null);
/** What the sheet is open for. The names of workspaces and boards stay off the screen while someone else may be looking, as projects' do. */
export const copySheet = computed(() => (onlyYou.value ? asked.value : null));
/** There is another workspace, and its name may show. */
export const canCopyAway = computed(() => onlyYou.value && orderedWorkspaces(contexts.value).length > 1);

/** The person's workspaces but the one the board is in. */
export const copyTargets = (from: Context): WorkspaceTarget[] => orderedWorkspaces(contexts.value).filter((w) => w.context.workspace !== from.workspace);

export function askWhereTo(from: Context, copy: BoardCopy): void {
  if (!canCopyAway.peek()) return;
  asked.value = { from, copy, n: ++presses };
  for (const w of copyTargets(from)) void loadOtherApps(w.context);
}
export function closeCopySheet(): void { asked.value = null; }

/** Whether Canvas can take a copy in that workspace; the words say why not. */
export function targetState(context: Context): { ready: boolean; why?: string } {
  const inv = otherApps(context);
  if (inv.state === "loading") return { ready: false, why: "Looking…" };
  if (inv.state === "failed") return { ready: false, why: "Could not be read just now" };
  const app = inv.apps.find((a) => a.id === CANVAS_APP);
  if (!app) return { ready: false, why: "Canvas is not installed there" };
  if (!app.enabled) return { ready: false, why: "Canvas is turned off there" };
  return app.manifest.actions.some((a) => a.id === COPY_ACTION) ? { ready: true } : { ready: false, why: "Canvas needs an update there" };
}

/**
 * Whether the organisation the board is in lets its data leave an app: `data.allowExport`, which the Portal shows its members as "You can't
 * export organisation data from apps". A copy to another workspace takes data out, so a no is a no here, whichever workspace it would go to.
 * `unknown`: the host has not heard the organisation's rules yet, or can't say; nothing is copied until it can.
 */
export async function mayLeave(from: Context): Promise<"yes" | "no" | "unknown"> {
  if (!isTeamWorkspace(from)) return "yes";
  try {
    const p = await api.policyIn({ account: from.account, org: from.org, workspace: from.workspace });
    if (p.policy.data?.allowExport === false) return "no";
    return p.org && p.fetchedAt === null ? "unknown" : "yes";
  } catch { return "unknown"; }
}
export const KEPT_IN = "Your organisation doesn't let people take its data out of apps, so this can't be copied to another workspace.";
export const RULES_UNREAD = "Mini could not check your organisation's rules. Check your connection, then try again.";

/** Copy it there. Resolves once the board is on that workspace's list; throws with words for the person when nothing was copied. */
export async function copyTo(ask: CopyAsk, target: WorkspaceTarget, board: string): Promise<void> {
  // The sheet may have stood open a while: a workspace or a rule may have changed since. For the person the host runs an action in whatever
  // context it is handed, so one that is gone is caught here.
  await refreshContexts().catch(() => {});
  const context = resolveContext(contexts.peek(), target.context);
  if (!context) throw new Error(`${target.label} is not one of your workspaces any more, so nothing was copied.`);
  const may = await mayLeave(ask.from);
  if (may !== "yes") throw new Error(may === "no" ? KEPT_IN : RULES_UNREAD);
  let r: Awaited<ReturnType<typeof api.invoke>>;
  try { r = await api.invoke({ action: COPY_ACTION, input: { board, title: ask.copy.title, shapes: ask.copy.shapes }, context }); }
  catch (e) { throw new Error(explain(e)); }
  if (r.status !== "ok") throw new Error(r.status === "denied" ? r.error.message : "A rule asks for approval first, so nothing was copied.");
  toast(onlyYou.peek() ? `Copied to ${target.label}.` : "Copied.", {
    icon: "check", private: true, action: "Open it",
    onAction: () => { openView({ appId: CANVAS_APP, viewId: "main", context, params: { board, copied: true } }); },
  });
}
