import { describe, expect, it } from "vitest";
import { type Note, noteActions, sidebarEntries } from "../src/core";

const n = (id: string, text: string, over: Partial<Note> = {}): Note => ({ id, text, pinned: false, createdAt: 1, updatedAt: 1, ...over });

describe("sidebar entries", () => {
  it("publishes pinned notes as items, newest first, with Unpin and Remember this spot", () => {
    const e = sidebarEntries([n("a", "Groceries\noat milk", { pinned: true, updatedAt: 5 }), n("b", "Ideas"), n("c", "# Launch\n- portal", { pinned: true, updatedAt: 9 })]);
    expect(e.map((x) => [x.id, x.kind, x.title, x.subtitle])).toEqual([["c", "item", "Launch", "portal"], ["a", "item", "Groceries", "oat milk"]]);
    expect(e[0].lastActiveAt).toBe(9);
    expect(e[0].actions).toEqual([{ id: "unpin", label: "Unpin" }, { id: "rename", label: "Rename…" }, { id: "spot", label: "Remember this spot" }]);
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
      if (capability === "shell.sidebar" && op === "list") return { entries: [] };
      if (capability === "shell.sidebar") { published.push({ op, args }); return { count: args.entries.length }; }
      return base(capability, op, args);
    }) as never;
    const w = worker as any;
    const { id } = await w["notes.create.v1"]({ text: "Plain" }, f.ctx);
    // Unpinned, it is a recent row (flow TAB-30): its title only, no preview.
    expect(published).toEqual([{ op: "set", args: { entries: [{ id, kind: "item", title: "Plain", lastActiveAt: expect.any(Number), actions: noteActions(false) }] } }]);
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
      if (capability === "shell.sidebar" && op === "list") return { entries: [] };
      if (capability === "shell.sidebar") { published.push(args.entries); return { count: args.entries.length }; }
      return base(capability, op, args);
    }) as never;
    const w = worker as any;
    const { id: dq } = await w["notes.create.v1"]({ text: "Durable queues", pinned: true }, f.ctx);
    const { id: plan } = await w["notes.create.v1"]({ text: "Plan", pinned: true }, f.ctx);
    expect(published.at(-1).find((x: any) => x.id === plan)).not.toHaveProperty("from");
    await w["notes.update.v1"]({ id: plan, text: "Plan\nRead [[Durable queues]] first" }, f.ctx);
    expect(published.at(-1).find((x: any) => x.id === plan).from).toEqual([{ rel: "cites", id: dq }]);
  });
});

