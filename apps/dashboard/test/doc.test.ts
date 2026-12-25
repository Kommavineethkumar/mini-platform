import { describe, expect, it } from "vitest";
import { addInstance, appKey, defaultAppPicks, defaultDoc, dropUnusedCustoms, exportDoc, newCustom, parseImport, reconcilePristine, removeInstance, sanitizeDoc, setOrder, setSize, upsertCustom } from "../src/core/doc";
import { applyInbox, queueSpec, queueTile, queueTileRemoval } from "../src/core/inbox";
import { actionList, buildWidgetRequest } from "../src/core/prompt";
import type { ActionDef, Doc, WidgetDecl } from "../src/core/types";

const decl = (appId: string, id: string, title: string, over: Partial<WidgetDecl> = {}): WidgetDecl => ({ appId, appName: appId, id, title, action: `${appId}.${id}.v1`, sizes: ["s", "m", "l"], defaultSize: "m", refreshSec: 300, ...over });
const installed = [decl("dev.mini.notes", "recent", "Recent"), decl("dev.mini.notes", "pinned", "Pinned notes"), decl("dev.mini.teamboard", "due-soon", "Due soon"), decl("dev.mini.agent", "runs", "Runs", { sizes: ["m", "l"], defaultSize: "l" })];

describe("first-run dashboard", () => {
  it("is greeting, Needs you, what is due, Recent activity and Quick links, then the other apps' widgets", () => {
    const d = defaultDoc(installed);
    expect(d.items.map((i) => (i.ref.t === "builtin" ? i.ref.id : `${i.ref.t}:${(i.ref as any).widget}`))).toEqual(["greeting", "needs-you", "app:due-soon", "activity", "links", "app:pinned", "app:runs"]);
    expect(d.edited).toBe(false);
    expect(d.items.find((i) => i.ref.t === "app" && i.ref.widget === "runs")!.size).toBe("l");
    expect(new Set(d.items.map((i) => i.id)).size).toBe(d.items.length);
    expect((d.items[4].input as any).links.length).toBeGreaterThan(3);
  });
  it("has just the built-ins when no other app is installed", () => {
    expect(defaultDoc([]).items).toHaveLength(4);
  });
  it("falls back to an app's first widget when none matches the usual one", () => {
    expect(defaultAppPicks([decl("dev.mini.notes", "all", "All notes")]).map((w) => w.id)).toEqual(["all"]);
  });
  it("an unedited dashboard gains apps installed later, once; an edited one does not", () => {
    const d0 = defaultDoc([installed[0], installed[1]]);
    expect(d0.items).toHaveLength(5);
    const d1 = reconcilePristine(d0, installed);
    expect(d1.items).toHaveLength(7);
    expect(d1.items[2].ref).toMatchObject({ widget: "due-soon" }); // what is due comes before what was done
    expect(reconcilePristine(d1, installed)).toBe(d1);
    const removed = removeInstance(d1, d1.items[6].id);
    expect(removed.edited).toBe(true);
    expect(reconcilePristine(removed, installed)).toBe(removed);
    const undone = { ...removeInstance(d1, d1.items[6].id), edited: false };
    expect(reconcilePristine(undone, installed).items).toHaveLength(6);   // already seeded: removing one does not bring it back
  });
});

describe("editing", () => {
  const base = () => defaultDoc([]);
  it("add, reorder, resize, remove", () => {
    let d = base();
    const [a, b, c, e] = d.items.map((i) => i.id);
    d = setOrder(d, [e, c, b, a]);
    expect(d.items.map((i) => i.id)).toEqual([e, c, b, a]);
    d = setOrder(d, [a]);
    expect(d.items.map((i) => i.id)).toEqual([a, e, c, b]);   // anything not listed keeps its place after
    d = setSize(d, a, "m");
    expect(d.items[0].size).toBe("m");
    expect(d.items[1]).toBe(setSize(d, a, "m").items[1]);       // unchanged widgets keep their identity (no re-render)
    d = removeInstance(d, b);
    expect(d.items).toHaveLength(3);
    d = addInstance(d, { id: "zz", ref: { t: "builtin", id: "clock" }, size: "s" }, 1);
    expect(d.items[1].id).toBe("zz");
  });
  it("drops customs nobody uses any more", () => {
    let d = base();
    const c = newCustom({ title: "T", source: { action: "a.b.v1" }, template: "metric", map: {}, refreshSec: 60 });
    d = upsertCustom(d, c);
    d = addInstance(d, { id: "i1", ref: { t: "custom", id: c.id }, size: "s" });
    expect(Object.keys(dropUnusedCustoms(d).customs)).toEqual([c.id]);
    expect(dropUnusedCustoms(removeInstance(d, "i1")).customs).toEqual({});
  });
});

