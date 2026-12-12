// @vitest-environment happy-dom
// The command palette's Settings entries come from the Settings nav model: every section is offered and its words land
// on the section that holds the setting.
import { describe, expect, it } from "vitest";
import { scoreItem } from "../state/rank";
import { SECTIONS } from "../pages/settings/nav";
import { settingsSectionItems } from "./Palette";

const routeOf = (it: { data?: unknown }) => (it.data as { route?: string } | undefined)?.route;
const items = settingsSectionItems({ cairn: true });
const best = (q: string) => items.map((it) => ({ it, s: scoreItem(it, q) })).filter((x) => x.s > 0).sort((a, b) => b.s - a.s).map((x) => routeOf(x.it))[0];

describe("Settings sections in the command palette", () => {
  it("offers every section, routed by its id", () => {
    expect(items.map(routeOf)).toEqual(SECTIONS.map((s) => `settings/${s}`));
    expect(new Set(items.map((it) => it.id)).size).toBe(SECTIONS.length);
    expect(settingsSectionItems({ cairn: false }).map(routeOf)).not.toContain("settings/handoff");
  });
  it("titles a section by where it is", () => {
    expect(items.find((it) => it.id === "page:settings/models")?.title).toBe("Settings · Agent › Models");
    expect(items.find((it) => it.id === "page:settings/general")?.title).toBe("Settings · General");
  });
  it("lands the look's words on Appearance, not General", () => {
    for (const q of ["theme", "dark", "light", "sidebar"]) expect(best(q), q).toBe("settings/appearance");
    expect(best("start page")).toBe("settings/general");
    expect(best("api key")).toBe("settings/models");
    expect(best("passwords")).toBe("settings/vault");
    expect(best("menu bar")).toBe("settings/menubar");
    expect(best("labs")).toBe("settings/labs");
    expect(best("telegram")).toBe("settings/channels");
  });
});