describe("Kin: a note saved from a Browser tab cites that tab (CONTRACT § 3.4 `cites`, `create.note` `kinFrom`)", () => {
  it("keeps the source only when the host delivered it from the Browser, ids only", async () => {
    const { captureSource, CAPTURE_SOURCE_APP } = await import("../src/worker");
    const browser = { kind: "app", appId: "dev.mini.browser" };
    expect(CAPTURE_SOURCE_APP).toBe("dev.mini.browser");
    expect(captureSource(" t7 ", browser)).toEqual({ appId: "dev.mini.browser", id: "t7" });
    // Another app's capture (the Reader's "Save to Notes", a Terminal) names no row Notes can cite: saved with no link.
    expect(captureSource("t7", { kind: "app", appId: "dev.mini.reader" })).toBeUndefined();
    expect(captureSource("s1", { kind: "app", appId: "dev.mini.terminal" })).toBeUndefined();
    expect(captureSource("t7", { kind: "app" })).toBeUndefined();
    // An agent run that names the Browser as its app is still an agent run, never a capture.
    expect(captureSource("t7", { kind: "agent", runId: "r", appId: "dev.mini.browser" })).toBeUndefined();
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
      if (capability === "shell.sidebar" && op === "list") return { entries: [] };
      if (capability === "shell.sidebar") { const { entries } = args as { entries: SidebarEntry[] }; published.push(entries); return { count: entries.length }; }
      return base(capability, op, args);
    }) as WorkerCtx["cap"];
    const w = worker;
    f.ctx.actor = { kind: "app", appId: "dev.mini.browser" };
    const { id, note } = await w["notes.create.v1"]({ text: "Ring buffers\nhttps://example.test/rb\n\nquote", kinFrom: "t7" }, f.ctx);
    expect(note.source).toEqual({ appId: "dev.mini.browser", id: "t7" });
    // Unpinned, it is only a recent row, which cites nothing.
    expect(published).toEqual([[{ id, kind: "item", title: "Ring buffers", lastActiveAt: expect.any(Number), actions: noteActions(false) }]]);
    f.ctx.actor = { kind: "user" };
    await w["notes.update.v1"]({ id, pinned: true }, f.ctx);
    expect(published.at(-1)?.find((x) => x.id === id)?.from).toEqual([{ rel: "cites", id: "t7", appId: "dev.mini.browser" }]);
    // Editing the text keeps where it was saved from.
    await w["notes.update.v1"]({ id, text: "Ring buffers, rewritten" }, f.ctx);
    expect(published.at(-1)?.find((x) => x.id === id)?.from).toEqual([{ rel: "cites", id: "t7", appId: "dev.mini.browser" }]);
    const own = await w["notes.create.v1"]({ text: "Mine", kinFrom: "t7", pinned: true }, f.ctx);
    expect(own.note).not.toHaveProperty("source");
    // Another app's capture is saved, with no link.
    f.ctx.actor = { kind: "app", appId: "dev.mini.reader" };
    const read = await w["notes.create.v1"]({ text: "Reader: Queues", kinFrom: "pdf1", pinned: true }, f.ctx);
    expect(read.note).not.toHaveProperty("source");
    expect(published.at(-1)?.find((x) => x.id === read.id)).not.toHaveProperty("from");
  });

  it("keeps the tab through unpin and pin, Trash and restore, and a version put back; a Copy of the note does not inherit it", async () => {
    const f = fakeCtx();
    const published: SidebarEntry[][] = [];
    const base = f.ctx.cap.bind(f.ctx);
    f.ctx.cap = (async (capability: string, op: string, args?: unknown) => {
      if (capability === "shell.sidebar" && op === "list") return { entries: [] };
      if (capability === "shell.sidebar") { const { entries } = args as { entries: SidebarEntry[] }; published.push(entries); return { count: entries.length }; }
      return base(capability, op, args);
    }) as WorkerCtx["cap"];
    const w = worker;
    const link = [{ rel: "cites", id: "t7", appId: "dev.mini.browser" }];
    f.ctx.actor = { kind: "app", appId: "dev.mini.browser" };
    const { id } = await w["notes.create.v1"]({ text: "Ring buffers\n\nquote", kinFrom: "t7", pinned: true }, f.ctx);
    f.ctx.actor = { kind: "user" };
    const rowOf = (x = id) => published.at(-1)?.find((e) => e.id === x);
    expect(rowOf()?.from).toEqual(link);
    // Unpinned it has no row that could cite; pinned again, the link is back.
    await w["notes.update.v1"]({ id, pinned: false }, f.ctx);
    expect(rowOf()).not.toHaveProperty("from");
    await w["notes.update.v1"]({ id, pinned: true }, f.ctx);
    expect(rowOf()?.from).toEqual(link);
    // In Trash it has no row; restored, it cites the tab again.
    await w["notes.delete.v1"]({ id }, f.ctx);
    expect(rowOf()).toBeUndefined();
    await w["notes.restore.v1"]({ id }, f.ctx);
    expect(rowOf()?.from).toEqual(link);
    // A version put back is the note's text, not where it came from.
    await w["notes.update.v1"]({ id, text: "Ring buffers\n\nrewritten" }, f.ctx);
    const [rev] = (await w["notes.revisions.list.v1"]({ id }, f.ctx)).revisions;
    if (!rev) throw new Error("no version was kept");
    await w["notes.revisions.restore.v1"]({ id, revisionId: rev.id }, f.ctx);
    expect(rowOf()?.from).toEqual(link);
    // A Copy Notes makes for Passing paper names its original, never the tab (only the Browser's own capture does).
    f.ctx.actor = { kind: "app", appId: "dev.mini.notes" } as never;
    const copy = await w["notes.create.v1"]({ text: "Copy of Ring buffers", forkOf: id, kinFrom: "t7", pinned: true }, f.ctx);
    expect(copy.note).not.toHaveProperty("source");
    expect(rowOf(copy.id)?.from).toEqual([{ rel: "forked", id }]);
  });

  it("keeps citing the tab after the tab is closed: Notes cannot see tabs, and the shell draws a gone tab as closed", () => {
    // ROOMS-SPEC 3.8: "A link to an entry that is gone stays, drawn as closed". The Browser reopens a closed tab with the same id
    // (kin:reopen), so the link finds it again.
    const e = sidebarEntries([n("cap", "Ring buffers", { pinned: true, source: { appId: "dev.mini.browser", id: "t_gone" } })]);
    expect(e[0]?.from).toEqual([{ rel: "cites", id: "t_gone", appId: "dev.mini.browser" }]);
  });

  it("the create.note intent hands Notes the tab id unchanged, beside the capture's text", async () => {
    const { readFileSync } = await import("node:fs");
    const m = JSON.parse(readFileSync(new URL("../manifest.json", import.meta.url), "utf8")) as { intents: { intent: string; action?: string; map?: Record<string, string> }[] };
    const i = m.intents.find((x) => x.intent === "create.note");
    expect(i?.action).toBe("notes.create.v1");
    expect(i?.map?.kinFrom).toBe("$.kinFrom");
    expect(i?.map?.kinPage).toBe("$.kinPage");
  });
});

