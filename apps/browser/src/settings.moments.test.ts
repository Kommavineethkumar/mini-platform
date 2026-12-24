import { describe, expect, it } from "vitest";
import manifest from "../manifest.json";
import { passageLink } from "./core/copySource";
import { toolbarMenu, type ToolbarInput } from "./core/toolbar";
import { DEFAULT_SETTINGS } from "./core/types";
import { readSettings } from "./state";

// Keep moments of a video is a Labs switch: off unless the person turns it on, and then it only adds the ways in.
describe("Labs: Keep moments of a video setting", () => {
  it("is off by default, in the code and in the manifest, and follows a stored choice", () => {
    expect(DEFAULT_SETTINGS.labsMoments).toBe(false);
    expect((manifest as { settings: { key: string }[] }).settings.find((s) => s.key === "labsMoments")).toMatchObject({ type: "boolean", default: false });
    expect(readSettings({ labsMoments: true }).labsMoments).toBe(true); expect(readSettings({ labsMoments: "yes" }).labsMoments).toBe(false);
  });
  it("adds one row to the page menu, only on a web page with something to play", () => {
    const menu = (o: object) => toolbarMenu({ url: "https://a.example/", web: true, zoom: 1, snoozed: [], closedCount: 0, ...o } as unknown as ToolbarInput).filter((m) => m.id === "menu:moment");
    expect(menu({})).toEqual([]); expect(menu({ moments: true, web: false })).toEqual([]);
    expect(menu({ moments: true })).toEqual([{ id: "menu:moment", label: "Keep this moment", icon: "clock" }]);
  });
  it("gives an agent or another app no way to read a moment", () => {
    const actions = (manifest as { actions: { id: string; output: { properties?: object } }[] }).actions.filter((a) => /moment/i.test(a.id));
    expect(actions.map((a) => [a.id, a.output.properties])).toEqual([["browser.page.keepMoment.v1", { ok: { type: "boolean" } }]]);
  });
  it("leaves a link to words on a page as it was, without the time", () => {
    expect(passageLink("https://films.example/a#t=754", "the words")).toBe("https://films.example/a#:~:text=the%20words");
  });
});
