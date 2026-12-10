import { describe, expect, it } from "vitest";
import { Note, sidebarEntries } from "../src/core";

const n = (id: string, text: string, over: Partial<Note> = {}): Note => ({ id, text, pinned: false, createdAt: 1, updatedAt: 1, ...over });

describe("sidebar entries", () => {
  it("publishes pinned notes as items, newest first, with Unpin and Remember this spot", () => {
    const e = sidebarEntries([n("a", "Groceries\noat milk", { pinned: true, updatedAt: 5 }), n("b", "Ideas"), n("c", "# Launch\n- portal", { pinned: true, updatedAt: 9 })]);
    expect(e.map((x) => [x.id, x.kind, x.title, x.subtitle])).toEqual([["c", "item", "Launch", "- portal"], ["a", "item", "Groceries", "oat milk"]]);
    expect(e[0]!.lastActiveAt).toBe(9);
    expect(e[0]!.actions).toEqual([{ id: "unpin", label: "Unpin" }, { id: "spot", label: "Remember this spot" }]);
    expect(sidebarEntries([n("x", "only text", { pinned: true })])[0]).not.toHaveProperty("subtitle");
  });
});

import worker from "../src/worker";
import type { WorkerCtx } from "@mini/sdk/worker";
import type { SidebarEntry } from "@mini/types";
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

describe("Kin: a pinned note cites the notes it links to (CONTRACT § 3.4 `from`, `cites`)", () => {
  it("links each [[Title]] that resolves to another published note, by id, in the order written, at most three", async () => {
    const { checkEntryKin } = await import("@mini/types");
    const e = sidebarEntries([
      n("plan", "Plan\nSee [[Durable queues]] and [[ring buffers|the ring]], then [[Missing]] and [[Plan]] and [[durable QUEUES]].", { pinned: true, updatedAt: 9 }),
      n("dq", "Durable queues\nbody", { pinned: true, updatedAt: 5 }),
      n("rb", "Ring buffers\n`[[Plan]]` in code is not a link", { pinned: true, updatedAt: 4 }),
      n("loose", "Missing\nnot pinned, so not in the sidebar"),
    ]);
    const plan = e.find((x) => x.id === "plan")!;
    expect(plan.from).toEqual([{ rel: "cites", id: "dq" }, { rel: "cites", id: "rb" }]);
    // The host keeps exactly what was published.
    expect(checkEntryKin(plan)).toEqual({ ok: true, from: plan.from });
    expect(e.find((x) => x.id === "rb")).not.toHaveProperty("from");
    expect(e.find((x) => x.id === "dq")).not.toHaveProperty("from");
  });

  it("cuts to three and never cites a note in Trash", async () => {
    const { citesOf } = await import("../src/core");
    const among = ["A", "B", "C", "D"].map((t, i) => n(t.toLowerCase(), t, { pinned: true, updatedAt: i + 1 }));
    expect(citesOf(n("x", "X [[A]] [[B]] [[C]] [[D]]"), among).map((l) => l.id)).toEqual(["a", "b", "c"]);
    const e = sidebarEntries([n("x", "X [[Gone]]", { pinned: true }), n("g", "Gone", { pinned: true, trashedAt: 3 })]);
    expect(e.map((x) => x.id)).toEqual(["x"]);
    expect(e[0]).not.toHaveProperty("from");
  });
});

describe("the worker publishes cites", () => {
  it("republishes a pinned note's cites when its text links another pinned note", async () => {
    const f = fakeCtx();
    const published: any[] = [];
    const base = f.ctx.cap.bind(f.ctx);
    f.ctx.cap = (async (capability: string, op: string, args: any) => {
      if (capability === "shell.sidebar") { published.push(args.entries); return { count: args.entries.length }; }
      return base(capability, op, args);
    }) as any;
    const w = worker as any;
    const { id: dq } = await w["notes.create.v1"]({ text: "Durable queues", pinned: true }, f.ctx);
    const { id: plan } = await w["notes.create.v1"]({ text: "Plan", pinned: true }, f.ctx);
    expect(published.at(-1).find((x: any) => x.id === plan)).not.toHaveProperty("from");
    await w["notes.update.v1"]({ id: plan, text: "Plan\nRead [[Durable queues]] first" }, f.ctx);
    expect(published.at(-1).find((x: any) => x.id === plan).from).toEqual([{ rel: "cites", id: dq }]);
  });
});