describe("Kin: a note saved from a Browser tab keeps the page it cited (`create.note` `kinPage`)", () => {
  const browser = { kind: "app" as const, appId: "dev.mini.browser" };
  it("keeps the page only beside a source from the Browser, as origin and path, and drops a bad one", async () => {
    const { captureSource } = await import("../src/worker");
    expect(captureSource("t7", browser, "https://example.com/a/b")).toEqual({ appId: "dev.mini.browser", id: "t7", page: "https://example.com/a/b" });
    expect(captureSource("t7", browser, "https://example.com/a?q=secret#top")).toEqual({ appId: "dev.mini.browser", id: "t7", page: "https://example.com/a" });
    // No source, no page: another app, an agent run, a person, or no tab id.
    expect(captureSource("t7", { kind: "app", appId: "dev.mini.reader" }, "https://example.com/a")).toBeUndefined();
    expect(captureSource("t7", { kind: "agent", runId: "r", appId: "dev.mini.browser" }, "https://example.com/a")).toBeUndefined();
    expect(captureSource("t7", { kind: "user" }, "https://example.com/a")).toBeUndefined();
    expect(captureSource(undefined, browser, "https://example.com/a")).toBeUndefined();
    // A bad page is dropped; the source stays.
    for (const bad of ["javascript:alert(1)", "file:///etc/passwd", "https://user:pw@example.com/a", "https://example.com/a b", `https://example.com/${"a".repeat(3000)}`, 7, null, {}]) {
      expect(captureSource("t7", browser, bad)).toEqual({ appId: "dev.mini.browser", id: "t7" });
    }
  });

  it("publishes the page on the tab's cites link, and the host keeps it unchanged", async () => {
    const { checkEntryKin } = await import("@mini/types");
    const e = sidebarEntries([n("cap", "Ring buffers", { pinned: true, source: { appId: "dev.mini.browser", id: "t7", page: "https://example.com/rb" } })]);
    expect(e[0]?.from).toEqual([{ rel: "cites", id: "t7", appId: "dev.mini.browser", page: "https://example.com/rb" }]);
    expect(checkEntryKin(e[0])).toEqual({ ok: true, from: e[0]?.from });
    // A source kept with no page (an older capture) publishes the tab alone.
    expect(sidebarEntries([n("old", "Old", { pinned: true, source: { appId: "dev.mini.browser", id: "t7" } })])[0]?.from).toEqual([{ rel: "cites", id: "t7", appId: "dev.mini.browser" }]);
  });

  it("stores the page through create.note and keeps it through an edit", async () => {
    const f = fakeCtx();
    const published: SidebarEntry[][] = [];
    const base = f.ctx.cap.bind(f.ctx);
    f.ctx.cap = (async (capability: string, op: string, args?: unknown) => {
      if (capability === "shell.sidebar" && op === "list") return { entries: [] };
      if (capability === "shell.sidebar") { const { entries } = args as { entries: SidebarEntry[] }; published.push(entries); return { count: entries.length }; }
      return base(capability, op, args);
    }) as WorkerCtx["cap"];
    const w = worker;
    f.ctx.actor = browser;
    const { id, note } = await w["notes.create.v1"]({ text: "Ring buffers\n\nquote", kinFrom: "t7", kinPage: "https://example.com/rb?utm=x", pinned: true }, f.ctx);
    expect(note.source).toEqual({ appId: "dev.mini.browser", id: "t7", page: "https://example.com/rb" });
    const link = [{ rel: "cites", id: "t7", appId: "dev.mini.browser", page: "https://example.com/rb" }];
    expect(published.at(-1)?.find((x) => x.id === id)?.from).toEqual(link);
    f.ctx.actor = { kind: "user" };
    await w["notes.update.v1"]({ id, text: "Ring buffers, rewritten" }, f.ctx);
    expect(published.at(-1)?.find((x) => x.id === id)?.from).toEqual(link);
    // A person's note keeps no page even when one is sent.
    const own = await w["notes.create.v1"]({ text: "Mine", kinFrom: "t7", kinPage: "https://example.com/rb", pinned: true }, f.ctx);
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
      if (capability === "shell.sidebar" && op === "list") return { entries: [] };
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
      if (capability === "shell.sidebar" && op === "list") return { entries: [] };
      if (capability === "shell.sidebar") { const { entries } = args as { entries: SidebarEntry[] }; published.push(entries); return { count: entries.length }; }
      return base(capability, op, args);
    }) as WorkerCtx["cap"];
    const w = worker;
    const { id: orig } = await w["notes.create.v1"]({ text: "Queue notes", pinned: true }, f.ctx);
    f.ctx.actor = self as never;
    const { id: copy } = await w["notes.create.v1"]({ text: "Copy of Queue notes", forkOf: orig }, f.ctx);
    f.ctx.actor = { kind: "user" };
    const rowOf = () => published.at(-1)?.find((x) => x.id === copy);
    // Unpinned, it is only a recent row, which never carries a link.
    expect(rowOf()).not.toHaveProperty("from");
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

describe("recently edited notes in the sidebar (flow TAB-30)", () => {
  it("lists a handful of the newest unpinned live notes, titles only, newest first", async () => {
    const { recentEntries, RECENT_IN_SIDEBAR } = await import("../src/core");
    const notes = [
      n("a", "# Standup Dec 3\nsecret body", { updatedAt: 30 }),
      n("b", "Pinned plan", { pinned: true, updatedAt: 40 }),
      n("c", "Gone", { updatedAt: 50, trashedAt: 51 }),
      n("d", "", { updatedAt: 20 }),
      ...Array.from("efghijkl", (id, i) => n(id, `Note ${id}`, { updatedAt: 10 - i })),
    ];
    const e = recentEntries(notes);
    expect(e).toEqual([
      { id: "a", kind: "item", title: "Standup Dec 3", lastActiveAt: 30 },
      { id: "d", kind: "item", title: "Untitled", lastActiveAt: 20 },
      ...Array.from("efghijk", (id, i) => ({ id, kind: "item", title: `Note ${id}`, lastActiveAt: 10 - i })),
    ].map((r) => ({ ...r, actions: [{ id: "pin", label: "Pin" }, { id: "rename", label: "Rename…" }] })));
    expect(e).toHaveLength(RECENT_IN_SIDEBAR);
    // Nothing of a note's text but its title leaves Notes: no subtitle, no kin.
    expect(JSON.stringify(e)).not.toContain("secret");
    for (const row of e) expect(Object.keys(row).sort()).toEqual(["actions", "id", "kind", "lastActiveAt", "title"]);
  });

  it("picks from the newest few edits, so a window read gives the same rows as the whole library; ties keep the order given", async () => {
    const { recentEntries, RECENT_WINDOW } = await import("../src/core");
    // Pinned notes edited last fill the window: the older unpinned ones are not recent any more.
    const pins = Array.from({ length: RECENT_WINDOW }, (_, i) => n(`p${i}`, `Pin ${i}`, { pinned: true, updatedAt: 100 + i }));
    const old = [n("o1", "Old one", { updatedAt: 5 })];
    expect(recentEntries([...pins, ...old])).toEqual([]);
    const lib = [...pins.slice(3), n("t2", "Tie two", { updatedAt: 99 }), n("t1", "Tie one", { updatedAt: 99 }), ...old];
    const newest = [...lib].sort((x, y) => y.updatedAt - x.updatedAt).slice(0, RECENT_WINDOW);
    expect(recentEntries(lib).map((x) => x.id)).toEqual(["t2", "t1", "o1"]);
    expect(recentEntries(newest)).toEqual(recentEntries(lib));
    expect(recentEntries(lib, 1).map((x) => x.id)).toEqual(["t2"]);
  });

  it("the worker keeps the rows in step: an edit moves a note up, a pin moves it to the pinned rows, Trash takes it out", async () => {
    const f = fakeCtx();
    const published: SidebarEntry[][] = [];
    const base = f.ctx.cap.bind(f.ctx);
    f.ctx.cap = (async (capability: string, op: string, args?: unknown) => {
      if (capability === "shell.sidebar" && op === "list") return { entries: [] };
      if (capability === "shell.sidebar") { const { entries } = args as { entries: SidebarEntry[] }; published.push(entries); return { count: entries.length }; }
      return base(capability, op, args);
    }) as WorkerCtx["cap"];
    const w = worker;
    const ids = (e?: SidebarEntry[]) => (e ?? []).map((x) => x.id);
    let t = 1_000;
    const now = Date.now;
    Date.now = () => t;
    try {
      const { id: a } = await w["notes.create.v1"]({ text: "Alpha" }, f.ctx);
      t += 10;
      const { id: b } = await w["notes.create.v1"]({ text: "Beta" }, f.ctx);
      expect(ids(published.at(-1))).toEqual([b, a]);
      t += 10;
      await w["notes.update.v1"]({ id: a, text: "Alpha, renamed\nbody" }, f.ctx);
      expect(published.at(-1)?.map((x) => [x.id, x.title])).toEqual([[a, "Alpha, renamed"], [b, "Beta"]]);
      t += 10;
      await w["notes.update.v1"]({ id: b, pinned: true }, f.ctx);
      // One row per note: the pinned row (with its menu) first, the recent ones after it.
      expect(ids(published.at(-1))).toEqual([b, a]);
      expect(published.at(-1)?.[0]?.actions?.[0]?.id).toBe("unpin");
      expect(published.at(-1)?.[1]?.actions?.[0]?.id).toBe("pin");
      t += 10;
      await w["notes.delete.v1"]({ id: a }, f.ctx);
      expect(ids(published.at(-1))).toEqual([b]);
      t += 10;
      await w["notes.restore.v1"]({ id: a }, f.ctx);
      expect(ids(published.at(-1))).toEqual([b, a]);
      await w["notes.delete.v1"]({ id: a, permanent: true }, f.ctx);
      expect(ids(published.at(-1))).toEqual([b]);
    } finally { Date.now = now; }
  });
});
