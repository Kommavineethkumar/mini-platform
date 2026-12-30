// AK8 and AK19 on the Dashboard: pinned action tiles (destructive ones ask at every press, a team layout can pin one and it runs as the viewer),
// tiles queued by the shell's Widget Gallery, and app widgets read through the host's widget runtime (a `source` widget, stale and paused states).
import { describe, expect, it, vi } from "vitest";
import { Store, type Kv } from "../src/store";
import { DOC_KEY, sanitizeDoc } from "../src/core/doc";
import { INBOX_KEY, INBOX_PREFIX, applyInbox, queueTile, queueTileRemoval } from "../src/core/inbox";
import { parseTeamLayout, teamDoc } from "../src/core/orgPolicy";
import { parseDecl, type HostApi, type HostWidget } from "../src/client";
import type { ActionDef, Doc, WidgetDecl } from "../src/core/types";

const decl = (o: Partial<WidgetDecl> = {}): WidgetDecl => ({ appId: "dev.mini.notes", appName: "Notes", id: "recent", title: "Recent notes", action: "notes.recent.v1", sizes: ["s", "m"], defaultSize: "s", refreshSec: 60, ...o });
const act = (id: string, sideEffect: ActionDef["sideEffect"], over: Partial<ActionDef> = {}): ActionDef => ({ id, appId: "dev.mini.notes", title: id, sideEffect, ...over });
const memoryKv = (initial: Record<string, unknown> = {}): Kv & { data: Map<string, unknown> } => {
  const data = new Map<string, unknown>(Object.entries(initial));
  return { data, async get(k) { return structuredClone(data.get(k) ?? null); }, async set(k, v) { data.set(k, structuredClone(v)); } };
};
const clock = () => { const t = 1_000_000; return { now: () => t, setTimer: () => ({}) as never, clearTimer: () => {} } as never; };
function host(over: Partial<HostApi> = {}, decls: WidgetDecl[] = [], actions: ActionDef[] = []) {
  const calls: string[] = [];
  const h: HostApi = {
    async widgets() { return { decls, source: "widgets" }; },
    async actions() { return actions; },
    async invokeRead(a) { calls.push(`read:${a}`); return { kind: "metric", value: 1 }; },
    async invokePerson(a, i) { calls.push(`person:${a}:${JSON.stringify(i)}`); return {}; },
    async activity() { return []; },
    async requests() { return { ok: false, reason: "forbidden", message: "no" }; },
    async summary() { return { count: 0, apps: [], sessions: null, source: "actions" }; },
    appIconUrl: () => "",
    openView: vi.fn(), async askAgent() { return "intent"; }, toast: vi.fn(),
    ...over,
  } as HostApi;
  return Object.assign(h, { calls });
}
const doc = (items: Doc["items"]): Doc => ({ v: 1, items, customs: {}, edited: true, seeded: [] });
const tile = (action: string, input?: Record<string, unknown>) => ({ id: "t1", ref: { t: "action" as const, app: "dev.mini.notes", action, label: "Clean up", ...(input ? { input } : {}) }, size: "s" as const });
const make = (h: HostApi, kv: Kv) => new Store({ host: h, kv, saveDelayMs: 0, clock: clock() });

