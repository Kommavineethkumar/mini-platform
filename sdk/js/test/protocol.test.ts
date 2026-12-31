import { describe, expect, it } from "vitest";
import { isEnvelope, parseInit } from "../src/protocol";
import { INIT, personalScope, teamScope } from "./harness";

describe("message validation", () => {
  it("hands on the keys a person moved for this app", () => {
    const moves = [{ from: { key: "C", code: "KeyC", ctrl: false, alt: false, shift: false, meta: false }, to: null, was: "C", now: null }];
    expect(parseInit({ ...good, appKeys: moves } as never)).toMatchObject({ ok: true, init: { appKeys: moves } });
    expect(parseInit({ ...good, appKeys: "x" } as never)).not.toHaveProperty("init.appKeys");
  });

  it("accepts only {mini:1,type:string} envelopes", () => {
    expect(isEnvelope({ mini: 1, type: "theme" })).toBe(true);
    expect(isEnvelope({ mini: 1, type: "x", id: "a", re: "b" })).toBe(true);
    for (const bad of [null, undefined, "init", 1, [], {}, { type: "init" }, { mini: 2, type: "init" }, { mini: 1 }, { mini: 1, type: 5 }, { mini: 1, type: "x", id: 3 }, { mini: 1, type: "x", re: {} }]) expect(isEnvelope(bad)).toBe(false);
  });
  const good = { mini: 1 as const, type: "init", ...INIT };
  it("takes the window a frame is in and the load of it, and nothing half said", () => {
    expect(parseInit({ ...good, window: { id: "b1", load: "l1", more: 1 } } as never)).toMatchObject({ ok: true, init: { window: { id: "b1", load: "l1" } } });
    for (const window of [undefined, "b1", { id: "b1" }, { id: 1, load: "l1" }]) expect(parseInit({ ...good, window } as never)).not.toHaveProperty("init.window");
  });
  it("parses a valid init and trims the host url", () => {
    const r = parseInit({ ...good, hostUrl: "http://127.0.0.1:7410/" } as never);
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
    const r = parseInit({ ...good, ...patch } as never);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.problem).toContain(name === "slot" ? "slot" : "init.");
  });
  it("accepts the settings-page slot (a surface drawn inside Settings, CONTRACT § 3.14)", () => {
    const r = parseInit({ ...good, view: { id: "diagnostics", instance: "i", slot: "settings-page" } } as never);
    expect(r.ok && r.init.view.slot).toBe("settings-page");
  });
  it("keeps init.material only when it is Liquid Glass (Classic and older shells omit it)", () => {
    const liquid = parseInit({ ...good, material: "liquid" } as never);
    expect(liquid.ok && liquid.init.material).toBe("liquid");
    for (const material of [undefined, "classic", "glass", 1]) {
      const r = parseInit({ ...good, material } as never);
      expect(r.ok && "material" in r.init).toBe(false);
    }
  });
  it("keeps init.view.resume only when it is true (older shells omit it)", () => {
    const r = parseInit({ ...good, view: { ...good.view, params: { tabId: "t" }, resume: true } } as never);
    expect(r.ok && r.init.view).toMatchObject({ params: { tabId: "t" }, resume: true });
    const off = parseInit({ ...good, view: { ...good.view, resume: "yes" } } as never);
    expect(off.ok && "resume" in off.init.view).toBe(false);
  });
  it("defaults settings to {}", () => {
    const { settings, ...rest } = good;
    const r = parseInit(rest as never);
    expect(r.ok && r.init.settings).toEqual({});
  });
  it("preserves optional boolean init.desktop and rejects non-boolean values", () => {
    const desk = parseInit({ ...good, desktop: true } as never);
    const web = parseInit({ ...good, desktop: false } as never);
    const bad = parseInit({ ...good, desktop: "yes" } as never);
    expect(desk.ok && desk.init.desktop).toBe(true);
    expect(web.ok && web.init.desktop).toBe(false);
    expect(bad.ok).toBe(false);
  });

  // Design § 8, spec 25.
  it("accepts a missing collab", () => {
    const r = parseInit(good as never);
    expect(r.ok).toBe(true);
    expect(r.ok && "collab" in r.init).toBe(false);
  });
  it("accepts a valid collab scope and returns a clean copy", () => {
    for (const scope of [teamScope("member"), teamScope("guest", { project: false }), teamScope("viewer", { self: false }), { ...teamScope("viewer"), guest: true as const }, personalScope()]) {
      const r = parseInit({ ...good, collab: { ...scope, extra: "dropped" } } as never);
      expect(r.ok && r.init.collab).toEqual(scope);
    }
    // Capabilities narrower than the role's table are fine (an org policy); wider are not.
    const narrowed = { ...teamScope("member"), capabilities: { canRead: true, canWrite: true, canArrange: false, isPersonal: false } };
    expect(parseInit({ ...good, collab: narrowed } as never).ok).toBe(true);
  });
  const t = teamScope("member");
  it.each([
    ["not an object", "nope", "collab must be an object"],
    ["an array", [], "collab must be an object"],
    ["kind", { ...t, kind: "team" }, "collab.kind"],
    ["workspaceId", { ...t, workspaceId: "" }, "collab.workspaceId"],
    ["projectId in a project scope", { ...t, projectId: undefined }, "collab.projectId"],
    ["account in a team scope", { ...t, account: undefined }, "collab.account"],
    ["key", { ...t, key: 7 }, "collab.key"],
    ["key prefix", { ...t, key: "p:ws_1" }, 'must start with "j:"'],
    ["label", { ...t, label: "Design" }, "collab.label"],
    ["label.project", { ...t, label: { workspace: "Design", project: 3 } }, "collab.label.project"],
    ["role", { ...t, role: "superuser" }, 'collab.role "superuser" is not a known role'],
    ["capabilities", { ...t, capabilities: { canRead: true, canWrite: "yes", canArrange: true, isPersonal: false } }, "collab.capabilities"],
    ["capabilities missing", { ...t, capabilities: undefined }, "collab.capabilities"],
    ["isPersonal", { ...t, capabilities: { ...t.capabilities, isPersonal: true } }, "isPersonal"],
    ["widened capabilities", { ...teamScope("guest"), capabilities: { canRead: true, canWrite: true, canArrange: false, isPersonal: false } }, 'more than the role "guest" allows'],
    ["personal role", { ...personalScope(), role: "member" }, 'must be "owner" in a personal scope'],
    ["self", { ...t, self: { id: "", name: "Me" } }, "collab.self"],
  ])("rejects a malformed collab: %s", (_n, collab, want) => {
    const r = parseInit({ ...good, collab } as never);
    expect(r.ok).toBe(false);
    if (!r.ok) { expect(r.problem).toContain(want); expect(r.problem.startsWith("init.collab")).toBe(true); }
  });
});