describe("Kin: a note saved from a Browser tab cites that tab (CONTRACT § 3.4 `cites`, `create.note` `kinFrom`)", () => {
  it("keeps the source only when the host delivered it from another app, ids only", async () => {
    const { captureSource } = await import("../src/worker");
    const browser = { kind: "app", appId: "dev.mini.browser" };
    expect(captureSource(" t7 ", browser)).toEqual({ appId: "dev.mini.browser", id: "t7" });
    expect(captureSource("t7", { kind: "user" })).toBeUndefined();
    expect(captureSource("t7", { kind: "agent", runId: "r", appId: "dev.mini.agent" })).toBeUndefined();
    expect(captureSource("t7", { kind: "app", appId: "dev.mini.notes" })).toBeUndefined();
    expect(captureSource("", browser)).toBeUndefined();
    expect(captureSource(7, browser)).toBeUndefined();
    expect(captureSource("x".repeat(257), browser)).toBeUndefined();
    expect(captureSource(undefined, browser)).toBeUndefined();
  });

  it("publishes the tab first, before the notes it links, at most three, and the host keeps it unchanged", async () => {
    const { checkEntryKin } = await import("@mini/types");
    const tab = { appId: "dev.mini.browser", id: "t7" };
    const e = sidebarEntries([
      n("cap", "Ring buffers\n[[A]] [[B]] [[C]]", { pinned: true, updatedAt: 9, source: tab }),
      ...["A", "B", "C"].map((t, i) => n(t.toLowerCase(), t, { pinned: true, updatedAt: i + 1 })),
    ]);
    const cap = e.find((x) => x.id === "cap");
    if (!cap) throw new Error("the capture has no row");
    expect(cap.from).toEqual([{ rel: "cites", id: "t7", appId: "dev.mini.browser" }, { rel: "cites", id: "a" }, { rel: "cites", id: "b" }]);
    expect(checkEntryKin(cap)).toEqual({ ok: true, from: cap.from });
    // An unpinned capture has no row, so it cites nothing in the sidebar.
    expect(sidebarEntries([n("loose", "Ring buffers", { source: tab })])).toEqual([]);
  });

  it("stores the source on a capture from the Browser and publishes it once the note is pinned; a person's note keeps none", async () => {
    const f = fakeCtx();
    const published: SidebarEntry[][] = [];
    const base = f.ctx.cap.bind(f.ctx);
    f.ctx.cap = (async (capability: string, op: string, args?: unknown) => {
      if (capability === "shell.sidebar") { const { entries } = args as { entries: SidebarEntry[] }; published.push(entries); return { count: entries.length }; }
      return base(capability, op, args);
    }) as WorkerCtx["cap"];
    const w = worker;
    f.ctx.actor = { kind: "app", appId: "dev.mini.browser" };
    const { id, note } = await w["notes.create.v1"]({ text: "Ring buffers\nhttps://example.test/rb\n\nquote", kinFrom: "t7" }, f.ctx);
    expect(note.source).toEqual({ appId: "dev.mini.browser", id: "t7" });
    expect(published).toEqual([]);
    f.ctx.actor = { kind: "user" };
    await w["notes.update.v1"]({ id, pinned: true }, f.ctx);
    expect(published.at(-1)?.find((x) => x.id === id)?.from).toEqual([{ rel: "cites", id: "t7", appId: "dev.mini.browser" }]);
    // Editing the text keeps where it was saved from.
    await w["notes.update.v1"]({ id, text: "Ring buffers, rewritten" }, f.ctx);
    expect(published.at(-1)?.find((x) => x.id === id)?.from).toEqual([{ rel: "cites", id: "t7", appId: "dev.mini.browser" }]);
    const own = await w["notes.create.v1"]({ text: "Mine", kinFrom: "t7", pinned: true }, f.ctx);
    expect(own.note).not.toHaveProperty("source");
  });
});