describe("stored and imported documents are never trusted", () => {
  it("sanitizes junk", () => {
    expect(sanitizeDoc(null)).toBeNull();
    expect(sanitizeDoc({})).toBeNull();
    const d = sanitizeDoc({ items: [
      { id: "a", ref: { t: "builtin", id: "clock" }, size: "xl" },
      { id: "a", ref: { t: "builtin", id: "clock" }, size: "huge" },
      { id: "b", ref: { t: "builtin", id: "nope" }, size: "m" },
      { id: "c", ref: { t: "custom", id: "missing" }, size: "m" },
      { id: "d", ref: { t: "app", app: "x", widget: "y" }, size: "s", input: { limit: 3 }, title: "Mine" },
      "junk", null,
    ], customs: { bad: { source: {} }, "bad id!": {} } })!;
    expect(d.items.map((i) => i.size)).toEqual(["xl", "m", "s"]);
    expect(new Set(d.items.map((i) => i.id)).size).toBe(3);
    expect(d.items[2]).toMatchObject({ input: { limit: 3 }, title: "Mine" });
    expect(d.customs).toEqual({});
  });
  it("keeps a good custom widget and clamps its refresh", () => {
    const d = sanitizeDoc({ items: [{ id: "i", ref: { t: "custom", id: "c1" }, size: "m" }], customs: { c1: { title: "Pinned", source: { action: "notes.list.v1", input: { pinned: true } }, template: "list", map: { items: "$.notes", item: { title: "$.title", evil: 5 }, junk: 1 }, refreshSec: 5 } } })!;
    expect(d.customs.c1).toMatchObject({ id: "c1", title: "Pinned", template: "list", refreshSec: 30, source: { action: "notes.list.v1", input: { pinned: true } }, map: { items: "$.notes", item: { title: "$.title" } } });
    expect(d.items).toHaveLength(1);
  });
  it("exports and imports a dashboard unchanged", () => {
    let d = defaultDoc(installed);
    const c = newCustom({ title: "Pinned", source: { action: "notes.list.v1" }, template: "list", map: { items: "$.notes", item: { title: "$.title" } }, refreshSec: 120 });
    d = addInstance(upsertCustom(d, c), { id: "mine", ref: { t: "custom", id: c.id }, size: "l" });
    const json = exportDoc(d, 0);
    expect(JSON.parse(json)).toMatchObject({ format: "mini.dashboard/v1", exportedAt: "1970-01-01T00:00:00.000Z" });
    const r = parseImport(json);
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.widgets).toBe(d.items.length);
      expect(r.custom).toBe(1);
      expect(r.doc.items.map((i) => [i.ref, i.size])).toEqual(d.items.map((i) => [i.ref, i.size]));
      expect(r.doc.customs[c.id]).toEqual(c);
      expect(r.doc.edited).toBe(true);
    }
  });
  it("explains a bad import in plain words", () => {
    expect(parseImport("not json")).toMatchObject({ ok: false, error: expect.stringContaining("not valid JSON") });
    expect(parseImport("[1,2]")).toMatchObject({ ok: false });
    expect(parseImport('{"format":"mini.dashboard/v9","dashboard":{}}')).toMatchObject({ ok: false, error: expect.stringContaining("newer") });
    expect(parseImport('{"dashboard":{"nothing":1}}')).toMatchObject({ ok: false });
  });
  it("limits how many widgets come in", () => {
    const items = Array.from({ length: 200 }, (_, i) => ({ id: `i${i}`, ref: { t: "builtin", id: "clock" }, size: "s" }));
    expect(sanitizeDoc({ items })!.items).toHaveLength(60);
  });
});

