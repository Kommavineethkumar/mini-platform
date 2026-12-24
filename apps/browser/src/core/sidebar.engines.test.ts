import { describe, expect, it } from "vitest";
import type { EngineInfo, EngineMenuCtx } from "../engines/model";
import { buildEntries, CommandError, diffEntries, planCommand, tabActions } from "./sidebar";
import { emptyTabs, tabsReducer as r } from "./tabs";
import type { TabAction } from "./tabs";
import type { TabsState } from "./types";

const sys: EngineInfo = { id: "system", family: "webkit", label: "System", builtIn: true, installed: true, downloaded: true, available: true };
const chr: EngineInfo = { id: "dev.mini.engine.chromium", family: "chromium", label: "Chromium", builtIn: false, installed: true, downloaded: true, available: true };
const open = (s: TabsState, id: string, extra: Record<string, unknown> = {}) => r(s, { type: "open", id, url: `https://${id}.example/`, title: id, now: 1000, ...extra } as TabAction);
const ctx = (here = "system"): EngineMenuCtx => ({ engines: [sys, chr], current: "system", rules: {}, effective: () => here });
const env = { now: 5000, uid: (p: string) => `${p}_n` };

describe("tab context menu: engines", () => {
  it("adds Reopen in … and Always open … in … when more than one engine is ready", () => {
    const s = open(emptyTabs(), "a");
    const ids = tabActions(s.tabs[0]!, s, ctx()).map((a) => a.id);
    expect(ids).toContain("reopen:dev.mini.engine.chromium");
    expect(ids).toContain("site:dev.mini.engine.chromium");
    expect(ids.indexOf("reopen:dev.mini.engine.chromium")).toBeLessThan(ids.indexOf("close"));
    expect(tabActions(s.tabs[0]!, s, ctx()).find((a) => a.id === "reopen:dev.mini.engine.chromium")!.label).toBe("Reopen in Chromium");
  });
  it("in Chromium the first item is Reopen in Built-in", () => {
    const s = open(emptyTabs(), "a");
    expect(tabActions(s.tabs[0]!, s, ctx("dev.mini.engine.chromium")).find((a) => a.id.startsWith("reopen:"))).toEqual({ id: "reopen:system", label: "Reopen in Built-in" });
  });
  it("is unchanged without engines, and never for an agent's tab", () => {
    const s = open(open(emptyTabs(), "a"), "b", { agent: true, activate: false });
    expect(tabActions(s.tabs[0]!, s).some((a) => /^(reopen|site):/.test(a.id))).toBe(false);
    expect(tabActions(s.tabs[1]!, s, ctx()).some((a) => /^(reopen|site):/.test(a.id))).toBe(false);
  });
  it("goes into the sidebar entry the shell draws its context menu from", () => {
    const s = open(emptyTabs(), "a");
    const e = buildEntries(s, { now: 1, engines: ctx() })[0]!;
    expect(e.actions!.some((a) => a.id === "reopen:dev.mini.engine.chromium")).toBe(true);
  });
});

describe("tab context menu: commands", () => {
  const s = open(open(emptyTabs(), "a"), "p", { private: true, activate: false });
  it("reopen becomes an effect", () => {
    expect(planCommand(s, "sidebar.action", { id: "a", action: "reopen:dev.mini.engine.chromium" }, env)).toEqual({ actions: [], effects: [{ kind: "reopen", id: "a", engine: "dev.mini.engine.chromium" }] });
  });
  it("a site rule is saved, or removed with none", () => {
    expect(planCommand(s, "sidebar.action", { id: "a", action: "site:dev.mini.engine.chromium" }, env).effects).toEqual([{ kind: "siteRule", id: "a", engine: "dev.mini.engine.chromium" }]);
    expect(planCommand(s, "sidebar.action", { id: "a", action: "site:none" }, env).effects).toEqual([{ kind: "siteRule", id: "a", engine: null }]);
  });
  it("private tabs keep no site rules, agent tabs are not moved under the agent", () => {
    expect(() => planCommand(s, "sidebar.action", { id: "p", action: "site:system" }, env)).toThrow(CommandError);
    const ag = open(emptyTabs(), "g", { agent: true });
    expect(() => planCommand(ag, "sidebar.action", { id: "g", action: "reopen:system" }, env)).toThrow(/agent is using/);
  });
  it("rejects an empty engine", () => {
    expect(() => planCommand(s, "sidebar.action", { id: "a", action: "reopen:" }, env)).toThrow(CommandError);
  });
});

describe("sidebar entry: the engine a tab names", () => {
  const CHR = "dev.mini.engine.chromium";
  const s = open(emptyTabs(), "a");
  const badge = (here: string, current = "system") => buildEntries(s, { now: 1, engines: { ...ctx(here), current } })[0]?.badge;
  it("is named only when it is not the one new tabs open in, whichever that is", () => {
    expect(badge("system")).toBeUndefined();
    expect(badge(CHR)).toBe("Chromium");
    expect(badge(CHR, CHR)).toBeUndefined();
    expect(badge("system", CHR)).toBe("Built-in");
    // A default this computer no longer lists: as if it were Built-in.
    expect(badge("system", "gone")).toBeUndefined();
    expect(badge(CHR, "gone")).toBe("Chromium");
  });
  it("a tab back in the usual engine takes the name away, since the host keeps one an update leaves out", () => {
    const at = (here: string) => buildEntries(s, { now: 1, engines: ctx(here) });
    const first = diffEntries(new Map(), at(CHR));
    expect(first.upsert[0]?.badge).toBe("Chromium");
    const back = diffEntries(first.json, at("system"));
    expect(back.upsert.map((e) => e.badge)).toEqual([""]);
    expect(diffEntries(back.json, at("system")).upsert).toEqual([]);
  });
});