describe("Kin: a note an Agent run created is made by its chat (CONTRACT § 3.4 `made`, `notes.create.v1` `kinFrom`)", () => {
  const agent = { kind: "agent", runId: "r1", appId: "dev.mini.agent" };

  it("keeps the maker only from an agent run's call, with the app the host stamped, ids only", async () => {
    const { makerOf, captureSource } = await import("../src/worker");
    expect(makerOf(" c1 ", agent)).toEqual({ appId: "dev.mini.agent", id: "c1" });
    expect(makerOf("c1", { kind: "user" })).toBeUndefined();
    expect(makerOf("c1", { kind: "app", appId: "dev.mini.browser" })).toBeUndefined();
    expect(makerOf("c1", { kind: "external", agentId: "x", name: "X" })).toBeUndefined();
    expect(makerOf("c1", { kind: "agent", runId: "r1" })).toBeUndefined();
    expect(makerOf("c1", { kind: "agent", runId: "r1", appId: "dev.mini.notes" })).toBeUndefined();
    expect(makerOf("", agent)).toBeUndefined();
    expect(makerOf(7, agent)).toBeUndefined();
    expect(makerOf({ id: "c1", appId: "dev.mini.browser" }, agent)).toBeUndefined();
    expect(makerOf("x".repeat(257), agent)).toBeUndefined();
    expect(makerOf(undefined, agent)).toBeUndefined();
    // An agent's call is never a capture, and an app's capture is never made by it.
    expect(captureSource("c1", agent)).toBeUndefined();
  });

  it("publishes the maker first, then the notes it links, at most three, and the host keeps it unchanged", async () => {
    const { checkEntryKin } = await import("@mini/types");
    const e = sidebarEntries([
      n("plan", "Queue plan\n[[A]] [[B]] [[C]]", { pinned: true, updatedAt: 9, madeBy: { appId: "dev.mini.agent", id: "c1" } }),
      ...["A", "B", "C"].map((t, i) => n(t.toLowerCase(), t, { pinned: true, updatedAt: i + 1 })),
    ]);
    const plan = e.find((x) => x.id === "plan");
    if (!plan) throw new Error("the note has no row");
    expect(plan.from).toEqual([{ rel: "made", id: "c1", appId: "dev.mini.agent" }, { rel: "cites", id: "a" }, { rel: "cites", id: "b" }]);
    expect(checkEntryKin(plan)).toEqual({ ok: true, from: plan.from });
    expect(sidebarEntries([n("loose", "Queue plan", { madeBy: { appId: "dev.mini.agent", id: "c1" } })])).toEqual([]);
  });

  it("stores the chat on a note an agent run creates, publishes it once pinned, and keeps it through edits; a person's note keeps none", async () => {
    const f = fakeCtx();
    const published: SidebarEntry[][] = [];
    const base = f.ctx.cap.bind(f.ctx);
    f.ctx.cap = (async (capability: string, op: string, args?: unknown) => {
      if (capability === "shell.sidebar") { const { entries } = args as { entries: SidebarEntry[] }; published.push(entries); return { count: entries.length }; }
      return base(capability, op, args);
    }) as WorkerCtx["cap"];
    const w = worker;
    f.ctx.actor = agent as never;
    const { id, note } = await w["notes.create.v1"]({ text: "Queue plan\n\n- ring buffer", kinFrom: "c1", pinned: true }, f.ctx);
    expect(note.madeBy).toEqual({ appId: "dev.mini.agent", id: "c1" });
    expect(note).not.toHaveProperty("source");
    expect(published.at(-1)?.find((x) => x.id === id)?.from).toEqual([{ rel: "made", id: "c1", appId: "dev.mini.agent" }]);
    f.ctx.actor = { kind: "user" };
    await w["notes.update.v1"]({ id, text: "Queue plan, rewritten" }, f.ctx);
    expect(published.at(-1)?.find((x) => x.id === id)?.from).toEqual([{ rel: "made", id: "c1", appId: "dev.mini.agent" }]);
    // A note an agent run creates without a chat named (a run walled in a Room) keeps none.
    f.ctx.actor = agent as never;
    const quiet = await w["notes.create.v1"]({ text: "Quiet", pinned: true }, f.ctx);
    expect(quiet.note).not.toHaveProperty("madeBy");
    f.ctx.actor = { kind: "user" };
    const own = await w["notes.create.v1"]({ text: "Mine", kinFrom: "c1", pinned: true }, f.ctx);
    expect(own.note).not.toHaveProperty("madeBy");
    expect(published.at(-1)?.find((x) => x.id === own.id)).not.toHaveProperty("from");
  });
});

