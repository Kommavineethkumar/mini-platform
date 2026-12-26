// Registry of core pages. The frame reads `PAGES` (see src/state/pages.ts) and renders `component`
// for routes like "settings/accounts". Pages are code-split into on-demand chunks so shell startup
// only parses and executes the frame until a core page is actually opened.
import { h, type ComponentType } from "preact";
import { useEffect, useState } from "preact/hooks";
import { Spinner } from "@mini/kit";
import { adapt, type PageProps } from "./common/shell";

export type { PageProps } from "./common/shell";

export interface PageEntry { title: string; icon: string; component: ComponentType<PageProps>; keywords?: string[]; group?: string; /** false: not listed in the palette (reached from its own entry points). */ palette?: boolean }

function lazyPage<T extends ComponentType<any>>(load: () => Promise<T>): ComponentType<PageProps> {
  let loaded: ComponentType<PageProps> | null = null;
  let inflight: Promise<ComponentType<PageProps>> | null = null;
  return function LazyPage(props: PageProps) {
    const [Comp, setComp] = useState<ComponentType<PageProps> | null>(() => loaded);
    useEffect(() => {
      if (loaded) {
        if (Comp !== loaded) setComp(() => loaded);
        return;
      }
      let live = true;
      inflight ??= load().then((c) => {
        loaded = adapt(c);
        return loaded;
      });
      void inflight.then((c) => { if (live) setComp(() => c); });
      return () => { live = false; };
    }, []);
    if (!Comp) return h("div", { style: { display: "flex", alignItems: "center", justifyContent: "center", height: "100%" } }, h(Spinner, { size: 16 }));
    return h(Comp, props);
  };
}

/**
 * What a person calls Relay (docs/dev/SIMPLE_FIRST.md, retired words: "Relay, Mini Relay (in menus)"), the same words as its
 * Settings section. The page title, the top-bar chip's menu and the Controls item all read this one string; the `relay` route,
 * section id, test ids and search keywords keep the old name.
 */
export const REMOTE_LABEL = "Use Mini remotely";

export const PAGES: Record<string, PageEntry> = {
  relay: { title: REMOTE_LABEL, icon: "link", component: lazyPage(() => import("./relay").then((m) => m.RelayPage)), keywords: ["cloudflare", "tunnel", "remote", "dns", "pair", "1.1.1.1", "relay", "mini relay", "remote access"] },
  library: { title: "Library", icon: "grid", component: lazyPage(() => import("./library").then((m) => m.LibraryPage)), keywords: ["apps", "install", "catalog", "updates", "publish", "extensions"] },
  requests: { title: "Requests", icon: "bell", component: lazyPage(() => import("./requests").then((m) => m.RequestsPage)), keywords: ["approvals", "permissions", "agent asks", "inbox"] },
  activity: { title: "Activity", icon: "history", component: lazyPage(() => import("./activity").then((m) => m.ActivityPage)), keywords: ["log", "audit", "history", "export"] },
  shared: { title: "Shared between apps", icon: "layers", component: lazyPage(() => import("./shared").then((m) => m.SharedPage)), keywords: ["shared data", "share", "apps", "access", "stop sharing", "privacy", "read"] },
  settings: { title: "Settings", icon: "gear", component: lazyPage(() => import("./settings").then((m) => m.SettingsPage)), keywords: ["preferences", "agent", "models", "vault", "accounts", "workspaces", "developer", "theme", "rules", "mcp"] },
  onboarding: { title: "Welcome to Mini", icon: "star", component: lazyPage(() => import("./onboarding").then((m) => m.OnboardingPage)), keywords: ["first run", "setup", "welcome"] },
  widgets: { title: "Widget gallery", icon: "layers", component: lazyPage(() => import("./widgets").then((m) => m.WidgetsPage)), keywords: ["widgets", "sidebar", "dashboard", "tiles", "gallery", "add widget"] },
  themes: { title: "Themes", icon: "layers", component: lazyPage(() => import("./themes").then((m) => m.ThemesPage)), keywords: ["theme", "pack", "frame", "look", "gallery"] },
  // Moving day (a lab): opened from Settings › General and the last first-run step, so not listed in the palette.
  moving: { title: "Move in", icon: "box", component: lazyPage(() => import("./moving").then((m) => m.MovingPage)), keywords: ["import", "bookmarks", "move in", "another browser"], palette: false },
  // Seasons (a lab): opened from the season chip, Settings › General and the palette's "Edit seasons", so not listed twice.
  seasons: { title: "Seasons", icon: "cal", component: lazyPage(() => import("./seasons").then((m) => m.SeasonsPage)), keywords: ["season", "seasons", "work", "weekend", "schedule", "mode"], palette: false },
  // Everything in one project (labs.projects): opened from the project in the sidebar and the palette's "Contents of …", so not listed twice.
  contents: { title: "Contents", icon: "book", component: lazyPage(() => import("./contents").then((m) => m.ContentsPage)), keywords: ["project", "contents", "documents"], palette: false },
  // Everything that is running now. In the palette it is the command `openInProgress` (frame/activityCommands.ts), so not listed twice.
  progress: { title: "In progress", icon: "layers", component: lazyPage(() => import("./progress").then((m) => m.ProgressPage)), keywords: ["live", "running", "now", "activities"], palette: false },
  commands: { title: "Your commands", icon: "zap", component: lazyPage(() => import("./commands").then((m) => m.CommandsPage)), keywords: ["command", "commands", "chain", "steps", "alias", "word", "shortcut", "keyboard", "automate", "macro", "quick add", "launcher"] },
  reminders: { title: "Reminders", icon: "bell", component: lazyPage(() => import("./reminders").then((m) => m.RemindersPage)), keywords: ["remind", "timer", "timers", "alarm", "later", "repeat"] },
  map: { title: "Map", icon: "map", component: lazyPage(() => import("./map").then((m) => m.MapPage)), keywords: ["workspaces", "overview", "everything"] },
};
