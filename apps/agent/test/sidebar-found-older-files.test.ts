// Kin, round two hundred and sixteen: a file a chat's older run wrote, and a page it cited, stay listed under the chat after
// a later run, the same way as round two hundred and thirteen's notes. A file opens in the Editor from its row, by the
// action's id only, read back only while the chat still lists that row. Only runs this view holds; never a path out.
import { checkEntryKin } from "@mini/types";
import { describe, expect, it } from "vitest";
import { chatEntries, FOUND_OPEN_FILE, FOUND_OPEN_NOTE, foundEntries, foundFileOf, foundNoteOf, MAX_FOUND, publishSidebar, withFound, type FoundRun } from "../src/ui/sidebar";

const conv = { id: "c1", title: "Queues", updatedAt: 30, lastRunId: "r3", lastStatus: "done" as const };
const EDITOR = "dev.mini.editor";
const run = (id: string, startedAt: number, over: Partial<FoundRun> = {}): FoundRun => ({
  id, conversationId: "c1", startedAt, endedAt: startedAt + 1, steps: [], sources: [], files: [], ...over,
});
const wrote = (path: string, existed = false) => ({ action: "editor.write.v1", app: EDITOR, path, title: path.split("/").pop(), existed, at: 1 });
const OPEN_FILE = [{ id: FOUND_OPEN_FILE, label: "Open in the Editor" }];

// The first run wrote a file and cited a page; the newest cited one page only.
const r1 = run("r1", 10, { files: [wrote("/w/src/queue.ts")], sources: [{ url: "https://lwn.net/ring?x=1", title: "Ring buffers" }] });
const r3 = run("r3", 30, { sources: [{ url: "https://example.com/durable", title: "Durable queues" }] });

