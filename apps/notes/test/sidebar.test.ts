import { describe, expect, it } from "vitest";
import { Note, sidebarEntries } from "../src/core";

const n = (id: string, text: string, over: Partial<Note> = {}): Note => ({ id, text, pinned: false, createdAt: 1, updatedAt: 1, ...over });

describe("sidebar entries", () => {
  it("publishes pinned notes as items, newest first, with an Unpin action", () => {
    const e = sidebarEntries([n("a", "Groceries\noat milk", { pinned: true, updatedAt: 5 }), n("b", "Ideas"), n("c", "# Launch\n- portal", { pinned: true, updatedAt: 9 })]);
    expect(e.map((x) => [x.id, x.kind, x.title, x.subtitle])).toEqual([["c", "item", "Launch", "- portal"], ["a", "item", "Groceries", "oat milk"]]);
    expect(e[0]!.lastActiveAt).toBe(9);
    expect(e[0]!.actions).toEqual([{ id: "unpin", label: "Unpin" }]);
    expect(sidebarEntries([n("x", "only text", { pinned: true })])[0]).not.toHaveProperty("subtitle");
  });
});

import worker from "../src/worker";
import { fakeCtx } from "./fake-ctx";

describe("worker publishes pinned notes", () => {
  it("sets the sidebar when a pin changes, and never fails the action when it cannot", async () => {
    const f = fakeCtx();
    const published: any[] = [];
    const base = f.ctx.cap.bind(f.ctx);
    f.ctx.cap = (async (capability: string, op: string, args: any) => {
      if (capability === "shell.sidebar") { published.push({ op, args }); return { count: args.entries.length }; }
      return base(capability, op, args);
    }) as any;
    const w = worker as any;
    const { id } = await w["notes.create.v1"]({ text: "Plain" }, f.ctx);
    expect(published).toHaveLength(0);
    await w["notes.update.v1"]({ id, pinned: true }, f.ctx);
    expect(published.at(-1)).toEqual({ op: "set", args: { entries: [expect.objectContaining({ id, kind: "item", title: "Plain" })] } });
    await w["notes.delete.v1"]({ id }, f.ctx);
    expect(published.at(-1)!.args.entries).toEqual([]);
    // The fake without shell.sidebar throws: the action still succeeds.
    const g = fakeCtx();
    await expect(w["notes.create.v1"]({ text: "Pinned", pinned: true }, g.ctx)).resolves.toHaveProperty("id");
  });
});

describe("privacy of the pinned-note rows (CONTRACT § 3.4)", () => {
  it("declares that its sidebar rows hold private data, so Presenting and the lock screen show a placeholder", async () => {
    const { readFileSync } = await import("node:fs");
    const m = JSON.parse(readFileSync(new URL("../manifest.json", import.meta.url), "utf8")) as { capabilities: { id: string; privacy?: string }[] };
    expect(m.capabilities.find((c) => c.id === "shell.sidebar")?.privacy).toBe("private");
  });
});
