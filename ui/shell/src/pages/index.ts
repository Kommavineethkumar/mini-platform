// Registry of core pages. The frame reads `PAGES` (see src/state/pages.ts) and renders `component`
// for routes like "settings/accounts". Components are wrapped so they work with whichever props the
// frame passes ({ route, sub, params, navigate(route) }) and with the spec'd ones below.
import type { ComponentType } from "preact";
import { ActivityPage } from "./activity";
import { adapt, type PageProps } from "./common/shell";
import { LibraryPage } from "./library";
import { MapPage } from "./map";
import { OnboardingPage } from "./onboarding";
import { RequestsPage } from "./requests";
import { SettingsPage } from "./settings";
import { WidgetsPage } from "./widgets";
import { RelayPage } from "./relay";

export type { PageProps } from "./common/shell";

export interface PageEntry { title: string; icon: string; component: ComponentType<PageProps>; keywords?: string[]; group?: string }

export const PAGES: Record<string, PageEntry> = {
  relay: { title: "Mini Relay", icon: "link", component: adapt(RelayPage), keywords: ["cloudflare", "tunnel", "remote", "dns", "pair", "1.1.1.1"] },
  library: { title: "Library", icon: "grid", component: adapt(LibraryPage), keywords: ["apps", "install", "catalog", "updates", "publish", "extensions"] },
  requests: { title: "Requests", icon: "bell", component: adapt(RequestsPage), keywords: ["approvals", "permissions", "agent asks", "inbox"] },
  activity: { title: "Activity", icon: "history", component: adapt(ActivityPage), keywords: ["log", "audit", "history", "export"] },
  settings: { title: "Settings", icon: "gear", component: adapt(SettingsPage), keywords: ["preferences", "agent", "models", "vault", "accounts", "workspaces", "developer", "theme", "rules", "mcp"] },
  onboarding: { title: "Welcome to Mini", icon: "star", component: adapt(OnboardingPage), keywords: ["first run", "setup", "welcome"] },
  widgets: { title: "Widget gallery", icon: "layers", component: adapt(WidgetsPage), keywords: ["widgets", "sidebar", "dashboard", "tiles", "gallery", "add widget"] },
  map: { title: "Map", icon: "map", component: adapt(MapPage), keywords: ["workspaces", "overview", "everything"] },
};