describe("files and pages a chat's older runs wrote and cited (Kin, round two hundred and sixteen)", () => {
  it("lists an older run's file after the newest run's own writes, and its page after the newest run's pages", () => {
    const e = foundEntries(conv, r3, [r1, r3]);
    expect(e.map((x) => [x.id, x.title, x.subtitle, x.url ?? null, x.actions ?? null, x.from, x.lastActiveAt])).toEqual([
      ["found:r1:f0", "queue.ts", "Made in Queues", null, OPEN_FILE, [{ rel: "made", id: "c1" }], 11],
      ["found:r3:p0", "Durable queues", "Found in Queues", "https://example.com/durable", null, [{ rel: "found", id: "c1" }], 31],
      ["found:r1:p0", "Ring buffers", "Found in Queues", "https://lwn.net/ring", null, [{ rel: "found", id: "c1" }], 11],
    ]);
    // The path never leaves the Agent, and the page keeps only its origin and path.
    expect(JSON.stringify(e)).not.toMatch(/\/w\/src|x=1/);
    for (const x of e) expect(checkEntryKin(x)).toEqual({ ok: true, from: x.from });
    // Without the older runs, the newest run's rows are as before.
    expect(foundEntries(conv, r3).map((x) => x.id)).toEqual(["found:r3:p0"]);
    // A file an older run changed (it was there before) is found, not made.
    const changed = run("r1", 10, { files: [wrote("/w/src/queue.ts", true)] });
    expect(foundEntries(conv, r3, [changed, r3]).map((x) => [x.id, x.subtitle, x.from?.[0]?.rel])).toEqual([
      ["found:r1:f0", "Found in Queues", "found"], ["found:r3:p0", "Found in Queues", "found"],
    ]);
  });

  it("keeps the newest run's own entries first and the three-row cut", () => {
    const busy = run("r3", 30, { files: [wrote("/w/a.ts"), wrote("/w/b.ts")], sources: [{ url: "https://example.com/durable" }] });
    expect(foundEntries(conv, busy, [r1, busy]).map((x) => x.id)).toEqual(["found:r3:f0", "found:r3:f1", "found:r1:f0"]);
    const full = run("r3", 30, { files: [wrote("/w/a.ts"), wrote("/w/b.ts"), wrote("/w/c.ts")] });
    expect(foundEntries(conv, full, [r1, full]).map((x) => x.id)).toEqual(["found:r3:f0", "found:r3:f1", "found:r3:f2"]);
    expect(MAX_FOUND).toBe(3);
  });

  it("names each file and page once, by the newest run that touched it, newest run first", () => {
    // The newest run wrote the same file and cited the same page (another query): its own rows, not the older ones.
    const again = run("r3", 30, { files: [wrote("/w/src/queue.ts", true)], sources: [{ url: "https://lwn.net/ring?y=2", title: "Ring buffers, again" }] });
    expect(foundEntries(conv, again, [r1, again]).map((x) => [x.id, x.title])).toEqual([["found:r3:f0", "queue.ts"], ["found:r3:p0", "Ring buffers, again"]]);
    // A middle run wrote the file again and cited the page again: it names both; the first run names neither.
    const r2 = run("r2", 20, { files: [wrote("/w/src/queue.ts", true)], sources: [{ url: "https://lwn.net/ring", title: "Ring buffers v2" }] });
    expect(foundEntries(conv, r3, [r1, r3, r2]).map((x) => [x.id, x.title])).toEqual([["found:r2:f0", "queue.ts"], ["found:r3:p0", "Durable queues"], ["found:r2:p0", "Ring buffers v2"]]);
    // A file and a note an older run wrote sit together in its record order, then the notes it changed.
    const mixed = run("r1", 10, { files: [{ action: "notes.create.v1", app: "dev.mini.notes", id: "n_plan1", title: "Queue plan", existed: false, at: 1 }, wrote("/w/src/queue.ts")] });
    expect(foundEntries(conv, r3, [mixed, r3]).map((x) => [x.id, x.actions?.[0]?.id ?? null])).toEqual([["found:r1:f0", FOUND_OPEN_NOTE], ["found:r1:f1", FOUND_OPEN_FILE], ["found:r3:p0", null]]);
  });

  it("carries nothing from an older run that may not share, nor when the newest run may not or is not held", () => {
    for (const context of [{ incognito: true }, { room: "rm_birch", roomName: "Client Birch" }]) {
      expect(foundEntries(conv, r3, [{ ...r1, context } as FoundRun, r3]).map((x) => x.id)).toEqual(["found:r3:p0"]);
    }
    expect(foundEntries(conv, { ...r3, context: { incognito: true } } as FoundRun, [r1])).toEqual([]);
    expect(foundEntries(conv, undefined, [r1])).toEqual([]);
    // Another chat's run, a record with neither a path nor a Notes id, and a page that is not a web page are not carried.
    const other = run("r9", 25, { conversationId: "c2", files: [wrote("/w/far.ts")], sources: [{ url: "https://far.example/x" }] });
    const odd = run("r2", 20, { files: [{ action: "tasks.create.v1", app: "dev.mini.tasks", id: "t_1", title: "A task", existed: false, at: 1 }], sources: [{ url: "file:///w/x" }, { url: "mailto:a@b.c" }] });
    expect(foundEntries(conv, r3, [other, odd, r3]).map((x) => x.id)).toEqual(["found:r3:p0"]);
  });

  it("publishes them with each chat's own runs, inside the total cut, through withFound", () => {
    const convs = [conv, { id: "c2", title: "Flights", updatedAt: 20, lastRunId: "r8", lastStatus: "done" as const }];
    const runs = { r1, r3, r8: run("r8", 15, { conversationId: "c2" }), r7: run("r7", 5, { conversationId: "c2", files: [wrote("/w/fly.ts")] }) };
    const e = withFound(chatEntries(convs as never), convs as never, runs);
    expect(e.map((x) => x.id)).toEqual(["c1", "found:r1:f0", "found:r3:p0", "found:r1:p0", "c2", "found:r7:f0"]);
    expect(e.find((x) => x.id === "found:r7:f0")?.parentId).toBe("c2");
    // Forty found rows in all, however many chats have older runs.
    const many = Array.from({ length: 15 }, (_, i) => ({ id: `k${i}`, title: `Chat ${i}`, updatedAt: 100 - i, lastRunId: `n${i}`, lastStatus: "done" as const }));
    const held: Record<string, FoundRun> = {};
    for (const [i, c] of many.entries()) {
      held[`n${i}`] = run(`n${i}`, 50, { conversationId: c.id });
      held[`o${i}`] = run(`o${i}`, 40, { conversationId: c.id, files: [wrote(`/w/${i}/a.ts`), wrote(`/w/${i}/b.ts`), wrote(`/w/${i}/c.ts`)] });
    }
    const all = withFound(chatEntries(many as never), many as never, held);
    expect(all.filter((x) => x.id.startsWith("found:")).length).toBe(40);
  });

  it("reads an older run's file back only while its chat still lists that row", () => {
    const runs = { r1, r3 };
    expect(foundFileOf("found:r1:f0", [conv], runs)).toEqual({ path: "/w/src/queue.ts", chat: "c1", run: r1 });
    expect(foundFileOf("found:r1:f1", [conv], runs)).toBeUndefined();
    expect(foundFileOf("found:r1:p0", [conv], runs)).toBeUndefined(); // a page
    expect(foundNoteOf("found:r1:f0", [conv], runs)).toBeUndefined(); // a file, not a note
    expect(foundFileOf("found:r1:f0", [{ ...conv, archived: true }], runs)).toBeUndefined();
    expect(foundFileOf("found:r1:f0", [{ ...conv, lastRunId: "r4" }], runs)).toBeUndefined(); // the newest run is not held
    expect(foundFileOf("found:r1:f0", [conv], { r1, r3: { ...r3, context: { incognito: true } } as FoundRun })).toBeUndefined();
    expect(foundFileOf("found:r1:f0", [conv], { r1: { ...r1, context: { incognito: true } } as FoundRun, r3 })).toBeUndefined();
    // Cut by a newest run that fills the three rows itself.
    const full = run("r3", 30, { files: [wrote("/w/a.ts"), wrote("/w/b.ts"), wrote("/w/c.ts")] });
    expect(foundFileOf("found:r1:f0", [conv], { r1, r3: full })).toBeUndefined();
    // Named by a newer run since: that run's row reads it back, the older one no longer does.
    const again = run("r3", 30, { files: [wrote("/w/src/queue.ts", true)] });
    expect(foundFileOf("found:r1:f0", [conv], { r1, r3: again })).toBeUndefined();
    expect(foundFileOf("found:r3:f0", [conv], { r1, r3: again })).toEqual({ path: "/w/src/queue.ts", chat: "c1", run: again });
  });

  const harness = (state: { convs: unknown[]; runs: Record<string, FoundRun> }) => {
    const handlers: Record<string, (e: { id: string; action?: string }) => Promise<unknown>> = {};
    const views: unknown[] = [];
    const sets: { id: string }[][] = [];
    const opened: string[] = [];
    const mini = {
      sidebar: { set: async (entries: { id: string }[]) => { sets.push(entries); }, on: (name: string, h: (e: { id: string; action?: string }) => Promise<unknown>) => { handlers[name] = h; return () => {}; } },
      ui: { openView: (v: unknown) => { views.push(v); } },
    };
    const c = { mini, state, runningConversations: () => new Set(), subscribe: () => () => {}, open: async (id: string) => { opened.push(id); } };
    const stop = publishSidebar(mini as never, c as never);
    return { handlers, views, sets, opened, stop };
  };

  it("opens an older run's file in the Editor on the row's action, and opens the chat on a press of the row", async () => {
    const h = harness({ convs: [conv], runs: { r1, r3 } });
    expect(h.sets[0]?.map((x) => x.id)).toEqual(["c1", "found:r1:f0", "found:r3:p0", "found:r1:p0"]);
    expect(JSON.stringify(h.sets)).not.toContain("/w/src");
    expect(await h.handlers.action?.({ id: "found:r1:f0", action: FOUND_OPEN_FILE })).toEqual({ done: true });
    expect(h.views).toEqual([{ app: EDITOR, view: "main", params: { path: "/w/src/queue.ts", kinFrom: "c1" } }]);
    expect(await h.handlers.action?.({ id: "found:r1:f0", action: FOUND_OPEN_NOTE })).toEqual({ done: false });
    expect(await h.handlers.action?.({ id: "found:r1:p0", action: FOUND_OPEN_FILE })).toEqual({ done: false });
    expect(await h.handlers.activate?.({ id: "found:r1:p0" })).toEqual({ opened: true });
    expect(h.opened).toEqual(["c1"]);
    h.stop();
    // Not when the chat's newest run is not held here.
    const g = harness({ convs: [{ ...conv, lastRunId: "r4" }], runs: { r1, r3 } });
    expect(await g.handlers.action?.({ id: "found:r1:f0", action: FOUND_OPEN_FILE })).toEqual({ done: false });
    expect(g.views).toEqual([]);
    g.stop();
  });
});
