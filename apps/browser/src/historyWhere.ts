// History by workspace (Labs, the Browser's own switch `labsWorkspaceHistory`, off by default), the live half: the switch, the names
// of the person's workspaces as the shell says them, and whether History shows all of them, remembered for each workspace. The rules
// are in core/historyWhere.ts, the choice in ui/HistoryWhere.tsx. No action hands any of it out (historyWhere.agents.test.ts).
import { computed, effect, signal } from "@preact/signals";
import { WORKSPACE_NAMES_COMMAND, readWorkspaceNames, type WorkspaceNames } from "./core/historyWhere";
import { KV } from "./core/types";
import { mini } from "./mini";
import { settings } from "./state";

export const workspaceHistoryOn = computed(() => settings.value.labsWorkspaceHistory === true);
/** The workspaces the person can open now; null until the shell says. */
export const workspaceNames = signal<WorkspaceNames | null>(null);
/** History shows every workspace: the person's last choice in this one. */
export const everyWorkspace = signal(false);

/** Listen for the shell. Call before the handshake, so nothing said right after it is missed. */
export const watchWorkspaceNames = (m: Pick<typeof mini, "on">) =>
  m.on("command", (c: { name?: string; args?: unknown } | null) => { if (c?.name === WORKSPACE_NAMES_COMMAND) workspaceNames.value = readWorkspaceNames(c.args); });

let turn = 0;
async function loadChoice(): Promise<void> {
  const mine = ++turn, ws = mini.context?.workspace;
  const every = await mini.kv.get<unknown>(KV.historyEverywhere, ws).then((v) => v === true, () => false);
  // A choice made while this was read is the newer one, and so is another workspace's.
  if (mine === turn && workspaceHistoryOn.peek() && mini.context?.workspace === ws) everyWorkspace.value = every;
}
export function setEveryWorkspace(every: boolean): void {
  if (!workspaceHistoryOn.peek()) return;
  turn++;
  everyWorkspace.value = every;
  void mini.kv.set(KV.historyEverywhere, every, mini.context?.workspace).catch(() => { /* holds until the Browser closes */ });
}

/** Read the choice while the switch is on, and again in another workspace. With it off nothing is read. */
export function startHistoryWhere(): () => void {
  let ws = mini.context?.workspace;
  const stopOn = effect(() => {
    if (workspaceHistoryOn.value) void loadChoice();
    else { turn++; everyWorkspace.value = false; }
  });
  const off = mini.on?.("context", () => {
    if (mini.context?.workspace === ws) return;
    ws = mini.context?.workspace;
    turn++;
    everyWorkspace.value = false;
    if (workspaceHistoryOn.peek()) void loadChoice();
  });
  return () => { stopOn(); off?.(); turn++; everyWorkspace.value = false; };
}
