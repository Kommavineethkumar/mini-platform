// Kin (labs, rank 3): the Agent publishes what a run found as rows under its chat, each with a `found` link from the chat's
// own row. The host keeps `from` only if it passes `checkEntryKin`, so every row here is run through it unchanged.
import { checkEntryKin } from "@mini/types";
import { describe, expect, it } from "vitest";
import { chatEntries, FOUND_OPEN_FILE, FOUND_OPEN_NOTE, foundEntries, foundFileOf, foundNoteOf, MAX_FOUND, publishSidebar, runMayShare, runOfFound, withFound, type FoundRun } from "../src/ui/sidebar";

const conv = { id: "c1", title: "Ring buffers", updatedAt: 10, lastRunId: "r1", lastStatus: "done" as const };
const run = (over: Partial<FoundRun> = {}): FoundRun => ({
  id: "r1", conversationId: "c1", startedAt: 1, endedAt: 5, steps: [],
  sources: [{ url: "https://www.example.com/queues?token=abc#top", title: "Durable queues" }, { url: "https://lwn.net/a" }],
  files: [{ action: "notes.create.v1", app: "notes", id: "n9", title: "Queue notes", existed: false, at: 4 }],
  ...over,
});

describe("found and made rows (Kin `found`, `made`)", () => {
  it("lists files first, then cited pages, nested under the chat with a made or found link from it", () => {
    const e = foundEntries(conv, run());
    expect(e.map((x) => [x.id, x.kind, x.title, x.url ?? null, x.parentId])).toEqual([
      ["found:r1:f0", "item", "Queue notes", null, "c1"],
      ["found:r1:p0", "item", "Durable queues", "https://www.example.com/queues", "c1"],
      ["found:r1:p1", "item", "lwn.net", "https://lwn.net/a", "c1"],
    ]);
    // The note the run created is made by the chat; the pages it cited are found by it.
    const rels = e.map((x) => [x.from, x.subtitle]);
    expect(rels).toEqual([
      [[{ rel: "made", id: "c1" }], "Made in Ring buffers"],
      [[{ rel: "found", id: "c1" }], "Found in Ring buffers"],
      [[{ rel: "found", id: "c1" }], "Found in Ring buffers"],
    ]);
    for (const x of e) {
      expect(x.lastActiveAt).toBe(5);
      // What the host keeps: the same link, unchanged.
      expect(checkEntryKin(x)).toEqual({ ok: true, from: x.from });
    }
  });

  it("calls a file made only when its record says it was not there before; a changed one, or one in doubt, is found", () => {
    const e = foundEntries(conv, run({ sources: [], files: [
      { action: "editor.write.v1", app: "editor", path: "/w/src/new.ts", existed: false, at: 1 },
      { action: "editor.write.v1", app: "editor", path: "/w/src/old.ts", existed: true, at: 2 },
      { action: "notes.create.v1", app: "notes", id: "n2", title: "Plan", existed: false, at: 3 },
    ] }));
    expect(e.map((x) => [x.title, x.from?.[0]?.rel, x.subtitle])).toEqual([
      ["new.ts", "made", "Made in Ring buffers"],
      ["old.ts", "found", "Found in Ring buffers"],
      ["Plan", "made", "Made in Ring buffers"],
    ]);
    // A record read back from an older store with no `existed` is never called made.
    const old = foundEntries(conv, run({ sources: [], files: [{ action: "editor.write.v1", app: "editor", path: "/w/a.ts", at: 1 } as never] }));
    expect(old[0]?.from).toEqual([{ rel: "found", id: "c1" }]);
    // Each is still a row the host keeps as it is.
    for (const x of e) expect(checkEntryKin(x)).toEqual({ ok: true, from: x.from });
  });

  it("keeps no query or fragment, skips addresses that are not web pages and repeats, and stops at three", () => {
    const e = foundEntries(conv, run({ files: [], sources: [
      { url: "javascript:alert(1)" }, { url: "file:///etc/passwd" }, { url: "not a url" },
      { url: "https://a.example/x?q=1" }, { url: "https://a.example/x#y" }, { url: "https://b.example/" }, { url: "https://c.example/" }, { url: "https://d.example/" },
    ] }));
    expect(e.map((x) => x.url)).toEqual(["https://a.example/x", "https://b.example/", "https://c.example/"]);
    expect(e).toHaveLength(MAX_FOUND);
  });

  it("names a file by its path when it has no title, and leaves out one with neither", () => {
    const e = foundEntries(conv, run({ sources: [], files: [{ action: "files.write", app: "files", path: "/w/notes/plan.md", existed: true, at: 1 }, { action: "x", app: "x", existed: false, at: 1 }] }));
    expect(e.map((x) => x.title)).toEqual(["plan.md"]);
  });

  it("publishes nothing from a run walled in a Room, a private tab or an Incognito run", () => {
    expect(foundEntries(conv, run({ context: { room: "rm_birch0001", roomName: "Client Birch" } }))).toEqual([]);
    expect(foundEntries(conv, run({ context: { incognito: true } }))).toEqual([]);
    const privStep = { id: "s1", kind: "tool" as const, action: "browser.read.v1", title: "Read", status: "done" as const, output: { url: "https://x.example/", private: true } };
    expect(runMayShare(run({ steps: [privStep as never] }))).toBe(false);
    expect(foundEntries(conv, run({ steps: [privStep as never] }))).toEqual([]);
    // A run with a workspace and no Room shares as before.
    expect(foundEntries(conv, run({ context: { workspace: "w1" } }))).toHaveLength(3);
  });

  it("publishes nothing for another chat's run or no run", () => {
    expect(foundEntries(conv, undefined)).toEqual([]);
    expect(foundEntries(conv, run({ conversationId: "c2" }))).toEqual([]);
  });

  it("puts each chat's found rows after the chat and its live run row", () => {
    const convs = [conv, { id: "c2", title: "Flights", updatedAt: 20, lastRunId: "r2", lastStatus: "running" as const }];
    const runs = { r1: run(), r2: run({ id: "r2", conversationId: "c2", files: [], sources: [{ url: "https://air.example/" }] }) };
    const e = withFound(chatEntries(convs as never), convs as never, runs);
    expect(e.map((x) => x.id)).toEqual(["c2", "run:r2", "found:r2:p0", "c1", "found:r1:f0", "found:r1:p0", "found:r1:p1"]);
    // A controller that holds no runs publishes the chats alone.
    expect(withFound(chatEntries(convs as never), convs as never, undefined).map((x) => x.id)).toEqual(["c2", "run:r2", "c1"]);
  });

  it("reads the run back from a found row's id", () => {
    expect(runOfFound("found:r1:p0")).toBe("r1");
    expect(runOfFound("found:run:with:colons:f2")).toBe("run:with:colons");
    expect(runOfFound("run:r1")).toBeUndefined();
    expect(runOfFound("found:")).toBeUndefined();
  });

  it("publishes found rows, opens the run's chat from one, and offers no actions on it", async () => {
    const sets: { id: string }[][] = [];
    const handlers: Record<string, (e: { id: string; action?: string }) => Promise<unknown>> = {};
    const mini = { sidebar: { set: async (entries: { id: string }[]) => { sets.push(entries); }, on: (name: string, h: (e: { id: string; action?: string }) => Promise<unknown>) => { handlers[name] = h; return () => {}; } } };
    const opened: string[] = [];
    let pinned = false;
    const c = { state: { convs: [conv], runs: { r1: run() } }, runningConversations: () => new Set(), subscribe: () => () => {}, open: async (id: string) => { opened.push(id); }, pin: async () => { pinned = true; } };
    const stop = publishSidebar(mini as never, c as never);
    expect(sets[0]!.map((x) => x.id)).toEqual(["c1", "found:r1:f0", "found:r1:p0", "found:r1:p1"]);
    expect(await handlers.activate!({ id: "found:r1:p0" })).toEqual({ opened: true });
    expect(opened).toEqual(["c1"]);
    expect(await handlers.action!({ id: "found:r1:p0", action: "pin" })).toEqual({ done: false });
    expect(pinned).toBe(false);
    stop();
  });
});

