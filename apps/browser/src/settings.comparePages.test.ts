import { describe, expect, it } from "vitest";
import manifest from "../manifest.json";
import { buildEntries, COMPARE_ACTION, tabActions } from "./core/sidebar";
import { toolbarMenu, type ToolbarInput } from "./core/toolbar";
import { DEFAULT_SETTINGS, type Tab, type TabsState } from "./core/types";
import { readSettings } from "./state";

// Compare pages is a Labs switch: off unless the person turns it on, and then it only adds the ways in.
describe("Labs: Compare pages setting", () => {
  const field = (manifest as { settings?: { key: string; type?: string; default?: unknown }[] }).settings?.find((s) => s.key === "labsComparePages");
  it("is off by default, in the code and in the manifest, and follows a stored choice", () => {
    expect(DEFAULT_SETTINGS.labsComparePages).toBe(false);
    expect(field).toMatchObject({ type: "boolean", default: false });
    expect(readSettings({ labsComparePages: true }).labsComparePages).toBe(true);
    expect(readSettings({ labsComparePages: "yes" }).labsComparePages).toBe(false);
  });
  it("offers the sidebar only ordinary web tabs, and only while it is on", () => {
    const t = (id: string, x: Partial<Tab> = {}): Tab => ({ id, url: `https://${id}.example/`, title: id, pinned: false, private: false, agent: false, lastActive: 1, ...x });
    const s: TabsState = { tabs: [t("a"), t("p", { private: true }), t("g", { agent: true }), t("h", { url: "mini://history" }), t("z", { snoozedUntil: 9e15 })], groups: [], activeId: "a", rev: 1 };
    const offered = (compare: boolean) => buildEntries(s, { now: 2, compare }).filter((e) => e.actions?.some((a) => a.id === COMPARE_ACTION)).map((e) => e.id);
    expect(offered(false)).toEqual([]);
    expect(offered(true)).toEqual(["a"]);
    expect(offered(false)).toEqual([]); // the kept entry follows the switch
    const only = s.tabs[0]; if (!only) throw new Error("no tab");
    expect(tabActions(only, s).some((a) => a.id === COMPARE_ACTION)).toBe(false);
  });
  it("adds one row to the page menu, only when there is something to compare", () => {
    const menu = (comparePages?: boolean) => toolbarMenu({ url: "https://a.example/", web: true, zoom: 1, engineName: "Built-in", snoozed: [], closedCount: 0, ...(comparePages === undefined ? {} : { comparePages }) } as unknown as ToolbarInput).filter((m) => m.id === "menu:compare");
    expect(menu()).toEqual([]); expect(menu(false)).toEqual([]);
    expect(menu(true)).toEqual([{ id: "menu:compare", label: "Compare pages…", icon: "columns" }]);
  });
  it("adds no way for an agent or another app to read a comparison", () => {
    const actions = (manifest as { actions: { id: string; output: { properties?: object }; description: string }[] }).actions.filter((a) => /compare/i.test(a.id) && a.id !== "browser.page.compare.v1");
    expect(actions.map((a) => a.id)).toEqual(["browser.tabs.compare.v1"]);
    expect(actions[0]?.output.properties).toEqual({ ok: { type: "boolean" }, message: { type: "string", maxLength: 0 } });
  });
});
