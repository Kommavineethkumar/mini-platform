import { describe, expect, it } from "vitest";
import { checkWidgetData } from "@mini/sdk";
import { checkManifest } from "@mini/sdk/vite";
import manifest from "../manifest.json";
import worker from "../src/worker";
import { fakeCtx } from "./fake-ctx";

describe("Notes widgets and intents", () => {
  it("the manifest's widgets and intents are valid", () => {
    expect(checkManifest(manifest)).toEqual([]);
    expect(manifest.widgets.map((w) => [w.id, w.action])).toEqual([["pinned", "notes.widget.pinned.v1"]]);
    expect(manifest.intents.map((i) => i.intent).sort()).toEqual(["create.note", "share.text", "share.url"]);
    for (const i of manifest.intents) expect(i.action).toBe("notes.create.v1");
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
    expect(w.items![0]!.open).toEqual({ app: "dev.mini.notes", view: "main", params: { noteId: b.id } });
    expect(w.footer!.text).toBe("1 more pinned");
    const all = await worker["notes.widget.pinned.v1"](undefined, ctx);
    expect(all.items!.map((i) => i.id)).toEqual([b.id, a.id]);
    expect(all.items![1]!.subtitle).toBe("flights and hotels");
    await expect(worker["notes.widget.pinned.v1"]({ limit: 0 }, ctx)).rejects.toThrow(/limit/);
  });

  it("a shared link arrives as the mapped note text (share.url map)", async () => {
    const { ctx } = fakeCtx();
    // What the host's map `{$.title}\n{$.url}\n\n{$.excerpt}` produces for {url, title}.
    const r = await worker["notes.create.v1"]({ text: "A page\nhttps://example.com/a" }, ctx);
    expect(r.note.title).toBe("A page");
  });
});