describe("the agent's inbox", () => {
  const spec = { title: "Pinned notes", action: "notes.list.v1", input: { pinned: true }, template: "list", map: { items: "$.notes", item: { title: "$.title" } }, refreshSec: 120, size: "l" };
  it("queues a valid spec and refuses a bad one in plain words", () => {
    const r = queueSpec(null, spec);
    expect(r.error).toBeUndefined();
    expect(r.inbox).toHaveLength(1);
    expect(queueSpec(r.inbox, { title: "x" }).error).toContain("needs");
    expect(queueSpec(r.inbox, { ...spec, template: "pie" }).error).toBeTruthy();
    expect(queueSpec(r.inbox, "nope").error).toBeTruthy();
    let inbox: unknown = [];
    for (let i = 0; i < 40; i++) inbox = queueSpec(inbox, spec).inbox;
    expect((inbox as unknown[]).length).toBe(20);
  });
  it("turns the inbox into widgets once", () => {
    const inbox = queueSpec([], spec).inbox;
    const { doc, added } = applyInbox(defaultDoc([]), inbox);
    expect(added).toEqual(["Pinned notes"]);
    expect(doc.items.at(-1)).toMatchObject({ ref: { t: "custom" }, size: "l" });
    expect(Object.values(doc.customs)[0]).toMatchObject({ template: "list", source: { action: "notes.list.v1", input: { pinned: true } } });
    expect(doc.edited).toBe(true);
    const again = applyInbox(doc, inbox);
    expect(again.added).toEqual([]);
    expect(applyInbox(doc, []).doc).toBe(doc);
    expect(applyInbox(doc, [{ id: "../bad", custom: {} }, null, 5]).added).toEqual([]);
  });
});

describe("asking the agent to build a widget", () => {
  const actions: ActionDef[] = [
    { id: "notes.list.v1", appId: "dev.mini.notes", title: "List notes", description: "Lists notes, pinned first.", input: { properties: { limit: { type: "integer" } }, required: ["limit"] }, output: { properties: { notes: {} } }, sideEffect: "none" },
    { id: "notes.delete.v1", appId: "dev.mini.notes", title: "Delete a note", sideEffect: "destructive" },
  ];
  it("lists only read-only actions with their input and output", () => {
    const t = actionList(actions);
    expect(t).toContain("notes.list.v1: List notes (Lists notes, pinned first.) | input: limit* | output: notes");
    expect(t).not.toContain("delete");
  });
  it("carries the description and the spec format", () => {
    const r = buildWidgetRequest("my pinned notes", actions);
    expect(r.prompt).toContain("my pinned notes");
    expect(r.prompt).toContain("dashboard.widget.add.v1");
    expect(r.prompt).toContain('"template"');
    expect(r.actionsText).toContain("notes.list.v1");
  });
  it("keys", () => { expect(appKey({ appId: "a", id: "b" })).toBe("app:a:b"); });
});

describe("a widget added, taken back and added once more", () => {
  const add = () => queueTile([], { kind: "widget", app: "com.acme.follow", widget: "summary", size: "s" }).entry ?? {};
  const undo = (e: Record<string, unknown>) => queueTileRemoval({ ids: [e.id] }).entry ?? {};
  const shown = (doc: Doc) => doc.items.filter((i) => i.ref.t === "app" && i.ref.app === "com.acme.follow").map((i) => i.id);
  it("is there once, whether the Dashboard was open in between or not", () => {
    const one = add(), two = add();
    const closed = applyInbox(defaultDoc([]), [one, undo(one), two]);
    expect(shown(closed.doc)).toEqual([two.id]);
    expect(closed.consumed).toEqual([0, 1, 2]);
    const opened = applyInbox(defaultDoc([]), [one]);
    expect(shown(applyInbox(opened.doc, [undo(one), two]).doc)).toEqual([two.id]);
  });
  it("never shows when it was taken back last", () => {
    const one = add();
    expect(applyInbox(defaultDoc([]), [one, undo(one)])).toMatchObject({ added: [], consumed: [0, 1] });
  });
});
