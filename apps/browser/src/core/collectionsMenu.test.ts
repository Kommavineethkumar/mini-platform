// Collections' two rows in the band's More menu (core/toolbar.ts): where each is offered, and that the menu still fits with every row on.
import { expect, it } from "vitest";
import { TOOLBAR_LIMITS } from "@mini/types/toolbar";
import { COLLECT_ITEM, COLLECTIONS_ITEM, toolbarMenu, type ToolbarInput } from "./toolbar";

const base: ToolbarInput = {
  url: "https://github.com/mini/pull/18", title: "PR 18", isPrivate: false, agentHeld: false, agentDriving: false, web: true, agentStorage: true, loading: false, engineName: "Built-in", tabCount: 4,
  bookmarked: false, reader: "off", zoom: 1, downloadsBusy: 0, downloadsUnseen: 0, closedCount: 2, inspectable: true, standalone: false, canShare: true, walkthroughOn: false, canSnooze: true,
  snoozed: [], hasPrivateTabs: false, hosted: false, hostedTabs: false,
};
const ids = (i: ToolbarInput) => toolbarMenu(i).map((m) => m.id);

it("lists Collections everywhere, and the row that adds a page only where its page may go on one", () => {
  expect(ids(base)).toContain(COLLECTIONS_ITEM);
  expect(ids(base)).not.toContain(COLLECT_ITEM);
  expect(ids({ ...base, addCard: true })).toContain(COLLECT_ITEM);
  expect(ids({ ...base, addCard: true, web: false })).not.toContain(COLLECT_ITEM);
});

it("fits what the shell takes with every other row on, and leaves no title over rows that went", () => {
  const full = ids({ ...base, addCard: true, designPick: true, practice: true, pageChecks: "record", pageCalls: true, lassoRegion: true, markPage: true, makeGuide: true, collect: true, liveCard: true, tables: true, files: true, teamPage: true, pick: "Pick this page", comparePages: true, detailsRow: "Fill in your details…", print: "Print…", translate: true, darkPage: true, followSite: true, siteSearch: "Add this site’s search…", canCloseDuplicates: true, canCloseUnpinned: true, hasPrivateTabs: true, snoozed: Array.from({ length: 8 }, (_, n) => ({ id: `t${n}`, title: "x", until: "y" })), sets: [{ id: "g1", name: "Morning", next: "Tomorrow 9:00 AM" }] });
  expect(full.length).toBeLessThanOrEqual(TOOLBAR_LIMITS.menu);
  expect(full).toContain(COLLECT_ITEM);
  expect(full).toContain("menu:closePrivate");
  expect(full.includes("g:snoozed")).toBe(full.some((id) => id.startsWith("unsnooze:")));
  expect(full.includes("g:sets")).toBe(full.some((id) => id.startsWith("pageSet:")));
});