describe("pinned action tiles", () => {
  it("survive a save and a load, and bad ones are dropped", () => {
    const d = sanitizeDoc(doc([tile("notes.sweep.v1", { older: 30 }), { id: "bad", ref: { t: "action", app: "", action: "x" } as never, size: "s" }]));
    expect(d!.items).toHaveLength(1);
    expect(d!.items[0].ref).toEqual({ t: "action", app: "dev.mini.notes", action: "notes.sweep.v1", label: "Clean up", input: { older: 30 } });
  });

  it("run when pressed, with their input, and say so", async () => {
    const h = host({}, [], [act("notes.sync.v1", "local")]);
    const s = make(h, memoryKv({ [DOC_KEY]: doc([tile("notes.sync.v1", { full: true })]) }));
    await s.load();
    expect(s.state("t1").value.status).toBe("ok");
    await s.pressTile("t1");
    expect(h.calls).toEqual(['person:notes.sync.v1:{"full":true}']);
    expect(s.ran.value.t1).toEqual({ ok: true, text: "Done" });
    s.dispose();
  });

  it("ask before a destructive action, every time, and never run until confirmed", async () => {
    const h = host({}, [], [act("notes.empty.v1", "destructive", { description: "Deletes every note in the bin." })]);
    const s = make(h, memoryKv({ [DOC_KEY]: doc([tile("notes.empty.v1")]) }));
    await s.load();
    await s.pressTile("t1");
    expect(h.calls).toEqual([]);
    expect(s.confirming.value).toMatchObject({ id: "t1", body: "Deletes every note in the bin." });
    await s.runTile(s.confirming.value);
    expect(h.calls).toHaveLength(1);
    expect(s.confirming.value).toBeNull();
    await s.pressTile("t1");
    expect(s.confirming.value).not.toBeNull();
    expect(h.calls).toHaveLength(1);
    s.dispose();
  });

  it("does not run a replacement tile or carry a confirmation into another workspace", async () => {
    let workspace = "fixture-a";
    const original = tile("fixture.first.v1", { sample: "first" });
    const replacement = tile("fixture.second.v1", { sample: "second" });
    const h = host({}, [], [act("fixture.first.v1", "destructive"), act("fixture.second.v1", "destructive")]);
    const s = new Store({ host: h, kv: memoryKv({ [DOC_KEY]: doc([original]) }), clock: clock(), workspace: () => workspace });
    try {
      await s.load();
      await s.pressTile("t1");
      expect(s.confirming.value).not.toBeNull();
      s.doc.value = doc([replacement]);
      await s.runTile(s.confirming.value);
      expect(h.calls).toEqual([]);

      await s.pressTile("t1");
      expect(s.confirming.value).not.toBeNull();
      workspace = "fixture-b";
      await s.runTile(s.confirming.value);
      expect(h.calls).toEqual([]);

      workspace = "fixture-a";
      await s.pressTile("t1");
      await s.runTile(s.confirming.value);
      expect(h.calls).toEqual(['person:fixture.second.v1:{"sample":"second"}']);
    } finally {
      s.dispose();
    }
  });

  it("report a refusal in words instead of failing silently", async () => {
    const h = host({ async invokePerson() { throw Object.assign(new Error("A rule blocks that."), { code: "denied_by_rule" }); } }, [], [act("notes.sync.v1", "local")]);
    const s = make(h, memoryKv({ [DOC_KEY]: doc([tile("notes.sync.v1")]) }));
    await s.load();
    await s.pressTile("t1");
    expect(s.ran.value.t1.ok).toBe(false);
    expect(s.ran.value.t1.text).toBe("A rule blocks that.");
    s.dispose();
  });

  it("say when the action is not available", async () => {
    const s = make(host({}, [], []), memoryKv({ [DOC_KEY]: doc([tile("notes.gone.v1")]) }));
    await s.load();
    await s.pressTile("t1");
    expect(s.ran.value.t1.text).toContain("not available");
    s.dispose();
  });

  it("can be pinned from a team layout, and each member runs it as themselves", async () => {
    const layout = parseTeamLayout({ layout: { items: [{ widget: "builtin:clock" }, { widget: "action:dev.mini.notes:notes.sync.v1", size: "m" }, "action:bad"] }, layoutMode: "fixed" });
    expect(layout!.items.map((i) => i.ref.t)).toEqual(["builtin", "action"]);
    const d = teamDoc(layout!, []);
    expect(d.items.find((i) => i.ref.t === "action")).toMatchObject({ size: "m", ref: { app: "dev.mini.notes", action: "notes.sync.v1" } });
    // The press goes out through this member's own Dashboard (their token): `invokePerson` is the only path.
    const h = host({ policy: async () => ({}), orgConfig: async () => ({ values: { layout: { items: [{ widget: "action:dev.mini.notes:notes.sync.v1" }] }, layoutMode: "fixed" } }) }, [], [act("notes.sync.v1", "local")]);
    const s = make(h, memoryKv());
    await s.load();
    expect(s.fixed.value).toBe(true);
    const id = s.doc.value!.items[0].id;
    await s.pressTile(id);
    expect(h.calls).toEqual(["person:notes.sync.v1:{}"]);
    s.dispose();
  });
});

