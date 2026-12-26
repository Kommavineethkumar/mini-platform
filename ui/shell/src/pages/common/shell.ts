// The one place pages touch the shell frame (state store). Everything here has a fallback so a page
// still works when the frame passes only the spec'd props (tests, previews).
import type { ComponentType } from "preact";
import { h } from "preact";
// From the store itself, not the `state/` barrel: this module is a static dependency of the store (store → state/pages →
// pages/index → here), and a barrel inside that cycle is what Rollup reports as a circular re-export for every page chunk.
import * as store from "../../state/store";

export interface PageProps {
  params?: Record<string, unknown>;
  navigate: (page: string, params?: Record<string, unknown>) => void;
  openApp: (appId: string, viewId?: string, params?: unknown) => void;
  toast: (text: string, action?: { label: string; run: () => void }, tone?: "error" | "quiet") => void;
}

/** What the frame passes today: { route, sub, params, navigate(route) }. */
export type FrameProps = Partial<PageProps> & { route?: string; sub?: string };

/** Sub-route for a page given its params, so `navigate("settings", {section})` becomes "settings/<section>". */
export function subFor(page: string, params?: Record<string, unknown>): string {
  const s = (k: string) => (typeof params?.[k] === "string" ? (params[k] as string) : "");
  switch (page) {
    case "settings": return s("section");
    case "library": return s("appId") ? `app/${s("appId")}` : s("collection") ? (s("collection") === "all" ? "collections" : `collection/${s("collection")}`) : s("tab");
    case "requests": case "activity": return s("id");
    default: return "";
  }
}

export const shellNavigate = (page: string, params: Record<string, unknown> = {}) => { store.openCore(page, subFor(page, params), params); };
export const shellOpenApp = (appId: string, viewId?: string, params?: unknown) => { store.openView({ appId, viewId, params }); };
/** `tone: "error"` for something that did not work: the failure icon and colour instead of the neutral check mark. `tone: "quiet"`
 *  for a result the page already says in its own status line: the toast is shown but not said (round two hundred and seventy-seven). */
export const shellToast = (text: string, action?: { label: string; run: () => void }, tone?: "error" | "quiet") => {
  store.toast(text, { ...(action ? { action: action.label, onAction: action.run } : {}), ...(tone === "error" ? { icon: "warn" } : {}), ...(tone === "quiet" ? { quiet: true } : {}) });
};

/** Resolve page params: explicit params win, then the frame's `sub` route is exposed as `sub`. */
export function resolveParams(p: FrameProps): Record<string, unknown> {
  const params = { ...(p.params ?? {}) } as Record<string, unknown>;
  const sub = p.sub ?? (typeof params.sub === "string" ? (params.sub as string) : "");
  return { ...params, sub };
}

/** Wrap a page so it receives the spec'd props whichever props the frame (or a test) provides. */
export function adapt(Page: ComponentType<PageProps>): ComponentType<PageProps> {
  function ShellPage(p: FrameProps) {
    return h(Page, {
      params: resolveParams(p),
      navigate: (page: string, params?: Record<string, unknown>) => shellNavigate(page, params),
      openApp: p.openApp ?? shellOpenApp,
      toast: p.toast ?? shellToast,
    });
  }
  return ShellPage as unknown as ComponentType<PageProps>;
}

/** Finish onboarding with the panes as they are (Fifteen seconds entered the first room): remember it and close the welcome view. */
export function leaveOnboardingInPlace() {
  store.finishOnboarding();
  const welcome = store.layout.value.items.find((i) => i.appId === "core" && i.viewId === "onboarding");
  if (welcome) store.closeView(welcome.id);
}
/** Finish onboarding on the team's own page: its Home, which welcomes whoever is new there (frame/NewHereCard.tsx), with nothing opened over it. */
export function leaveToTeam() {
  leaveOnboardingInPlace();
  store.finishFirstRunChoice();
}
/** Finish onboarding: remember it, open the Dashboard (else the first app) and close the welcome view. */
export function leaveOnboarding() {
  store.finishOnboarding();
  const welcome = store.layout.value.items.find((i) => i.appId === "core" && i.viewId === "onboarding");
  const all = store.launchable.value;
  const first = all.find((a) => a.id.split(".").pop() === "dashboard") ?? all[0];
  if (first) store.openView({ appId: first.id, placement: "replace" });
  if (welcome) store.closeView(welcome.id);
}
