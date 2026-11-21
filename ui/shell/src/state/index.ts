// Public surface of the shell store for core pages (src/pages/, owned by shell-pages) and frame components.
export {
  activeLabel, activityTick, readSetting, activeWorkspaceId, agentApp, apps, appById, catalogVersion, closeView, contexts, createWorkspace, finishOnboarding, firstRun, focusView, hooks, island, launchable,
  navigate, openCore, openView, pendingRequests, refreshApps, refreshContexts, refreshRequests, resolvedTheme, reviewRequestId, route, setTheme, signOut, status, switchContext,
  themePref, toast,
  // Bumped by the host's change events; Settings sections reload on them (models.changed, rules.changed, mcp.changed, vault.status,
  // schedule.fired / schedule.paused, running.changed / service.exited). All of them are bumped after missed events.
  mcpTick, modelsTick, rulesTick, vaultLocked, vaultTick, scheduleTick, runningTick, motionPref, bumpLiveTicks,
} from "./store";
export type { ThemePref } from "./store";
export type { PageProps, PageSpec } from "./pages";
export { dedupedApps } from "./appListStore";
export { dedupeApps, dedupeCatalog, versionsText } from "./appList";
export type { AppEntry, InstallBadge } from "./appList";
// First-run setup's not-yet-applied choices, shown by the locked sidebar. Onboarding writes; the sidebar reads.
export { clearSetupDraft, patchSetupDraft } from "./setupDraft";
export type { SetupApp, SetupDraft } from "./setupDraft";