describe("Kin: a copy Passing paper made is forked from its note (CONTRACT § 3.4 `forked`, § 5 duplicate)", () => {
  const self = { kind: "app", appId: "dev.mini.notes" };

  it("publishes the note it was copied from first, only while that note is a pinned row, and the host keeps it unchanged", async () => {
    const { checkEntryKin } = await import("@mini/types");
    const original = n("n_1", "Queue notes", { pinned: true, updatedAt: 5 });
    const copy = n("n_2", "Copy of Queue notes\n[[Queue notes]]", { pinned: true, updatedAt: 9, forkedFrom: "n_1" });
    const row = sidebarEntries([copy, original]).find((x) => x.id === "n_2");
    if (!row) throw new Error("the copy has no row");
    expect(row.from).toEqual([{ rel: "forked", id: "n_1" }, { rel: "cites", id: "n_1" }]);
    expect(checkEntryKin(row)).toEqual({ ok: true, from: row.from });
    // The original unpinned, in Trash or gone: no row to name, so no link.
    expect(sidebarEntries([copy, { ...original, pinned: false }]).find((x) => x.id === "n_2")).not.toHaveProperty("from");
    expect(sidebarEntries([copy, { ...original, trashedAt: 7 }]).find((x) => x.id === "n_2")).not.toHaveProperty("from");
    expect(sidebarEntries([{ ...copy, text: "Copy of Queue notes" }]).find((x) => x.id === "n_2")).not.toHaveProperty("from");
    // A copy that is not pinned has no row at all; a link to itself is never made.
    expect(sidebarEntries([{ ...copy, pinned: false }, original]).map((x) => x.id)).toEqual(["n_1"]);
    expect(sidebarEntries([{ ...original, forkedFrom: "n_1" }])[0]).not.toHaveProperty("from");
  });

  it("keeps forkOf only from Notes itself and only for a note here that is not in Trash", async () => {
    const f = fakeCtx();
    const w = worker;
    const { id: orig } = await w["notes.create.v1"]({ text: "Queue notes", pinned: true }, f.ctx);
    f.ctx.actor = self as never;
    expect((await w["notes.create.v1"]({ text: "Copy of Queue notes", forkOf: orig }, f.ctx)).note.forkedFrom).toBe(orig);
    // Not a note here, not a note id, or a note in Trash: the copy is still made, with no link.
    expect((await w["notes.create.v1"]({ text: "Copy", forkOf: "n_nothere" }, f.ctx)).note).not.toHaveProperty("forkedFrom");
    expect((await w["notes.create.v1"]({ text: "Copy", forkOf: "note:x" }, f.ctx)).note).not.toHaveProperty("forkedFrom");
    const { id: gone } = await w["notes.create.v1"]({ text: "Gone" }, f.ctx);
    await w["notes.delete.v1"]({ id: gone }, f.ctx);
    expect((await w["notes.create.v1"]({ text: "Copy of Gone", forkOf: gone }, f.ctx)).note).not.toHaveProperty("forkedFrom");
    // The person, another app or an agent run names none.
    for (const actor of [{ kind: "user" }, { kind: "app", appId: "dev.mini.browser" }, { kind: "agent", runId: "r1", appId: "dev.mini.agent" }, { kind: "agent", runId: "r1", appId: "dev.mini.notes" }]) {
      f.ctx.actor = actor as never;
      expect((await w["notes.create.v1"]({ text: "Copy", forkOf: orig }, f.ctx)).note, JSON.stringify(actor)).not.toHaveProperty("forkedFrom");
    }
  });

  it("publishes the link once the copy is pinned, keeps it through edits, drops it when the original goes to Trash and brings it back on restore", async () => {
    const f = fakeCtx();
    const published: SidebarEntry[][] = [];
    const base = f.ctx.cap.bind(f.ctx);
    f.ctx.cap = (async (capability: string, op: string, args?: unknown) => {
      if (capability === "shell.sidebar") { const { entries } = args as { entries: SidebarEntry[] }; published.push(entries); return { count: entries.length }; }
      return base(capability, op, args);
    }) as WorkerCtx["cap"];
    const w = worker;
    const { id: orig } = await w["notes.create.v1"]({ text: "Queue notes", pinned: true }, f.ctx);
    f.ctx.actor = self as never;
    const { id: copy } = await w["notes.create.v1"]({ text: "Copy of Queue notes", forkOf: orig }, f.ctx);
    f.ctx.actor = { kind: "user" };
    const rowOf = () => published.at(-1)?.find((x) => x.id === copy);
    expect(rowOf()).toBeUndefined();
    await w["notes.update.v1"]({ id: copy, pinned: true }, f.ctx);
    expect(rowOf()?.from).toEqual([{ rel: "forked", id: orig }]);
    await w["notes.update.v1"]({ id: copy, text: "Copy of Queue notes, rewritten" }, f.ctx);
    expect(rowOf()?.from).toEqual([{ rel: "forked", id: orig }]);
    await w["notes.delete.v1"]({ id: orig }, f.ctx);
    expect(rowOf()).not.toHaveProperty("from");
    await w["notes.restore.v1"]({ id: orig }, f.ctx);
    expect(rowOf()?.from).toEqual([{ rel: "forked", id: orig }]);
  });
});
