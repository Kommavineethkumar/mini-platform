// Public surface of the shell store for core pages (src/pages/, owned by shell-pages) and frame components.
export {
  activeLabel, activityTick, readSetting, activeWorkspaceId, agentApp, apps, appById, catalogVersion, closeView, contexts, createWorkspace, finishOnboarding, firstRun, focusView, hooks, island, launchable,
  navigate, openCore, openView, pendingRequests, refreshApps, refreshContexts, refreshRequests, resolvedTheme, reviewRequestId, route, setTheme, signOut, status, switchContext,
  themePref, toast,
} from "./store";
export type { ThemePref } from "./store";
export type { PageProps, PageSpec } from "./pages";
