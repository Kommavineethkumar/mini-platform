// Shared data: the shell store already keeps apps, contexts and pending requests fresh from host events,
// so pages read those signals instead of opening another connection.
import type { ContextsTree } from "@mini/types";
import type { ShellApp } from "../../api/client";
import { apps, contexts, refreshApps, refreshContexts } from "../../state";
import type { Loaded } from "./hooks";

/** Contexts tree (local workspaces, accounts, active context). */
export function useContexts(): Loaded<ContextsTree> {
  const v = contexts.value;
  return { data: v ?? undefined, error: undefined, loading: v === null, reload: () => refreshContexts().catch(() => {}), set: () => {} };
}

/** Apps installed and visible in the active context. */
export function useApps(): Loaded<ShellApp[]> {
  const v = apps.value;
  return { data: v, error: undefined, loading: false, reload: () => refreshApps().catch(() => {}), set: () => {} };
}

export const appNames = (list: ShellApp[] | undefined): Record<string, string> =>
  Object.fromEntries((list ?? []).map((a) => [a.id, a.manifest.name]));