describe("tiles queued by the shell", () => {
  it("add an app widget and a pinned action, once", () => {
    let box: unknown[] = [];
    box = queueTile(box, { kind: "widget", app: "dev.mini.sysmon", widget: "cpu", size: "m" }).inbox;
    box = queueTile(box, { kind: "action", app: "dev.mini.notes", action: "notes.sync.v1", label: "Sync notes" }).inbox;
    expect(queueTile(box, { kind: "widget" }).error).toContain("needs");
    const base: Doc = { v: 1, items: [], customs: {}, edited: false, seeded: [] };
    const r = applyInbox(base, box);
    expect(r.doc.items.map((i) => i.ref)).toEqual([{ t: "app", app: "dev.mini.sysmon", widget: "cpu" }, { t: "action", app: "dev.mini.notes", action: "notes.sync.v1", label: "Sync notes" }]);
    expect(r.doc.items[0].size).toBe("m");
    expect(applyInbox(r.doc, box).added).toEqual([]);
  });

  it("come out again by the ids adding answered, and nothing else does", () => {
    const add = (widget: string) => queueTile([], { kind: "widget", app: "dev.mini.notes", widget }).entry as { id: string };
    const own: Doc = doc([{ id: "w_own", ref: { t: "app", app: "dev.mini.notes", widget: "own" }, size: "s" }]) as Doc;
    const a = add("one"), b = add("two");
    const added = applyInbox(own, [a, b]);
    expect(added.doc.items.map((i) => i.id)).toEqual(["w_own", a.id, b.id]);
    const back = applyInbox(added.doc, [queueTileRemoval({ ids: [a.id, "w_own"] }).entry]);
    expect(back.doc.items.map((i) => i.id)).toEqual(["w_own", b.id]);
    expect(back.consumed).toEqual([0]);
    expect(queueTileRemoval({ ids: ["w_own"] }).error).toContain("ids");
    // Added and taken back while the Dashboard was closed: nothing shows, and nothing is said to have been added.
    const both = applyInbox(own, [a, queueTileRemoval({ ids: [a.id] }).entry, b], [{ appId: "dev.mini.notes", appName: "Notes", id: "two", title: "Two notes", action: "x", sizes: ["m"], defaultSize: "m", refreshSec: 60 }]);
    expect(both.doc.items.map((i) => i.id)).toEqual(["w_own", b.id]);
    expect(both.added).toEqual(["Two notes"]);
    expect(both.consumed).toEqual([0, 1, 2]);
  });

  it("arrive in the order they were asked for, leave together, and the Dashboard's own Undo has them back", async () => {
    const base = memoryKv({ [DOC_KEY]: doc([]) });
    const kv = { ...base, async list(p: string) { return [...base.data.keys()].filter((k) => k.startsWith(p)).sort(); }, async delete(k: string) { base.data.delete(k); } };
    const s = make(host({}, [decl()]), kv);
    await s.load();
    const ids = ["zz", "aa", "mm"].map((widget, n) => {
      const e = queueTile([], { kind: "widget", app: "dev.mini.notes", widget }).entry as { id: string };
      kv.data.set(INBOX_PREFIX + e.id, { ...e, at: n + 1 });
      return e.id;
    });
    await s.pullInbox();
    expect(s.doc.value?.items.map((i) => i.id)).toEqual(ids);
    const out = queueTileRemoval({ ids }).entry as { id: string };
    kv.data.set(INBOX_PREFIX + out.id, out);
    await s.pullInbox();
    expect(s.doc.value?.items).toEqual([]);
    expect([...kv.data.keys()].filter((k) => k.startsWith(INBOX_PREFIX))).toEqual([]);
    s.undo();
    expect(s.doc.value?.items.map((i) => i.id)).toEqual(ids);
    s.dispose();
  });

  it("are picked up by the open Dashboard", async () => {
    const kv = memoryKv({ [DOC_KEY]: doc([]) });
    const s = make(host({}, [decl()]), kv);
    await s.load();
    kv.data.set(INBOX_KEY, queueTile([], { kind: "widget", app: "dev.mini.notes", widget: "recent" }).inbox);
    await s.pullInbox();
    expect(s.doc.value!.items).toHaveLength(1);
    expect(kv.data.get(INBOX_KEY)).toHaveLength(1); // legacy queue is retained
    s.dispose();
  });
});

