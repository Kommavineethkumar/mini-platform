import { describe, expect, it } from "vitest";
import { checkWidgetData } from "@mini/sdk";
import { checkManifest } from "@mini/sdk/vite";
import manifest from "../manifest.json";
import worker from "../src/worker";
import { fakeCtx } from "./fake-ctx";

describe("Notes widgets and intents", () => {
  it("the manifest's widgets and intents are valid", () => {
    expect(checkManifest(manifest)).toEqual([]);
    expect(manifest.widgets.map((w) => [w.id, w.action])).toEqual([["pinned", "notes.widget.pinned.v1"], ["recent", "notes.widget.recent.v1"], ["todos", "notes.widget.todos.v1"], ["one", "notes.widget.one.v1"], ["journal", "notes.widget.journal.v1"]]);
    // AK8: they can go in the sidebar and on the Dashboard, and each ships a preview for the Widget Gallery. One note is for the
    // top bar as well; which note is chosen where it is placed, on a Dashboard tile too.
    for (const w of manifest.widgets) { expect(w.placements).toEqual(w.id === "one" ? ["sidebar", "topbar", "dashboard"] : ["sidebar", "dashboard"]); expect(checkWidgetData(w.preview)).toBeNull(); }
    expect(manifest.intents.map((i) => i.intent).sort()).toEqual(["create.note", "share.text", "share.url", "show.note"]);
    // "Save to Notes": a shared page or text opens the capture sheet, where the person chooses what is kept; `create.note`
    // stays the action, so "make a note of this" from another app saves at once.
    expect(manifest.intents.map((i) => [i.intent, i.action ?? `view:${i.view}`])).toEqual([["show.note", "view:main"], ["share.url", "view:capture"], ["share.text", "view:capture"], ["create.note", "notes.create.v1"]]);
    expect(manifest.views.find((v) => v.id === "capture")?.slots).toEqual(["pane", "sidebar-panel", "dock"]);
  });

  it("Pinned notes: empty, then a list of pinned notes with open targets", async () => {
    const { ctx } = fakeCtx();
    const empty = await worker["notes.widget.pinned.v1"](undefined, ctx);
    expect(checkWidgetData(empty)).toBeNull();
    expect(empty.kind).toBe("empty");
    await worker["notes.create.v1"]({ text: "Loose note" }, ctx);
    const a = await worker["notes.create.v1"]({ text: "Trip plan\nflights and hotels", pinned: true }, ctx);
    await new Promise((r) => setTimeout(r, 2));
    const b = await worker["notes.create.v1"]({ text: "Groceries", pinned: true }, ctx);
    const w = await worker["notes.widget.pinned.v1"]({ limit: 1 }, ctx);
    expect(checkWidgetData(w)).toBeNull();
    expect(w.kind).toBe("list");
    expect(w.items!.map((i) => i.id)).toEqual([b.id]);
    expect(w.items![0].open).toEqual({ app: "dev.mini.notes", view: "main", params: { noteId: b.id } });
    expect(w.footer!.text).toBe("1 more pinned");
    const all = await worker["notes.widget.pinned.v1"](undefined, ctx);
    expect(all.items!.map((i) => i.id)).toEqual([b.id, a.id]);
    expect(all.items![1].subtitle).toBe("flights and hotels");
    await expect(worker["notes.widget.pinned.v1"]({ limit: 0 }, ctx)).rejects.toThrow(/limit/);
  });

  it("Recent notes: the notes edited last, pinned or not, and a plain empty state", async () => {
    const { ctx } = fakeCtx();
    const empty = await worker["notes.widget.recent.v1"](undefined, ctx);
    expect(checkWidgetData(empty)).toBeNull();
    expect(empty.kind).toBe("empty");
    const a = await worker["notes.create.v1"]({ text: "Older\nbody" }, ctx);
    await new Promise((r) => setTimeout(r, 2));
    const b = await worker["notes.create.v1"]({ text: "Newest", pinned: true }, ctx);
    const w = await worker["notes.widget.recent.v1"]({ limit: 1 }, ctx);
    expect(checkWidgetData(w)).toBeNull();
    expect(w.items!.map((i) => [i.id, i.icon])).toEqual([[b.id, "pin"]]);
    expect([w.value, w.subtitle]).toEqual([2, "notes"]);
    // Writing one down does not need the app: the box makes a note.
    expect(w.add).toMatchObject({ id: "notes.create.v1", field: "text" });
    expect(empty.add).toEqual(w.add);
    const all = await worker["notes.widget.recent.v1"](undefined, ctx);
    expect(all.items!.map((i) => i.id)).toEqual([b.id, a.id]);
    expect(all.items![1].icon).toBe("note");
  });

  it("a shared link arrives as the mapped note text (share.url map)", async () => {
    const { ctx } = fakeCtx();
    // What the host's map `{$.title}\n{$.url}\n\n{$.excerpt}` produces for {url, title}.
    const r = await worker["notes.create.v1"]({ text: "A page\nhttps://example.com/a" }, ctx);
    expect(r.note.title).toBe("A page");
  });
});
