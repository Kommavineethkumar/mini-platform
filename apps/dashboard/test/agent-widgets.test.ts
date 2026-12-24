// The Dashboard's widgets for an agent: which there are to add (`dashboard.widgets.available.v1`, answered by the view), and taking off,
// resizing, moving and putting back any of them (`dashboard.tile.remove.v1`, `.update.v1`, `.restore.v1`), queued by the worker and done
// by the open Dashboard, where Undo takes them back.
import { describe, expect, it, vi } from "vitest";
import manifest from "../manifest.json";
import type { HostApi } from "../src/client";
import { DOC_KEY } from "../src/core/doc";
import { INBOX_PREFIX, MAX_OFF, OFF_PREFIX, applyInbox, queueTile, queueTileChange } from "../src/core/inbox";
import type { Doc, Instance, WidgetDecl } from "../src/core/types";
import { AVAILABLE_ACTION, availableWidgets } from "../src/core/widgetsAvailable";
import { Store, type Kv } from "../src/store";
import { widgetsForAgent } from "../src/widgetsForAgent";
import worker from "../src/worker";

const decl = (o: Partial<WidgetDecl> = {}): WidgetDecl => ({ appId: "dev.mini.notes", appName: "Notes", id: "recent", title: "Recent notes", description: "The notes you changed last", action: "notes.recent.v1", sizes: ["s", "m"], defaultSize: "s", refreshSec: 60, ...o });
const LINKS: Instance = { id: "w_links", ref: { t: "builtin", id: "links" }, size: "m", input: { links: [{ id: "l1", title: "My bank", url: "https://bank.example" }] } };
const CLOCK: Instance = { id: "w_clock", ref: { t: "builtin", id: "clock" }, size: "s" };
const NOTES: Instance = { id: "w_notes", ref: { t: "app", app: "dev.mini.notes", widget: "recent" }, size: "m" };
const MADE: Instance = { id: "w_made", ref: { t: "custom", id: "c_1" }, size: "l" };
const doc = (items: Instance[]): Doc => ({ v: 1, items, customs: items.includes(MADE) ? { c_1: { id: "c_1", title: "Open tasks", source: { action: "a.b.v1" }, template: "list", map: {}, refreshSec: 300 } } : {}, edited: true, seeded: [] });

/** One storage under a worker called by an agent and the open Dashboard, as on a computer. */
function place(items: Instance[] | null, decls: WidgetDecl[] = [decl()], over: Partial<HostApi> = {}) {
  const data = new Map<string, unknown>(items ? [[DOC_KEY, doc(items)]] : []);
  const kv: Kv = {
    async get(k) { return structuredClone(data.get(k) ?? null); }, async set(k, v) { data.set(k, structuredClone(v)); },
    async delete(k) { data.delete(k); }, async list(p = "") { return [...data.keys()].filter((k) => k.startsWith(p)).sort(); },
  };
  const ctx = { actor: { kind: "agent", appId: "dev.mini.agent", runId: "r1" }, task: "r1", context: { workspace: "local:w" }, settings: {}, log: () => {}, invoke: async () => ({}),
    async cap(_c: string, op: string, a: { key: string; value?: unknown; prefix?: string }) {
      if (op === "get") return { value: await kv.get(a.key) };
      if (op === "list") return { keys: await kv.list?.(a.prefix) };
      if (op === "delete") return kv.delete?.(a.key);
      return kv.set(a.key, a.value);
    } } as unknown as Parameters<(typeof worker)["dashboard.tile.remove.v1"]>[1];
  const host = { widgets: async () => ({ decls, source: "widgets" }), actions: async () => [], invokeRead: async () => ({ kind: "metric", value: 1 }), activity: async () => [], requests: async () => ({ ok: false, reason: "forbidden", message: "no" }),
    summary: async () => ({ count: 0, apps: [], sessions: null, source: "actions" }), appIconUrl: () => "", openView: vi.fn(), askAgent: async () => "intent", toast: vi.fn(), ...over } as unknown as HostApi;
  const open = async () => { const s = new Store({ host, kv, workspace: () => "local:w", saveDelayMs: 0, clock: { now: () => Date.now(), setTimer: () => ({}) as never, clearTimer: () => {} } as never }); await s.load(); return s; };
  return { data, kv, ctx, host, open, queued: () => [...data.keys()].filter((k) => k.startsWith(INBOX_PREFIX)) };
}
const ids = (s: Store) => s.doc.value?.items.map((i) => i.id);
/** Two calls are never in the same millisecond on a computer. */
const later = () => new Promise((r) => setTimeout(r, 2));