describe("app widgets through the host's widget runtime", () => {
  const w = (o: Partial<HostWidget>): HostWidget => ({ status: "ok", data: { kind: "metric", value: 9 }, updatedAt: 5, ...o });
  const inst = { id: "i1", ref: { t: "app" as const, app: "dev.mini.notes", widget: "recent" }, size: "s" as const };

  it("reads a widget that has no action of its own", async () => {
    const reads: string[] = [];
    const h = host({ async widgetRead(a, wi) { reads.push(`${a}/${wi}`); return w({}); } }, [decl({ action: "" })]);
    const s = make(h, memoryKv({ [DOC_KEY]: doc([inst]) }));
    await s.load();
    await new Promise((r) => setTimeout(r, 0));
    expect(reads).toContain("dev.mini.notes/recent");
    expect((s.state("i1").value.data as { value: number }).value).toBe(9);
    expect(h.calls).toEqual([]);
    s.dispose();
  });

  it("asks the host to run the widget now on a manual Refresh or Retry, and lets it answer from its cache otherwise", async () => {
    const forced: (boolean | undefined)[] = [];
    const h = host({ async widgetRead(_a, _w, _i, force) { forced.push(force); return w({}); } }, [decl()]);
    const s = make(h, memoryKv({ [DOC_KEY]: doc([inst]) }));
    await s.load();
    await new Promise((r) => setTimeout(r, 0));
    expect(forced).toEqual([false]);
    s.refreshAll();
    await new Promise((r) => setTimeout(r, 0));
    s.refresh("i1");
    await new Promise((r) => setTimeout(r, 0));
    expect(forced).toEqual([false, true, true]);
    s.dispose();
  });

  it("keeps the data of a stale widget and says it is out of date; a paused one says why", async () => {
    let next = w({ status: "stale", updatedAt: 123 });
    const h = host({ async widgetRead() { return next; } }, [decl()]);
    const s = make(h, memoryKv({ [DOC_KEY]: doc([inst]) }));
    await s.load();
    await new Promise((r) => setTimeout(r, 0));
    expect(s.state("i1").value.host).toEqual({ status: "stale", reason: undefined, updatedAt: 123 });
    expect(s.state("i1").value.data).toBeDefined();
    next = w({ status: "paused", reason: "Paused: used too much" });
    s.refresh("i1");
    await new Promise((r) => setTimeout(r, 0));
    expect(s.state("i1").value.host?.reason).toBe("Paused: used too much");
    s.dispose();
  });

  it("says that an app is off, or is not there, though Mini lists the widgets of neither, and falls back to the action on a host without the runtime", async () => {
    // `GET /widgets` leaves out an app that is off, and `POST /widgets/read` answers `off` with its reason (crates/mini-host widgets.rs, widgetrt.rs).
    const said = async (reason: string, over: Partial<HostApi> = {}, decls: WidgetDecl[] = []) => {
      const s = make(host({ async widgetRead() { return w({ status: "off", data: null, updatedAt: null, reason }); }, ...over }, decls), memoryKv({ [DOC_KEY]: doc([inst]) }));
      await s.load(); await new Promise((r) => setTimeout(r, 0));
      const { error, code } = s.state("i1").value;
      s.dispose();
      return { error, code };
    };
    expect(await said("disabled")).toEqual({ error: "Notes is turned off. Turn it on in the Library to see this widget.", code: "app_off" });
    expect(await said("disabled", {}, [decl()])).toMatchObject({ code: "app_off" }); // turned off a moment ago: the list is from before
    expect((await said("not_installed")).error).toBe("This widget's app is not installed any more. Remove the widget, or install the app again.");
    expect((await said("no_widget")).error).toBe("Notes does not have this widget any more. Remove it from your dashboard.");
    expect((await said("", { async widgetRead() { throw Object.assign(new Error("nope"), { code: "not_found" }); } })).error).toMatch(/not installed any more/);
    const old = host({ async widgetRead() { throw Object.assign(new Error("nope"), { code: "not_found" }); } }, [decl()]);
    const b = make(old, memoryKv({ [DOC_KEY]: doc([inst]) }));
    await b.load(); await new Promise((r) => setTimeout(r, 0));
    expect(old.calls).toContain("read:notes.recent.v1");
    b.dispose();
  });

  it("tells the host which widgets are on screen, and none when hidden", async () => {
    const watched: unknown[][] = [];
    const h = host({ async widgetRead() { return w({}); }, async widgetWatch(l) { watched.push(l); } }, [decl()]);
    const s = make(h, memoryKv({ [DOC_KEY]: doc([inst]) }));
    await s.load();
    expect(watched.at(-1)).toEqual([{ app: "dev.mini.notes", widget: "recent", input: undefined }]);
    s.setHidden("test", true);
    expect(watched.at(-1)).toEqual([]);
    s.setHidden("test", false);
    expect(watched.at(-1)).toHaveLength(1);
    s.dispose();
  });

  it("does not offer a widget that lists no Dashboard placement, and reads placements from the host", () => {
    expect(parseDecl({ appId: "a", id: "w", title: "W", action: "x", placements: ["sidebar"] })!.placements).toEqual(["sidebar"]);
    expect(parseDecl({ appId: "a", id: "w", title: "W", sourceKind: "kv" })!.action).toBe("");
  });
});

