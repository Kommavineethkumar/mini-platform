import { describe, expect, it, vi } from "vitest";
import { PRESETS, addCommandCenter, presetDoc } from "../src/core/presets";
import { defaultDoc, sanitizeDoc, MAX_ITEMS } from "../src/core/doc";
import { builtinSpec } from "../src/core/builtins";
import { Store } from "../src/store";
import type { HostApi } from "../src/client";
import type { Doc, Instance, WidgetDecl } from "../src/core/types";

const decl = (appId: string, id: string, action: string, extra: Partial<WidgetDecl> = {}): WidgetDecl => ({ appId, appName: appId, id, title: id, action, sizes: ["s", "m"], defaultSize: "m", refreshSec: 60, ...extra });
const ALL: WidgetDecl[] = [
  decl("dev.mini.agent", "runs", "agent.widget.runs.v1", { sizes: ["s", "m", "l"] }),
  decl("dev.mini.agent", "bots", "agent.widget.bots.v1"),
  decl("dev.mini.focus", "active", "focus.widget.active.v1"),
  decl("dev.mini.teamboard", "due-soon", "teamboard.widget.due.v1", { sizes: ["s", "m", "l"] }),
  decl("dev.mini.recipes", "next-routines", "recipes.widget.next.v1", { sizes: ["s", "m", "l"] }),
];
const key = (i: Instance) => (i.ref.t === "builtin" ? i.ref.id : i.ref.t === "app" ? `${i.ref.app}:${i.ref.widget}` : i.ref.t);
const keys = (d: Doc) => d.items.map(key);

describe("layout presets", () => {
  it("offers Default, Today and Minimal, and Today is still found as Command Center", () => {
    expect(PRESETS.map((p) => p.title)).toEqual(["Default", "Today", "Minimal"]);
    expect(PRESETS.find((p) => p.id === "today")?.description).toMatch(/^Command Center/);
  });

  it("the Today built-in is a real widget an org layout or an import may name", () => {
    expect(builtinSpec("today")).toMatchObject({ title: "Today", defaultSize: "xl" });
    expect(sanitizeDoc({ v: 1, items: [{ id: "a", ref: { t: "builtin", id: "today" }, size: "xl" }], customs: {} })?.items).toHaveLength(1);
  });

  it("Default is the first-run dashboard", () => {
    const { doc, missing } = presetDoc("default", ALL);
    expect(missing).toEqual([]);
    expect(keys(doc)).toEqual(keys(defaultDoc(ALL)));
    expect(doc.edited).toBe(false);
  });

  it("Today (Command Center) leads with the briefing and the bot fleet", () => {
    const { doc, missing } = presetDoc("today", ALL);
    expect(missing).toEqual([]);
    expect(keys(doc)).toEqual(["today", "needs-you", "dev.mini.agent:bots", "dev.mini.agent:runs", "dev.mini.focus:active", "dev.mini.teamboard:due-soon", "dev.mini.recipes:next-routines", "links"]);
    expect(doc.items[0].size).toBe("xl");
    expect(new Set(doc.items.map((i) => i.id)).size).toBe(doc.items.length);
    expect(sanitizeDoc(JSON.parse(JSON.stringify(doc)))?.items).toHaveLength(doc.items.length);
  });

  it("leaves out widgets of apps that are not installed and names them", () => {
    const { doc, missing } = presetDoc("today", ALL.filter((w) => w.appId === "dev.mini.agent"));
    expect(keys(doc)).toEqual(["today", "needs-you", "dev.mini.agent:bots", "dev.mini.agent:runs", "links"]);
    expect(missing).toEqual(["Focus", "Due soon", "Next routines"]);
    expect(presetDoc("today", []).missing).toEqual(["Bot fleet", "Agent runs", "Focus", "Due soon", "Next routines"]);
  });

  it("only uses sizes a widget offers, and skips widgets that may not sit on a dashboard", () => {
    const tiny = ALL.map((w) => (w.id === "bots" ? { ...w, sizes: ["s" as const], defaultSize: "s" as const } : w.id === "active" ? { ...w, placements: ["sidebar"] } : w));
    const { doc, missing } = presetDoc("today", tiny);
    expect(doc.items.find((i) => key(i) === "dev.mini.agent:bots")?.size).toBe("s");
    expect(missing).toEqual(["Focus"]);
  });

  it("Minimal needs no other app", () => {
    expect(keys(presetDoc("minimal", []).doc)).toEqual(["greeting", "needs-you", "clock"]);
  });
});

