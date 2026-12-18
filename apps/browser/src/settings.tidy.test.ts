import { describe, expect, it } from "vitest";
import manifest from "../manifest.json";
import { TIDY_MAX_PER_RUN, tabsToTidy, tidyList } from "./core/tidy";
import { DEFAULT_SETTINGS } from "./core/types";
import type { Tab, TabsState } from "./core/types";
import { readSettings } from "./state";

const DAY = 86_400_000;
const NOW = 100 * DAY;

const tab = (id: string, over: Partial<Tab> = {}): Tab => ({
  id, url: `https://${id}.example/`, title: id, pinned: false, private: false, agent: false, lastActive: NOW - 10 * DAY, ...over,
});
const state = (tabs: Tab[], activeId: string | null = null): TabsState => ({ tabs, groups: [], activeId, rev: 0 });

describe("inactive tabs setting", () => {
  const row = (manifest as { settings?: { key: string; type?: string; title?: string; description?: string; default?: unknown }[] }).settings?.find((s) => s.key === "tidyAfterDays");

  it("is off by default, in the code", () => {
    expect(DEFAULT_SETTINGS.tidyAfterDays).toBe(0);
    expect(readSettings(undefined).tidyAfterDays).toBe(0);
  });

  it("keeps the manifest row in step with the code", () => {
    expect(row).toBeDefined();
    expect(row?.type).toBe("number");
    expect(row?.default).toBe(DEFAULT_SETTINGS.tidyAfterDays);
    expect(`${row?.title} ${row?.description}`).not.toMatch(/tidyAfterDays|[a-z][A-Z]/);
  });

  it("reads a stored number of days", () => {
    expect(readSettings({ tidyAfterDays: 14 }).tidyAfterDays).toBe(14);
    expect(readSettings({ tidyAfterDays: 0 }).tidyAfterDays).toBe(0);
    expect(readSettings({ tidyAfterDays: 7.9 }).tidyAfterDays).toBe(7);
  });

  it("pins the limits at 1 and 365 days", () => {
    expect(readSettings({ tidyAfterDays: 1 }).tidyAfterDays).toBe(1);
    expect(readSettings({ tidyAfterDays: 365 }).tidyAfterDays).toBe(365);
    expect(readSettings({ tidyAfterDays: 366 }).tidyAfterDays).toBe(365);
    expect(readSettings({ tidyAfterDays: 0.5 }).tidyAfterDays).toBe(0);
  });

  it("tells people the limits in the manifest description", () => {
    expect(row?.description).toMatch(/1 to 365/);
  });

  it("ignores a bad stored value", () => {
    for (const bad of ["7", true, null, NaN, Infinity, -3, {}]) expect(readSettings({ tidyAfterDays: bad }).tidyAfterDays).toBe(0);
    expect(readSettings({ tidyAfterDays: 99999 }).tidyAfterDays).toBe(365);
  });

  it("does not change another setting", () => {
    expect({ ...readSettings({ tidyAfterDays: 30 }), tidyAfterDays: 0 }).toEqual(readSettings({}));
  });
});

describe("tidyList", () => {
  it("finds nothing while the setting is off", () => {
    const s = state([tab("a", { lastActive: NOW - 100 * DAY })]);
    expect(tidyList(s, { tidyAfterDays: 0 }, NOW)).toEqual({ ids: [], left: 0 });
  });

  it("uses the days from the setting", () => {
    const s = state([tab("ten", { lastActive: NOW - 10 * DAY }), tab("forty", { lastActive: NOW - 40 * DAY })]);
    expect(tidyList(s, { tidyAfterDays: 30 }, NOW)).toEqual({ ids: ["forty"], left: 0 });
    expect(tidyList(s, { tidyAfterDays: 7 }, NOW)).toEqual({ ids: ["forty", "ten"], left: 0 });
  });

  it("passes keep and the cap through", () => {
    const s = state([tab("kept"), tab("plain")]);
    expect(tidyList(s, { tidyAfterDays: 7 }, NOW, new Set(["kept"]))).toEqual({ ids: ["plain"], left: 0 });
    const many = state(Array.from({ length: TIDY_MAX_PER_RUN + 2 }, (_, i) => tab(`t${i}`, { lastActive: NOW - (20 + i) * DAY })));
    const r = tidyList(many, { tidyAfterDays: 7 }, NOW);
    expect(r.ids).toHaveLength(TIDY_MAX_PER_RUN);
    expect(r.left).toBe(2);
  });

  it("gives the same answer as the rule for the same days", () => {
    const s = state([tab("a", { lastActive: NOW - 9 * DAY }), tab("b", { lastActive: NOW - 30 * DAY }), tab("c", { pinned: true, lastActive: NOW - 50 * DAY })]);
    expect(tidyList(s, { tidyAfterDays: 7 }, NOW)).toEqual(tabsToTidy(s, NOW, 7));
  });

  it("does not change the state it reads", () => {
    const s = state([Object.freeze(tab("a", { lastActive: NOW - 30 * DAY }))]);
    Object.freeze(s.tabs);
    Object.freeze(s);
    expect(tidyList(s, { tidyAfterDays: 7 }, NOW).ids).toEqual(["a"]);
  });
});

describe("tidy automatically setting", () => {
  const row = (manifest as { settings?: { key: string; type?: string; title?: string; description?: string; default?: unknown }[] }).settings?.find((s) => s.key === "autoTidy");
  const keys = (manifest as { settings?: { key: string }[] }).settings?.map((s) => s.key) ?? [];

  it("is off by default, in the code", () => {
    expect(DEFAULT_SETTINGS.autoTidy).toBe(false);
    expect(readSettings(undefined).autoTidy).toBe(false);
  });

  it("keeps the manifest row in step with the code, in plain words, right after the days row", () => {
    expect(row?.type).toBe("boolean");
    expect(row?.default).toBe(DEFAULT_SETTINGS.autoTidy);
    expect(row?.title).toBe("Tidy inactive tabs automatically");
    expect(`${row?.title} ${row?.description}`).not.toMatch(/autoTidy|tidyAfterDays|[a-z][A-Z]/);
    expect(keys.indexOf("autoTidy")).toBe(keys.indexOf("tidyAfterDays") + 1);
  });

  it("reads only a true boolean", () => {
    expect(readSettings({ autoTidy: true }).autoTidy).toBe(true);
    for (const bad of ["true", 1, null, {}, undefined]) expect(readSettings({ autoTidy: bad }).autoTidy).toBe(false);
  });
});