describe("the buttons of an app's widget", () => {
  const app = { id: "i1", ref: { t: "app" as const, app: "dev.mini.notes", widget: "recent" }, size: "s" as const };
  const UNDECLARED = "That button runs an action its app does not declare, so Mini did not run it.";
  const mine = act("notes.done.v1", "local"), back = act("notes.reopen.v1", "local"), other = act("mail.send.v1", "external", { appId: "dev.mini.mail" });
  const pressed = (h: { calls: string[] }) => h.calls.filter((c) => c.startsWith("person:"));
  const open = async (h: HostApi, items: Doc["items"] = [app]) => { const s = make(h, memoryKv({ [DOC_KEY]: doc(items) })); await s.load(); return s; };

  it("run only what its own app declares, one or several at once", async () => {
    const h = host({}, [decl()], [mine, other]), s = await open(h);
    expect(await s.runAction("i1", { id: other.id, label: "Done" })).toBe(false);
    expect(s.toastText.value).toBe(UNDECLARED);
    expect(await s.runAction("i1", { id: "nobody.v1", label: "Done" })).toBe(false);
    expect(await s.runMany("i1", [{ id: other.id, label: "Add" }, { id: mine.id, label: "Add" }])).toEqual([UNDECLARED, null]);
    expect(pressed(h)).toEqual(["person:notes.done.v1:{}"]);
    expect(await s.runAction("i1", { id: mine.id, label: "Done" })).toBe(true);
    s.dispose();
  });

  it("offer a way back only when it is the same app's", async () => {
    const h = host({}, [decl()], [mine, back, other]), s = await open(h);
    await s.runAction("i1", { id: mine.id, label: "Done", done: "Marked done", undo: { id: other.id, input: {} } });
    expect(s.toastText.value).toBe("Marked done");
    expect(s.toastUndo.value).toBeUndefined();
    await s.runAction("i1", { id: mine.id, label: "Done", done: "Marked done", undo: { id: back.id, input: { id: "1" } } });
    s.toastUndo.value?.();
    await vi.waitFor(() => expect(pressed(h).at(-1)).toBe('person:notes.reopen.v1:{"id":"1"}'));
    s.dispose();
  });

  it("leave Mini's own cards and the widgets a person built free to use any app's action", async () => {
    const h = host({}, [], [other]), s = await open(h, [{ id: "g", ref: { t: "builtin", id: "greeting" }, size: "m" }]);
    expect(await s.runAction("g", { id: other.id, label: "Join" })).toBe(true);
    expect(await s.runAction("dayline", { id: other.id, label: "Focus" })).toBe(true);
    s.dispose();
  });

  it("know the actions of an app that came later", async () => {
    const actions = [mine];
    const h = host({ async invokePerson() { return { undo: { action: back.id, input: {} } }; }, async actions() { return [...actions]; } }, [decl()]), s = await open(h);
    await s.runAction("i1", { id: mine.id, label: "Done", done: "Marked done" });
    expect(s.toastUndo.value).toBeUndefined(); // its app does not have that action yet
    actions.push(back);
    await s.refreshDecls();
    await s.runAction("i1", { id: mine.id, label: "Done", done: "Marked done" });
    expect(s.toastUndo.value).toBeTypeOf("function");
    s.dispose();
  });
});
