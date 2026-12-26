// Shareable layouts: the Dashboard's part (widgets and sizes), shared from one person and applied by another through the inbox.
import { describe, expect, it } from "vitest";
import worker from "../src/worker";
import { DOC_KEY } from "../src/core/doc";
import { INBOX_PREFIX, applyInbox, queueLayout } from "../src/core/inbox";
import { dashboardPartOf, docFromPart } from "../src/core/layoutPart";
import type { Doc, WidgetDecl } from "../src/core/types";

const decl = (appId: string, id: string): WidgetDecl => ({ appId, appName: appId, id, title: id, action: `${appId}.${id}.v1`, sizes: ["s", "m", "l"], defaultSize: "m", refreshSec: 60 });
const pinned = decl("dev.mini.notes", "pinned");
const doc = (items: Doc["items"]): Doc => ({ v: 1, items, customs: {}, edited: true, seeded: [] });

const CUSTOM = {
  id: "c1",
  title: "Open PRs",
  description: "Count of open PRs",
  source: { action: "github.prs.list.v1", input: { repo: "mini", apiToken: "tok_secret_99" } },
  template: "metric" as const,
  map: { value: "$.count" },
  refreshSec: 120,
  appId: "dev.mini.github",
};

describe("the Dashboard part", () => {
  it("carries widgets, sizes, and sanitized custom widgets, never tile styles, tile inputs, or secret keys", () => {
    const d: Doc = {
      ...doc([
        { id: "a", ref: { t: "builtin", id: "needs-you" }, size: "l", style: { mode: "solid" } as never },
        { id: "b", ref: { t: "app", app: "dev.mini.notes", widget: "pinned" }, size: "m", input: { secret: 1 } },
        { id: "c", ref: { t: "custom", id: "c1" }, size: "m" },
        { id: "d", ref: { t: "action", app: "dev.mini.notes", action: "sync", label: "Sync" }, size: "s" },
        { id: "e", ref: { t: "custom", id: "missing" }, size: "s" },
      ]),
      customs: { c1: CUSTOM },
    };
    const { part, left } = dashboardPartOf(d);
    expect(part).toEqual({
      items: [
        { widget: "builtin:needs-you", size: "l" },
        { widget: "app:dev.mini.notes:pinned", size: "m" },
        { widget: "custom:c1", size: "m" },
        { widget: "action:dev.mini.notes:sync", size: "s" },
      ],
      customs: {
        c1: {
          id: "c1",
          title: "Open PRs",
          description: "Count of open PRs",
          source: { action: "github.prs.list.v1", input: { repo: "mini" } },
          template: "metric",
          map: { value: "$.count" },
          refreshSec: 120,
          appId: "dev.mini.github",
        },
      },
    });
    expect(left).toBe(1);
    expect(JSON.stringify(part)).not.toMatch(/secret|solid|tok_secret_99/);
  });

  it("applies shared custom widgets alongside built-ins, remaps colliding IDs to protect recipient customs, and names skipped apps", () => {
    const myCustom = { ...CUSTOM, id: "c1", title: "My personal widget" };
    const keep: Doc = { ...doc([{ id: "x", ref: { t: "custom", id: "c1" }, size: "m" }, { id: "y", ref: { t: "builtin", id: "links" }, size: "m" }]), customs: { c1: myCustom } };
    const r = docFromPart(
      {
        items: [{ widget: "builtin:clock", size: "s" }, { widget: "custom:c1", size: "l" }, "app:dev.mini.notes:pinned", "app:dev.mini.canvas:board"],
        customs: { c1: { ...CUSTOM, title: "Shared PRs" } },
      },
      [pinned],
      keep,
    )!;
    // Shared widgets (with shared custom c1 remapped so recipient's own c1 stays intact), then recipient's own custom widget.
    expect(r.doc.items.map((i) => i.ref.t)).toEqual(["builtin", "custom", "app", "custom"]);
    const sharedCustomRef = r.doc.items[1]!.ref as { t: "custom"; id: string };
    const ownCustomRef = r.doc.items[3]!.ref as { t: "custom"; id: string };
    expect(sharedCustomRef.id).not.toBe("c1");
    expect(ownCustomRef.id).toBe("c1");
    expect(r.doc.customs[sharedCustomRef.id]?.title).toBe("Shared PRs");
    expect(r.doc.customs.c1?.title).toBe("My personal widget");
    expect(r.doc.edited).toBe(true);
    expect(r.skipped).toEqual(["dev.mini.canvas"]);
    expect(docFromPart({ items: [] }, [pinned], null)).toBeNull();
  });

  it("a tile that was sent here goes by its title, never by the widget's id", () => {
    const tile = { id: "t_1", tile: { kind: "widget", app: "dev.mini.teamboard", widget: "today" } };
    expect(applyInbox(doc([]), [tile], [{ ...decl("dev.mini.teamboard", "today"), title: "Today's tasks" }]).added).toEqual(["Today's tasks"]);
    // Not said yet by any app here: no name at all.
    expect(applyInbox(doc([]), [tile], [pinned]).added).toEqual([""]);
  });

  it("a queued layout replaces the widgets when the Dashboard opens (including custom widgets); tiles queued with it are added on top", () => {
    const q = queueLayout({ name: "Release week", items: ["builtin:clock", { widget: "custom:c1", size: "l" }], customs: { c1: CUSTOM } });
    expect(q.error).toBeUndefined();
    const tile = { id: "t1", tile: { kind: "widget", app: "dev.mini.notes", widget: "pinned" } };
    const before = doc([{ id: "old", ref: { t: "builtin", id: "links" }, size: "m" }]);
    const r = applyInbox(before, [q.entry, tile], [pinned]);
    expect(r.doc.items.map((i) => (i.ref.t === "builtin" ? i.ref.id : i.ref.t))).toEqual(["clock", "custom", "app"]);
    expect(r.doc.customs.c1?.title).toBe("Open PRs");
    expect(r.consumed).toEqual([0, 1]);
    expect(r.added).toEqual(["Release week", "pinned"]);
    expect(queueLayout({ items: [] }).error).toMatch(/items/);
  });

  it("the worker lists the part and queues one to apply", async () => {
    const data = new Map<string, unknown>([[DOC_KEY, { ...doc([{ id: "a", ref: { t: "builtin", id: "clock" }, size: "s" }, { id: "c", ref: { t: "custom", id: "c1" }, size: "m" }]), customs: { c1: CUSTOM } }]]);
    const ctx = { cap: async (_c: string, op: string, a: { key: string; value?: unknown }) => (op === "get" ? { value: data.get(a.key) } : void data.set(a.key, a.value)), log: () => {} } as never;
    const listed = await worker["dashboard.widgets.list.v1"]({}, ctx);
    expect(listed.layout?.items).toEqual([{ widget: "builtin:clock", size: "s" }, { widget: "custom:c1", size: "m" }]);
    expect(listed.layout?.customs?.c1?.title).toBe("Open PRs");
    const r = await worker["dashboard.layout.apply.v1"]({ name: "x", items: ["builtin:clock", { widget: "custom:c1", size: "m" }], customs: { c1: CUSTOM } }, ctx);
    expect(r.queued).toBe(true);
    expect([...data.keys()].some((k) => k.startsWith(INBOX_PREFIX))).toBe(true);
    await expect(worker["dashboard.layout.apply.v1"]({ items: ["nope"] }, ctx)).rejects.toThrow();
  });
});
