import { describe, expect, it } from "vitest";
import manifest from "../manifest.json";
import { toolbarMenu, type ToolbarInput } from "./core/toolbar";
import { DEFAULT_SETTINGS } from "./core/types";
import { readSettings } from "./state";

// Add from a page is a Labs switch: off unless the person turns it on. The row itself is also there for dates and bookings.
describe("Labs: Add from a page setting", () => {
  const field = (manifest as { settings?: { key: string; type?: string; default?: unknown }[] }).settings?.find((s) => s.key === "labsPageOffers");
  it("is off by default, in the code and in the manifest, and follows a stored choice", () => {
    expect(DEFAULT_SETTINGS.labsPageOffers).toBe(false);
    expect(field).toMatchObject({ type: "boolean", default: false });
    expect(readSettings({ labsPageOffers: true }).labsPageOffers).toBe(true);
    expect(readSettings({ labsPageOffers: "yes" }).labsPageOffers).toBe(false);
  });
  it("is one row in the page menu, only where something here can take from the page", () => {
    const menu = (offers?: boolean) => toolbarMenu({ url: "https://a.example/", web: true, zoom: 1, snoozed: [], closedCount: 0, ...(offers === undefined ? {} : { offers }) } as unknown as ToolbarInput).filter((m) => m.id === "menu:offers");
    expect(menu()).toEqual([]); expect(menu(false)).toEqual([]);
    expect(menu(true)).toEqual([{ id: "menu:offers", label: "Add from this page…", icon: "box" }]);
  });
  it("adds no way for an agent or another app to read a page: the one action answers with nothing about it", () => {
    const action = (manifest as { actions: { id: string; output: { properties?: object } }[] }).actions.find((a) => a.id === "browser.page.use.v1");
    expect(action?.output.properties).toEqual({ ok: { type: "boolean" }, message: { type: "string", maxLength: 0 } });
  });
});