describe("taking any widget off", () => {
  it("leaves the open Dashboard, says so with Undo, and Undo has it back with its settings", async () => {
    const p = place([LINKS, CLOCK, NOTES]);
    const s = await p.open();
    const out = await worker["dashboard.tile.remove.v1"]({ ids: ["w_links"] }, p.ctx);
    expect(out).toMatchObject({ queued: true, undo: { action: "dashboard.tile.restore.v1", title: "Put “Quick links” back on the Dashboard" } });
    expect(ids(s)).toEqual(["w_links", "w_clock", "w_notes"]); // the open Dashboard is the only writer
    await s.pullInbox();
    expect(ids(s)).toEqual(["w_clock", "w_notes"]);
    expect(s.toastText.value).toBe("One widget was taken off your Dashboard.");
    expect(s.toastOffer.value).toBe("undo");
    expect(p.queued()).toEqual([]);
    s.undo();
    expect(s.doc.value?.items[0]).toEqual(LINKS);
    await s.pullInbox();
    expect(ids(s)).toEqual(["w_links", "w_clock", "w_notes"]); // not done a second time
    s.dispose();
  });

  it("can be put back later, by another window, where it was: settings, and the widget the person made", async () => {
    const p = place([CLOCK, LINKS, MADE, NOTES]);
    const { undo } = await worker["dashboard.tile.remove.v1"]({ ids: ["w_links", "w_made"] }, p.ctx);
    const first = await p.open(); // done as it opened, and that window is gone with its Undo
    expect(ids(first)).toEqual(["w_clock", "w_notes"]);
    expect(first.doc.value?.customs).toEqual({});
    await first.flush();
    first.dispose();
    expect(undo?.title).toBe("Put 2 widgets back on the Dashboard");
    expect(JSON.stringify(undo)).not.toContain("bank");
    await worker["dashboard.tile.restore.v1"](undo?.input as { removal: string }, p.ctx);
    const s = await p.open();
    expect(s.doc.value?.items).toEqual([CLOCK, LINKS, MADE, NOTES]);
    expect(s.doc.value?.customs.c_1?.title).toBe("Open tasks");
    expect(s.toastText.value).toBe("2 widgets are back on your Dashboard.");
    // a second press does not add them twice
    await worker["dashboard.tile.restore.v1"](undo?.input as { removal: string }, p.ctx);
    await s.pullInbox();
    expect(ids(s)).toHaveLength(4);
    s.dispose();
  });

  it("taken off and put back while the Dashboard was closed leaves it as it was", async () => {
    const p = place([LINKS, CLOCK]);
    const { undo } = await worker["dashboard.tile.remove.v1"]({ ids: ["w_links"] }, p.ctx);
    await later();
    await worker["dashboard.tile.restore.v1"](undo?.input as { removal: string }, p.ctx);
    const s = await p.open();
    expect(s.doc.value?.items).toEqual([LINKS, CLOCK]);
    s.dispose();
  });

  it("refuses ids that are not there, all of it, and still takes the ones an add answered", async () => {
    const p = place([LINKS]);
    await expect(worker["dashboard.tile.remove.v1"]({ ids: ["w_links", "w_gone"] }, p.ctx)).rejects.toMatchObject({ code: "invalid_input", message: expect.stringContaining("“w_gone”") });
    for (const bad of [{ ids: [] }, { ids: "w_links" }, {}, { ids: ["../x"] }]) await expect(worker["dashboard.tile.remove.v1"](bad as never, p.ctx)).rejects.toThrow("ids");
    expect(p.queued()).toEqual([]);
    const added = await worker["dashboard.tile.add.v1"]({ kind: "widget", app: "dev.mini.notes", widget: "recent" }, p.ctx);
    expect(added.undo).toEqual({ action: "dashboard.tile.remove.v1", input: { ids: [added.id] }, title: "Take the widget off the Dashboard again" });
    const out = await worker["dashboard.tile.remove.v1"](added.undo?.input as { ids: string[] }, p.ctx);
    expect(out.undo).toBeUndefined(); // it was never on the Dashboard
    const s = await p.open();
    expect(ids(s)).toEqual(["w_links"]);
    expect(s.toastText.value).toBeUndefined();
    s.dispose();
  });

  it("a removal it does not know, or one kept too long ago, can't be put back, and only the last ones are kept", async () => {
    const p = place([LINKS, CLOCK]);
    for (const removal of ["r_none", "", "x", 5]) await expect(worker["dashboard.tile.restore.v1"]({ removal } as never, p.ctx)).rejects.toThrow(/kept|removal/);
    p.data.set(`${OFF_PREFIX}r_old`, { at: Date.now() - 31 * 86_400_000, tiles: [{ item: LINKS, index: 0 }] });
    await expect(worker["dashboard.tile.restore.v1"]({ removal: "r_old" }, p.ctx)).rejects.toMatchObject({ code: "not_found" });
    for (let i = 0; i < MAX_OFF + 2; i++) await worker["dashboard.tile.remove.v1"]({ ids: ["w_clock"] }, p.ctx);
    const kept = [...p.data.keys()].filter((k) => k.startsWith(OFF_PREFIX));
    expect(kept).toHaveLength(MAX_OFF);
    expect(kept).not.toContain(`${OFF_PREFIX}r_old`);
  });
});