// Kin, round two hundred and one: a file the run wrote at a path opens in the Editor from its own row, by the Agent on the
// person's press. The row carries the action's id only, never the path; a note, a page or a run no longer the chat's newest opens nothing.
describe("opening a found file in the Editor", () => {
  const files = [
    { action: "editor.write.v1", app: "dev.mini.editor", path: "/w/src/queue.ts", existed: false, at: 1 },
    { action: "notes.create.v1", app: "notes", id: "n2", title: "Plan", existed: false, at: 2 },
  ];
  const harness = (state: { convs: unknown[]; runs: Record<string, FoundRun> }) => {
    const handlers: Record<string, (e: { id: string; action?: string }) => Promise<unknown>> = {};
    const views: unknown[] = [];
    const sets: { id: string; actions?: unknown; url?: string }[][] = [];
    const mini = {
      sidebar: { set: async (entries: { id: string }[]) => { sets.push(entries); }, on: (name: string, h: (e: { id: string; action?: string }) => Promise<unknown>) => { handlers[name] = h; return () => {}; } },
      ui: { openView: (v: unknown) => { views.push(v); } },
    };
    const c = { mini, state, runningConversations: () => new Set(), subscribe: () => () => {}, open: async () => {} };
    const stop = publishSidebar(mini as never, c as never);
    return { handlers, views, sets, stop };
  };

  it("offers Open in the Editor only on a file written at a path, with no path in the row", () => {
    const e = foundEntries(conv, run({ files }));
    expect(e.map((x) => [x.id, x.actions ?? null])).toEqual([
      ["found:r1:f0", [{ id: FOUND_OPEN_FILE, label: "Open in the Editor" }]],
      ["found:r1:f1", null],
      ["found:r1:p0", null],
    ]);
    expect(JSON.stringify(e)).not.toContain("/w/src");
    for (const x of e) expect(checkEntryKin(x)).toEqual({ ok: true, from: x.from });
  });

  it("reads the file back only from the chat's newest run that may share", () => {
    const runs = { r1: run({ files }) };
    expect(foundFileOf("found:r1:f0", [conv], runs)).toEqual({ path: "/w/src/queue.ts", chat: "c1", run: runs.r1 });
    expect(foundFileOf("found:r1:f1", [conv], runs)).toBeUndefined(); // a note
    expect(foundFileOf("found:r1:p0", [conv], runs)).toBeUndefined(); // a page
    expect(foundFileOf("found:r1:f9", [conv], runs)).toBeUndefined();
    expect(foundFileOf("c1", [conv], runs)).toBeUndefined();
    expect(foundFileOf("found:r1:f0", [{ ...conv, lastRunId: "r2" }], runs)).toBeUndefined(); // no longer the newest run
    expect(foundFileOf("found:r1:f0", [{ ...conv, archived: true }], runs)).toBeUndefined();
    expect(foundFileOf("found:r1:f0", [conv], { r1: run({ files, context: { incognito: true } }) })).toBeUndefined();
    expect(foundFileOf("found:r1:f0", [conv], { r1: run({ files: [{ ...files[0], path: "  " }] }) })).toBeUndefined();
  });

  it("opens the file in the Editor on the row's action, with the chat as where it opened from", async () => {
    const h = harness({ convs: [conv], runs: { r1: run({ files }) } });
    expect(await h.handlers.action?.({ id: "found:r1:f0", action: FOUND_OPEN_FILE })).toEqual({ done: true });
    expect(h.views).toEqual([{ app: "dev.mini.editor", view: "main", params: { path: "/w/src/queue.ts", kinFrom: "c1" } }]);
    h.stop();
  });

  it("opens nothing for a note, a page, another action or a run that is no longer the chat's newest", async () => {
    const h = harness({ convs: [{ ...conv, lastRunId: "r2" }], runs: { r1: run({ files }) } });
    expect(await h.handlers.action?.({ id: "found:r1:f0", action: FOUND_OPEN_FILE })).toEqual({ done: false });
    h.stop();
    const g = harness({ convs: [conv], runs: { r1: run({ files }) } });
    expect(await g.handlers.action?.({ id: "found:r1:f1", action: FOUND_OPEN_FILE })).toEqual({ done: false });
    expect(await g.handlers.action?.({ id: "found:r1:p0", action: FOUND_OPEN_FILE })).toEqual({ done: false });
    expect(await g.handlers.action?.({ id: "found:r1:f0", action: "pin" })).toEqual({ done: false });
    expect(h.views).toEqual([]);
    expect(g.views).toEqual([]);
    g.stop();
  });

  // Kin, round two hundred and seven: a note the run created in Notes opens there, by the action's id only.
  const noted = [
    { action: "editor.write.v1", app: "dev.mini.editor", path: "/w/src/queue.ts", existed: false, at: 1 },
    { action: "notes.create.v1", app: "dev.mini.notes", id: "n_mq1abcd", title: "Queue plan", existed: false, at: 2 },
    { action: "notes.create.v1", app: "dev.mini.notes", id: "not a note id", title: "Odd", existed: false, at: 3 },
  ];

  it("offers Open in Notes only on a note the run created in Notes, with no note id in the row", () => {
    const e = foundEntries(conv, run({ files: noted, sources: [] }));
    expect(e.map((x) => [x.id, x.actions ?? null, x.from])).toEqual([
      ["found:r1:f0", [{ id: FOUND_OPEN_FILE, label: "Open in the Editor" }], [{ rel: "made", id: "c1" }]],
      ["found:r1:f1", [{ id: FOUND_OPEN_NOTE, label: "Open in Notes" }], [{ rel: "made", id: "c1" }]],
      ["found:r1:f2", null, [{ rel: "made", id: "c1" }]],
    ]);
    expect(JSON.stringify(e)).not.toContain("n_mq1abcd");
    for (const x of e) expect(checkEntryKin(x)).toEqual({ ok: true, from: x.from });
    // Another app's create, or one with no Notes id, offers nothing.
    const other = foundEntries(conv, run({ sources: [], files: [{ action: "notes.create.v1", app: "dev.example.notes", id: "n_abc", title: "Elsewhere", existed: false, at: 1 }, { action: "tasks.create.v1", app: "dev.mini.notes", id: "n_abc", title: "T", existed: false, at: 2 }] }));
    expect(other.map((x) => x.actions ?? null)).toEqual([null, null]);
  });

  it("reads the note back only from the chat's newest run that may share", () => {
    const runs = { r1: run({ files: noted }) };
    expect(foundNoteOf("found:r1:f1", [conv], runs)).toEqual({ note: "n_mq1abcd", chat: "c1" });
    expect(foundNoteOf("found:r1:f0", [conv], runs)).toBeUndefined(); // a file
    expect(foundNoteOf("found:r1:f2", [conv], runs)).toBeUndefined(); // no Notes id
    expect(foundNoteOf("found:r1:p0", [conv], runs)).toBeUndefined(); // a page
    expect(foundNoteOf("c1", [conv], runs)).toBeUndefined();
    expect(foundNoteOf("found:r1:f1", [{ ...conv, lastRunId: "r2" }], runs)).toBeUndefined();
    expect(foundNoteOf("found:r1:f1", [{ ...conv, archived: true }], runs)).toBeUndefined();
    expect(foundNoteOf("found:r1:f1", [conv], { r1: run({ files: noted, context: { incognito: true } }) })).toBeUndefined();
    expect(foundFileOf("found:r1:f1", [conv], runs)).toBeUndefined();
  });

  it("opens the note in Notes on the row's action, and nothing for a file, another action or an older run", async () => {
    const h = harness({ convs: [conv], runs: { r1: run({ files: noted }) } });
    expect(await h.handlers.action?.({ id: "found:r1:f1", action: FOUND_OPEN_NOTE })).toEqual({ done: true });
    expect(h.views).toEqual([{ app: "dev.mini.notes", view: "main", params: { noteId: "n_mq1abcd" } }]);
    expect(await h.handlers.action?.({ id: "found:r1:f0", action: FOUND_OPEN_NOTE })).toEqual({ done: false });
    expect(await h.handlers.action?.({ id: "found:r1:f1", action: FOUND_OPEN_FILE })).toEqual({ done: false });
    expect(await h.handlers.action?.({ id: "found:r1:f1", action: "pin" })).toEqual({ done: false });
    expect(h.views).toHaveLength(1);
    h.stop();
    const g = harness({ convs: [{ ...conv, lastRunId: "r2" }], runs: { r1: run({ files: noted }) } });
    expect(await g.handlers.action?.({ id: "found:r1:f1", action: FOUND_OPEN_NOTE })).toEqual({ done: false });
    expect(g.views).toEqual([]);
    g.stop();
  });
  // Kin, round two hundred and ten: a note the run changed in Notes (`notes.update.v1`, a step, not a file record) is found by
  // it and opens in Notes the same way, by the action's id only; the row carries the step's place, never the note's id.
  const upd = (id: string, over: Record<string, unknown> = {}) => ({
    id: `s${id}`, kind: "tool" as const, action: "notes.update.v1", title: "Update a note", status: "ok" as const, startedAt: 1,
    input: { id, text: "Queue plan\nmore" }, output: { note: { id, title: "Queue plan v2" } }, ...over,
  });
  const steps = [
    { id: "m", kind: "model" as const, title: "Think", status: "ok" as const, startedAt: 1 },
    upd("n_old1"),
    upd("n_old1"), // the same note again: listed once
    upd("n_mq1abcd"), // also created by the run: made, not found
    upd("n_fail1", { status: "error" }),
    upd("n_sim1", { simulated: true }),
    upd("not an id"),
    upd("n_cut1", { input: { id: "n_cut1", text: "Cut short\nrest" }, output: { _truncated: true, preview: "{\"note\":" } }),
    upd("n_pin1", { input: { id: "n_pin1", pinned: true }, output: { _truncated: true, preview: "{" } }), // no title to show
  ];

  it("lists a note the run changed as found, after its files, with Open in Notes and no note id", () => {
    const e = foundEntries(conv, run({ files: noted.slice(1, 2), sources: [], steps: steps as never }));
    expect(e.map((x) => [x.id, x.title, x.subtitle, x.actions ?? null, x.from])).toEqual([
      ["found:r1:f0", "Queue plan", "Made in Ring buffers", [{ id: FOUND_OPEN_NOTE, label: "Open in Notes" }], [{ rel: "made", id: "c1" }]],
      ["found:r1:u1", "Queue plan v2", "Found in Ring buffers", [{ id: FOUND_OPEN_NOTE, label: "Open in Notes" }], [{ rel: "found", id: "c1" }]],
      ["found:r1:u7", "Cut short", "Found in Ring buffers", [{ id: FOUND_OPEN_NOTE, label: "Open in Notes" }], [{ rel: "found", id: "c1" }]],
    ]);
    expect(JSON.stringify(e)).not.toMatch(/n_old1|n_cut1|n_mq1abcd/);
    for (const x of e) expect(checkEntryKin(x)).toEqual({ ok: true, from: x.from });
    // Changed notes come before the pages the run cited, and the three-row cut still holds.
    const withPages = foundEntries(conv, run({ files: [], steps: [upd("n_old1")] as never }));
    expect(withPages.map((x) => x.id)).toEqual(["found:r1:u0", "found:r1:p0", "found:r1:p1"]);
    // Nothing from a run that may not share.
    expect(foundEntries(conv, run({ files: [], steps: steps as never, context: { incognito: true } }))).toEqual([]);
  });

  it("reads a changed note back only from the step that listed it, in the chat's newest run that may share", () => {
    const runs = { r1: run({ files: noted.slice(1, 2), steps: steps as never }) };
    expect(foundNoteOf("found:r1:u1", [conv], runs)).toEqual({ note: "n_old1", chat: "c1" });
    expect(foundNoteOf("found:r1:u7", [conv], runs)).toEqual({ note: "n_cut1", chat: "c1" });
    for (const n of [0, 2, 3, 4, 5, 6, 8, 99]) expect(foundNoteOf(`found:r1:u${n}`, [conv], runs)).toBeUndefined();
    expect(foundNoteOf("found:r1:u1", [{ ...conv, lastRunId: "r2" }], runs)).toBeUndefined();
    expect(foundNoteOf("found:r1:u1", [{ ...conv, archived: true }], runs)).toBeUndefined();
    expect(foundFileOf("found:r1:u1", [conv], runs)).toBeUndefined();
  });

  it("opens a changed note in Notes on the row's action, and nothing for another action or an older run", async () => {
    const h = harness({ convs: [conv], runs: { r1: run({ files: [], steps: steps as never }) } });
    expect(await h.handlers.action?.({ id: "found:r1:u1", action: FOUND_OPEN_NOTE })).toEqual({ done: true });
    expect(h.views).toEqual([{ app: "dev.mini.notes", view: "main", params: { noteId: "n_old1" } }]);
    expect(await h.handlers.action?.({ id: "found:r1:u1", action: FOUND_OPEN_FILE })).toEqual({ done: false });
    expect(await h.handlers.action?.({ id: "found:r1:u4", action: FOUND_OPEN_NOTE })).toEqual({ done: false });
    expect(h.views).toHaveLength(1);
    h.stop();
    const g = harness({ convs: [{ ...conv, lastRunId: "r2" }], runs: { r1: run({ files: [], steps: steps as never }) } });
    expect(await g.handlers.action?.({ id: "found:r1:u1", action: FOUND_OPEN_NOTE })).toEqual({ done: false });
    expect(g.views).toEqual([]);
    g.stop();
  });
});
