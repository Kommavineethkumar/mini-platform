import { describe, expect, it } from "vitest";
import { isEnvelope, parseInit } from "../src/protocol";
import { INIT } from "./harness";

describe("message validation", () => {
  it("accepts only {mini:1,type:string} envelopes", () => {
    expect(isEnvelope({ mini: 1, type: "theme" })).toBe(true);
    expect(isEnvelope({ mini: 1, type: "x", id: "a", re: "b" })).toBe(true);
    for (const bad of [null, undefined, "init", 1, [], {}, { type: "init" }, { mini: 2, type: "init" }, { mini: 1 }, { mini: 1, type: 5 }, { mini: 1, type: "x", id: 3 }, { mini: 1, type: "x", re: {} }]) expect(isEnvelope(bad)).toBe(false);
  });
  const good = { mini: 1 as const, type: "init", ...INIT };
  it("parses a valid init and trims the host url", () => {
    const r = parseInit({ ...good, hostUrl: "http://127.0.0.1:7410/" } as any);
    expect(r.ok && r.init.hostUrl).toBe("http://127.0.0.1:7410");
    expect(r.ok && r.init.view.slot).toBe("pane");
  });
  it.each([
    ["hostUrl", { hostUrl: "javascript:alert(1)" }],
    ["token", { token: "" }],
    ["app", { app: { id: 1 } }],
    ["view", { view: { id: "main" } }],
    ["slot", { view: { id: "main", instance: "i", slot: "floating" } }],
    ["context", { context: {} }],
    ["theme", { theme: "sepia" }],
    ["settings", { settings: [] }],
  ])("rejects a bad %s", (name, patch) => {
    const r = parseInit({ ...good, ...patch } as any);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.problem).toContain(name === "slot" ? "slot" : "init.");
  });
  it("accepts the settings-page slot (a surface drawn inside Settings, CONTRACT § 3.14)", () => {
    const r = parseInit({ ...good, view: { id: "diagnostics", instance: "i", slot: "settings-page" } } as any);
    expect(r.ok && r.init.view.slot).toBe("settings-page");
  });
  it("keeps init.view.resume only when it is true (older shells omit it)", () => {
    const r = parseInit({ ...good, view: { ...good.view, params: { tabId: "t" }, resume: true } } as any);
    expect(r.ok && r.init.view).toMatchObject({ params: { tabId: "t" }, resume: true });
    const off = parseInit({ ...good, view: { ...good.view, resume: "yes" } } as any);
    expect(off.ok && "resume" in off.init.view).toBe(false);
  });
  it("defaults settings to {}", () => {
    const { settings, ...rest } = good;
    const r = parseInit(rest as any);
    expect(r.ok && r.init.settings).toEqual({});
  });
  it("preserves optional boolean init.desktop and rejects non-boolean values", () => {
    const desk = parseInit({ ...good, desktop: true } as any);
    const web = parseInit({ ...good, desktop: false } as any);
    const bad = parseInit({ ...good, desktop: "yes" } as any);
    expect(desk.ok && desk.init.desktop).toBe(true);
    expect(web.ok && web.init.desktop).toBe(false);
    expect(bad.ok).toBe(false);
  });
});