describe("resizing and moving one", () => {
  const change = async (p: ReturnType<typeof place>, input: object) => { await later(); return worker["dashboard.tile.update.v1"](input as never, p.ctx); };

  it("changes on the open Dashboard, one Undo takes it back, and so does the answer's undo", async () => {
    const p = place([LINKS, CLOCK, NOTES]);
    const s = await p.open();
    const { undo } = await change(p, { id: "w_notes", size: "s", position: "first" });
    expect(undo).toEqual({ action: "dashboard.tile.update.v1", input: { id: "w_notes", size: "m", position: 3 }, title: "Put the widget back as it was" });
    await s.pullInbox();
    expect(ids(s)).toEqual(["w_notes", "w_links", "w_clock"]);
    expect(s.doc.value?.items[0]?.size).toBe("s");
    expect([s.toastText.value, s.toastOffer.value]).toEqual(["One widget was changed on your Dashboard.", "undo"]);
    s.undo();
    expect(s.doc.value?.items).toEqual([LINKS, CLOCK, NOTES]);
    s.redo();
    await s.flush();
    await change(p, undo?.input ?? {});
    await s.pullInbox();
    expect(s.doc.value?.items).toEqual([LINKS, CLOCK, NOTES]);
    s.dispose();
  });

  it("asked and undone while the Dashboard was closed comes to nothing, in the order asked", async () => {
    const p = place([LINKS, CLOCK]);
    const { undo } = await change(p, { id: "w_links", size: "l" });
    await change(p, undo?.input ?? {});
    const s = await p.open();
    expect(s.doc.value?.items).toEqual([LINKS, CLOCK]);
    s.dispose();
  });

  it("places: first is under the greeting, as on the screen; a place past the end is the last", () => {
    const greeting: Instance = { id: "w_hi", ref: { t: "builtin", id: "greeting" }, size: "xl" };
    const at = (position: unknown) => applyInbox(doc([greeting, LINKS, CLOCK, NOTES]), [queueTileChange({ id: "w_notes", position }, doc([greeting, LINKS, CLOCK, NOTES])).entry]).doc.items.map((i) => i.id);
    expect(at("first")).toEqual(["w_hi", "w_notes", "w_links", "w_clock"]);
    expect(at(1)).toEqual(["w_notes", "w_hi", "w_links", "w_clock"]);
    expect(at(3)).toEqual(["w_hi", "w_links", "w_notes", "w_clock"]);
    expect(at("last")).toEqual(["w_hi", "w_links", "w_clock", "w_notes"]);
    expect(at(99)).toEqual(at("last"));
  });

  it("a size the widget does not have: refused where the worker knows, else left as it is", async () => {
    const p = place([CLOCK, NOTES]);
    await expect(change(p, { id: "w_clock", size: "xl" })).rejects.toMatchObject({ code: "invalid_input", message: "This widget only comes in s, m." });
    expect((await change(p, { id: "w_notes", size: "xl" })).note).toContain("keeps the one it has");
    const s = await p.open();
    expect(s.doc.value?.items).toEqual([CLOCK, NOTES]);
    expect(s.toastText.value).toBeUndefined();
    s.dispose();
  });

  it.each([[{}, "id"], [{ id: "w_gone", size: "s" }, "w_gone"], [{ id: "w_clock" }, "position"], [{ id: "w_clock", size: "huge" }, "size"], [{ id: "w_clock", position: 0 }, "position"], [{ id: "w_clock", position: "top" }, "position"]])("refuses %o", async (input, words) => {
    const p = place([CLOCK]);
    await expect(change(p, input)).rejects.toMatchObject({ code: "invalid_input", message: expect.stringContaining(words) });
    expect(p.queued()).toEqual([]);
  });

  it("one that arrived with a change stays when the change is undone", async () => {
    const p = place([LINKS, CLOCK]);
    const s = await p.open();
    const added = await worker["dashboard.tile.add.v1"]({ kind: "widget", app: "dev.mini.notes", widget: "recent" }, p.ctx);
    await change(p, { id: "w_clock", position: "first" });
    await s.pullInbox();
    expect(ids(s)).toEqual(["w_clock", "w_links", added.id]);
    s.undo();
    expect(ids(s)).toEqual(["w_links", "w_clock", added.id]);
    s.dispose();
  });

  it("changes nothing on a Dashboard the organisation sets", async () => {
    const p = place([LINKS], [decl()], { policy: async () => ({}), orgConfig: async () => ({ values: { layout: { items: [{ widget: "builtin:clock" }] }, layoutMode: "fixed" } }) });
    await change(p, { id: "w_links", size: "l" });
    const s = await p.open();
    expect(s.doc.value?.items.map((i) => i.ref)).toEqual([{ t: "builtin", id: "clock" }]);
    s.dispose();
  });
});

