// What a pack preview draws: four apps, a few tabs and chats, one app at work. It is written into the store's signals, which no
// network or storage backs in a preview page (state/packPreview.ts), so the real chrome of every frame has something to show.
import type { InstalledApp } from "@mini/types";
import { batch } from "@preact/signals";
import type { SbEntry } from "../state/sidebarModel";
import { sidebarEntries, sidebarLoaded } from "../state/sidebar";
import { apps, badges, boot, contexts, focusedId, islands, layout, titles } from "../state/store";

const app = (id: string, name: string, icon: string, category = "app"): InstalledApp => ({
  id, version: "1.0.0", enabled: true, required: false, scope: "user", source: "preview", sha256: "", installedAt: 0, dir: "",
  manifest: { id, name, version: "1.0.0", icon, category, views: [{ id: "main", title: name, slots: ["pane"] }], entry: { ui: "index.html" } },
} as unknown as InstalledApp);

/** The app whose view is the previewed pane. */
export const PREVIEW_PANE_APP = "dev.mini.browser";
export const PREVIEW_APPS: readonly InstalledApp[] = [
  app(PREVIEW_PANE_APP, "Browser", "globe"),
  app("dev.mini.agent", "Agent", "agent", "agent"),
  app("dev.mini.notes", "Notes", "note"),
  app("dev.mini.files", "Files", "folder"),
];

const row = (appId: string, id: string, kind: SbEntry["kind"], title: string, extra: Partial<SbEntry> = {}): SbEntry => ({ appId, id, kind, title, ...extra });
const ENTRIES: SbEntry[] = [
  row("dev.mini.browser", "t1", "tab", "Mini — home", { state: { active: true } }),
  row("dev.mini.browser", "t2", "tab", "Release notes"),
  row("dev.mini.browser", "t3", "tab", "Design reference", { state: { unread: true } }),
  row("dev.mini.agent", "c1", "chat", "Plan the week", { state: { agent: true } }),
  row("dev.mini.agent", "c2", "chat", "Summarise the inbox"),
];

/** Fill the store's signals once. The focused pane is Browser; Agent is busy. */
export function seedPreviewStore(): void {
  batch(() => {
    boot.value = { state: "ready" };
    apps.value = [...PREVIEW_APPS];
    layout.value = { mode: 1, items: [{ id: "v_prev", appId: PREVIEW_PANE_APP, viewId: "main", slot: "pane" }] };
    focusedId.value = "v_prev";
    titles.value = { v_prev: { title: "Mini — home" } };
    islands.value = { "dev.mini.agent": { appId: "dev.mini.agent", kind: "working", text: "Planning", since: 0 } } as never;
    badges.value = { "dev.mini.notes": 2 };
    contexts.value = { active: { workspace: "ws_prev" }, local: [{ id: "ws_prev", name: "Personal" }], accounts: [] } as never;
    sidebarEntries.value = ENTRIES;
    sidebarLoaded.value = true;
  });
}
