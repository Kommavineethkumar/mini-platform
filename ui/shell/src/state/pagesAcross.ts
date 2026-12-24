// Pages across workspaces (labs.pagesacross; docs/design/pages-across-workspaces.md), the shell's side: which of the person's other
// workspaces a tab of this one can go to or a page can be looked for in, and whether this workspace lets a page go. Nothing here moves anything and nothing is asked
// with the lab off. The words are pagesAcrossWords.ts, the move frame/sidebar/moveAcross.ts.
import { computed, effect, signal, untracked } from "@preact/signals";
import type { ActionInfo, Context } from "@mini/types";
import { api, type ShellApp } from "../api/client";
import { TABS_READ, type LookIn } from "./elsewhereSearch";
import { BROWSER_APP } from "./labs";
import { labPagesAcross } from "./labSignals";
import { loadOtherApps, otherApps, otherWorkspaces } from "./otherWorkspace";
import { RECEIVE_ACTION } from "./pagesAcrossWords";
import type { SbEntry } from "./sidebarModel";
import { activeContext, appById, contexts, isRuntimeWindow } from "./store";
import type { WorkspaceTarget } from "./workspaceStepModel";

/** A Browser that is on and knows how to take tabs from another workspace. */
const takesTabs = (a: ShellApp | undefined): boolean => !!a?.enabled && !!a.manifest.actions?.some((x) => x.id === RECEIVE_ACTION);

const browserOf = (w: WorkspaceTarget): ShellApp | undefined => { const inv = otherApps(w.context); return inv.state === "ready" ? inv.apps.find((a) => a.id === BROWSER_APP) : undefined; };

/** The organisation's word on pages leaving its workspaces, by workspace: known only once its policy was read. */
const mayLeave = signal<Readonly<Record<string, boolean>>>({});
/**
 * `data.allowExport` off means people may not take the organisation's data out of its apps: then no page leaves. A personal workspace
 * has no such rule. While a team's policy is not known (not read yet, or it could not be), nothing is offered.
 */
export const pagesMayLeave = (c: Context | null | undefined): boolean => !!c && (!c.org || mayLeave.value[c.workspace] === true);
export async function readMayLeave(c: Context): Promise<boolean> {
  if (!c.org) return true;
  const said = await api.policyIn(c).then((p) => p.policy?.data?.allowExport !== false, () => undefined);
  if (said !== undefined && mayLeave.peek()[c.workspace] !== said) mayLeave.value = { ...mayLeave.peek(), [c.workspace]: said };
  return said ?? false;
}

/** Where a tab of this workspace can go: the person's other workspaces that have the Browser. Empty with the lab off. */
export const acrossTargets = computed<WorkspaceTarget[]>(() => {
  if (!labPagesAcross.value || isRuntimeWindow || !takesTabs(appById.value.get(BROWSER_APP)) || !pagesMayLeave(activeContext.value)) return [];
  return otherWorkspaces.value.filter((w) => takesTabs(browserOf(w)));
});

/** The team a workspace belongs to: two teams can each have a "General". */
export const teamOf = (w: WorkspaceTarget): string | undefined =>
  w.context.org ? contexts.value?.accounts.find((a) => a.id === w.context.account)?.orgs.find((o) => o.id === w.context.org)?.name : undefined;
/** A workspace in a list of them, with its team where it has one. */
export const nameWithTeam = (w: WorkspaceTarget): string => { const team = teamOf(w); return team ? `${w.label} · ${team}` : w.label; };

/** Where a page can be looked for: the person's other workspaces whose Browser is on (elsewhereSearch.ts). Empty with the lab off. */
export const lookPlaces = computed<LookIn[]>(() => (!labPagesAcross.value || isRuntimeWindow ? [] : otherWorkspaces.value.flatMap((w) => {
  const a = browserOf(w);
  if (!a?.enabled) return [];
  const actions = (a.manifest.actions ?? []).map((x) => ({ ...x, appId: a.id, appName: a.manifest.name }) as ActionInfo);
  return actions.some((x) => x.id === TABS_READ && x.sideEffect === "none") ? [{ context: w.context, label: nameWithTeam(w), actions }] : [];
})));

/** Which workspaces have the Browser, read again: at the switch, when the person's workspaces change, and as a menu opens. */
const AGAIN_MS = 30_000;
let readAt = 0;
export function refreshAcross(force = false): void {
  if (!labPagesAcross.peek() || (!force && Date.now() - readAt < AGAIN_MS)) return;
  readAt = Date.now();
  const here = activeContext.peek();
  if (here) void readMayLeave(here);
  for (const w of otherWorkspaces.peek()) void loadOtherApps(w.context);
}
effect(() => {
  if (!labPagesAcross.value) return;
  void [otherWorkspaces.value, activeContext.value];
  untracked(() => refreshAcross(true));
});

/** The list of workspaces to pick from (frame/sidebar/AcrossMenu.tsx), what goes, and where it opens. */
export const acrossPick = signal<{ rows: readonly SbEntry[]; x: number; y: number } | null>(null);