describe("add Today and Bot fleet in one click", () => {
  it("puts Today first and the Bot fleet right after it, keeping the rest", () => {
    const before = defaultDoc(ALL);
    const r = addCommandCenter(before, ALL);
    expect(r.added).toEqual(["Today", "Bot fleet"]);
    expect(keys(r.doc)).toEqual(["today", "dev.mini.agent:bots", ...keys(before)]);
    expect(r.doc.edited).toBe(true);
  });

  it("never adds a card twice", () => {
    const once = addCommandCenter(defaultDoc(ALL), ALL).doc;
    const again = addCommandCenter(once, ALL);
    expect(again.doc).toBe(once);
    expect(again.added).toEqual([]);
  });

  it("adds Today alone when the Agent is not installed", () => {
    const r = addCommandCenter(defaultDoc([]), []);
    expect(r.added).toEqual(["Today"]);
    expect(r.missing).toEqual(["Bot fleet"]);
    expect(keys(r.doc)[0]).toBe("today");
  });

  it("respects the size of a dashboard", () => {
    const fullDoc: Doc = { v: 1, customs: {}, edited: true, seeded: [], items: Array.from({ length: MAX_ITEMS }, (_, i) => ({ id: `i${i}`, ref: { t: "builtin" as const, id: "clock" }, size: "s" as const })) };
    const r = addCommandCenter(fullDoc, ALL);
    expect(r.doc).toBe(fullDoc);
    expect(r.added).toEqual([]);
  });
});

function host(decls: WidgetDecl[], over: Partial<HostApi> = {}): HostApi & { calls: string[] } {
  const calls: string[] = [];
  const h: HostApi = {
    async widgets() { return { decls, source: "widgets" }; }, async actions() { return []; },
    async invokeRead(action) { calls.push(action); return { kind: "list", items: [{ title: action }] }; },
    async invokePerson() { return {}; }, async activity() { return []; },
    async requests() { return { ok: true, requests: [] }; },
    async summary() { return { count: 0, apps: [], sessions: null, source: "actions" }; },
    appIconUrl: () => "", openView: vi.fn(), async askAgent() { return "intent"; }, toast: vi.fn(), ...over,
  };
  return Object.assign(h, { calls });
}
const memory = () => { const data = new Map<string, unknown>(); return { data, async get(k: string) { return structuredClone(data.get(k) ?? null); }, async set(k: string, v: unknown) { data.set(k, structuredClone(v)); } }; };