describe("which widgets there are", () => {
  const decls = [decl(), decl({ appId: "dev.mini.sysmon", appName: "System Monitor", id: "cpu", title: "Processor", description: "How busy this computer is" }), decl({ id: "bar", title: "Sidebar only", placements: ["sidebar"] })];
  const o = { decls, items: [NOTES, CLOCK], team: false, locked: false };

  it("lists the apps' and the Dashboard's own that can be placed, those not there first, each with what adding it needs", () => {
    const out = availableWidgets({}, o);
    expect(out.widgets.find((w) => w.widget === "cpu")).toEqual({ app: "dev.mini.sysmon", widget: "cpu", title: "Processor", appName: "System Monitor", shows: "How busy this computer is", sizes: ["s", "m"], size: "s", onDashboard: [] });
    expect(out.widgets.slice(-2).map((w) => [w.widget, w.onDashboard])).toEqual([["clock", ["w_clock"]], ["recent", ["w_notes"]]]);
    const names = out.widgets.map((w) => w.widget);
    for (const no of ["bar", "team-links", "note", "page"]) expect(names).not.toContain(no);
    expect(out.widgets.find((w) => w.widget === "countdown")?.setUp).toBe(true);
    expect(availableWidgets({}, { ...o, team: true }).widgets.map((w) => w.widget)).toContain("team-links");
  });

  it("finds by words in any order, says how many more, and when there is none", () => {
    expect(availableWidgets({ query: "computer BUSY" }, o).widgets.map((w) => w.widget)).toEqual(["cpu"]);
    expect(availableWidgets({ query: "notes" }, o).widgets.map((w) => w.widget)).toContain("recent");
    const few = availableWidgets({ limit: 2 }, o);
    expect(few.widgets).toHaveLength(2);
    expect(few.note).toContain(`${few.total - 2} more`);
    expect(availableWidgets({ query: "weather in Rome" }, o)).toMatchObject({ widgets: [], total: 0, note: expect.stringContaining("No installed app") });
    for (const bad of [{ query: 5 }, { limit: 0 }, { limit: "all" }]) expect(() => availableWidgets(bad, o)).toThrow();
  });

  it("each one it lists can be added as it says, and lands at a size it has", () => {
    for (const w of availableWidgets({}, { ...o, items: [] }).widgets) {
      const { entry } = queueTile([], { kind: "widget", app: w.app, widget: w.widget });
      const r = applyInbox(doc([]), [entry], decls);
      expect(r.doc.items).toHaveLength(1);
      expect(r.doc.items[0]?.size).toBe(w.size);
      expect(availableWidgets({}, { ...o, items: r.doc.items }).widgets.find((x) => x.app === w.app && x.widget === w.widget)?.onDashboard).toEqual([entry?.id]);
      const small = queueTile([], { kind: "widget", app: w.app, widget: w.widget, size: w.sizes[0] ?? "s" }).entry;
      expect(applyInbox(doc([]), [small], decls).doc.items[0]?.size).toBe(w.sizes[0]);
    }
  });

  it("the view answers from the kept dashboard before it has read its own, says when nothing can change, and never that there are none when it could not ask", async () => {
    const p = place([NOTES], decls);
    const ask = (host: Partial<HostApi>, store = { docWorkspace: "", doc: { peek: () => null } }) => widgetsForAgent({ query: "notes" }, { host: { ...p.host, ...host } as HostApi, kv: p.kv, store: store as never, context: () => ({ workspace: "local:w" }) });
    expect((await ask({})).widgets[0]).toMatchObject({ widget: "recent", onDashboard: ["w_notes"] });
    expect((await ask({}, { docWorkspace: "local:w", doc: { peek: () => doc([]) as never } })).widgets[0]?.onDashboard).toEqual([]);
    expect(await ask({ orgConfig: async () => ({ values: { layout: { items: ["builtin:clock"] }, layoutMode: "fixed" } }) })).toMatchObject({ locked: true, note: expect.stringContaining("organisation") });
    expect((await ask({ orgConfig: async () => { throw new Error("offline"); } })).locked).toBeUndefined();
    await expect(ask({ widgets: async () => ({ decls: [], source: "none", note: "This Mini does not list apps' widgets." }) })).rejects.toThrow("does not list");
  });
});

describe("the three places an action is said in", () => {
  it("every worker action of the manifest has its handler and the other way round; the view has the one it answers", () => {
    const by = (handler: string) => manifest.actions.filter((a) => a.handler === handler).map((a) => a.id).sort();
    expect(Object.keys(worker).filter((k) => k.startsWith("dashboard.")).sort()).toEqual(by("worker"));
    expect(by("ui")).toEqual([AVAILABLE_ACTION]);
  });
  it("says its effect honestly", () => {
    const side = (id: string) => manifest.actions.find((a) => a.id === id)?.sideEffect;
    expect(side("dashboard.widgets.available.v1")).toBe("none");
    for (const id of ["dashboard.tile.add.v1", "dashboard.tile.remove.v1", "dashboard.tile.update.v1", "dashboard.tile.restore.v1"]) expect(side(id)).toBe("local");
  });
});