describe("Store: presets and the Today briefing", () => {
  it("switches layout, saves it, and says what was left out", async () => {
    const kv = memory();
    const s = new Store({ host: host(ALL.slice(0, 2)), kv }); await s.load();
    s.applyPreset("today");
    expect(keys(s.doc.value!)).toEqual(["today", "needs-you", "dev.mini.agent:bots", "dev.mini.agent:runs", "links"]);
    expect(s.toastText.value).toBe("Switched to Today. Left out, because the app is not installed: Focus, Due soon, Next routines.");
    await s.flush();
    expect(JSON.stringify(kv.data.get("dashboard.v1"))).toContain('"today"');
    s.applyPreset("minimal");
    expect(keys(s.doc.value!)).toEqual(["greeting", "needs-you", "clock"]);
    s.applyPreset("default");
    expect(keys(s.doc.value!).slice(0, 4)).toEqual(["greeting", "needs-you", "activity", "links"]);
    s.dispose();
  });

  it("undoes a preset back to the layout from before it", async () => {
    const s = new Store({ host: host(ALL), kv: memory() }); await s.load();
    const before = keys(s.doc.value!);
    s.applyPreset("minimal");
    expect(keys(s.doc.value!)).toEqual(["greeting", "needs-you", "clock"]);
    expect(s.toastOffer.value).toBe("undo");
    expect(s.undo()).toBe(true);
    expect(keys(s.doc.value!)).toEqual(before);
    expect(s.toastText.value).toBe("Back to your old layout.");
    expect(s.canUndo.value).toBe(false);
    expect(s.undo()).toBe(false); // nothing left to undo
    expect(keys(s.doc.value!)).toEqual(before);
    s.dispose();
  });

  it("opens Settings at Diagnostics for a paused or failing widget", async () => {
    const h = host(ALL);
    const s = new Store({ host: h, kv: memory() }); await s.load();
    s.openDiagnostics();
    expect(h.openView).toHaveBeenCalledWith({ app: "core", view: "settings", params: { section: "diagnostics" } });
    s.dispose();
  });

  it("installs an app and adds its widget from the install prompt, or says where to get it outside Mini", async () => {
    const s = new Store({ host: host(ALL), kv: memory() }); await s.load();
    const e = { appId: "dev.mini.moldable", appName: "Moldable", widget: "recent", title: "Recent" };
    expect(s.installAndAdd(e, "m")).toBe(false);
    expect(s.toastText.value).toBe("Install Moldable from Mini's Library first.");
    const sent: unknown[] = [];
    s.toShell = (m) => { sent.push(m); };
    expect(s.installAndAdd(e, "m")).toBe(true);
    expect(sent).toEqual([{ target: "gallery", app: "dev.mini.moldable", widget: "recent", size: "m" }]);
    expect(s.toastText.value).toBe('Installing Moldable. "Recent" goes on your Dashboard when it is ready.');
    s.dispose();
  });

  it("adds the command center cards once", async () => {
    const s = new Store({ host: host(ALL), kv: memory() }); await s.load();
    const before = s.doc.value!.items.length;
    s.addCommandCenter();
    expect(keys(s.doc.value!).slice(0, 2)).toEqual(["today", "dev.mini.agent:bots"]);
    expect(s.toastText.value).toBe("Added Today and Bot fleet.");
    s.addCommandCenter();
    expect(s.doc.value!.items.length).toBe(before + 2);
    expect(s.toastText.value).toBe("Today and Bot fleet are already on your dashboard.");
    s.dispose();
  });

  it("never changes a dashboard the organization fixed", async () => {
    const s = new Store({ host: host(ALL, { orgConfig: async () => ({ values: { layout: { items: ["builtin:clock"] }, layoutMode: "fixed" } }) }), kv: memory() });
    await s.load();
    expect(s.fixed.value).toBe(true);
    const before = s.doc.value;
    s.applyPreset("today"); s.addCommandCenter(); s.applyPreset("minimal");
    expect(s.doc.value).toBe(before);
    expect(s.toastText.value).toContain("Your organization sets this dashboard");
    s.dispose();
  });

  it("gathers the briefing from every installed app", async () => {
    const h = host(ALL, {
      async requests() { return { ok: true, requests: [{ id: "q", kind: "action", summary: "Send", risk: "low", createdAt: 1 }] }; },
      async invokeRead(action) { h.calls.push(action); return action === "agent.runs.list.v1" ? { runs: [{ id: "r", status: "waiting", title: "T" }] } : { kind: "list", items: [{ title: action }] }; },
    });
    let now = 1_000_000;
    const s = new Store({ host: h, kv: memory(), now: () => now }); await s.load();
    h.calls.length = 0;
    now += 3_000;
    const d = (await s.loadBuiltin("today")) as any;
    // The dashboard's own cards may still be loading alongside, so only what the briefing must have asked for is checked.
    expect(h.calls).toEqual(expect.arrayContaining(["agent.runs.list.v1", "agent.widget.bots.v1", "focus.widget.active.v1", "recipes.widget.next.v1", "teamboard.widget.due.v1"]));
    expect(d.requests.requests).toHaveLength(1);
    expect(d.runs).toEqual([{ id: "r", status: "waiting", title: "T" }]);
    for (const k of ["bots", "focus", "due", "recipes"]) expect(d[k]).toMatchObject({ installed: true, data: { kind: "list" } });
    expect(d.due.data.items[0].title).toBe("teamboard.widget.due.v1");
    s.dispose();
  });

  it("does not call apps that are not installed, and one failure stays its own", async () => {
    const h = host(ALL.filter((w) => w.appId !== "dev.mini.recipes" && w.appId !== "dev.mini.focus"), {
      async requests() { throw new Error("boom"); },
      async invokeRead(action) { h.calls.push(action); if (action === "teamboard.widget.due.v1") throw new Error("Board is offline"); if (action === "agent.runs.list.v1") throw new Error("Runs are offline"); return { kind: "list", items: [{ title: "x" }] }; },
    });
    let now = 1_000_000;
    const s = new Store({ host: h, kv: memory(), now: () => now }); await s.load();
    h.calls.length = 0;
    now += 3_000;
    const d = (await s.loadBuiltin("today")) as any;
    expect(h.calls).not.toContain("recipes.widget.next.v1");
    expect(h.calls).not.toContain("focus.widget.active.v1");
    expect(d.requests).toBeNull();
    expect(d.recipes).toEqual({ installed: false });
    expect(d.focus).toEqual({ installed: false });
    expect(d.due.installed).toBe(true);
    expect(d.due.error).toContain("Board is offline");
    expect(d.runs).toEqual([]);
    expect(d.runsError).toContain("Runs are offline");
    expect(d.bots.data.items).toHaveLength(1);
    s.dispose();
  });

  it("with no Agent installed, runs are reported as missing rather than failed", async () => {
    const h = host([], { async invokeRead() { throw new Error("no such action"); } });
    const s = new Store({ host: h, kv: memory() }); await s.load();
    const d = (await s.loadBuiltin("today")) as any;
    expect(d.runs).toBeNull();
    expect(d.runsError).toBeUndefined();
    expect(d.bots).toEqual({ installed: false });
    s.dispose();
  });
});
