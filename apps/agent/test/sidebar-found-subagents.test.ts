// Kin, round two hundred and forty: a file or note a sub-agent wrote, under one of a chat's runs that handed it the work, is
// listed under the chat with that run's own writes, and opens in the Editor or Notes from its row with the chat as where it
// was opened from. Only sub-agents this view holds that the run's own step names; never a bot, a worktree of its own, a
// private sub-agent, another chat's, or a path out.
import { checkEntryKin } from "@mini/types";
import { describe, expect, it } from "vitest";
import { FOUND_OPEN_FILE, FOUND_OPEN_NOTE, foundEntries, foundFileOf, foundNoteOf, publishSidebar, withFound, type FoundRun } from "../src/ui/sidebar";

const conv = { id: "c1", title: "Queues", updatedAt: 30, lastRunId: "r3", lastStatus: "done" as const };
const EDITOR = "dev.mini.editor";
const NOTES = "dev.mini.notes";
type Steps = FoundRun["steps"];
const run = (id: string, startedAt: number, over: Partial<FoundRun> = {}): FoundRun => ({
  id, conversationId: "c1", startedAt, endedAt: startedAt + 9, steps: [], sources: [], files: [], ...over,
});
/** A sub-agent's run: its own sub-task chat, its lead and the root chat. */
const sub = (id: string, parent: string, startedAt: number, over: Partial<FoundRun> = {}): FoundRun =>
  run(id, startedAt, { conversationId: `task_${id}`, parentRunId: parent, rootConversationId: "c1", ...over });
const wrote = (path: string, at = 1, existed = false) => ({ action: "editor.write.v1", app: EDITOR, path, title: path.split("/").pop(), existed, at });
const made = (id: string, title: string, at = 1) => ({ action: "notes.create.v1", app: NOTES, id, title, existed: false, at });
const delegate = (subRunId: string, startedAt = 31, over: Record<string, unknown> = {}): Steps[number] =>
  ({ id: `d${startedAt}`, kind: "tool", action: "agent.delegate.v1", virtual: "delegate", title: "Sub-agent", status: "ok", startedAt, subRunId, input: { task: "write it" }, ...over }) as Steps[number];
const fanout = (ids: string[], startedAt = 31): Steps[number] =>
  ({ id: `p${startedAt}`, kind: "tool", action: "agent.delegate.parallel.v1", virtual: "delegate", virtualKind: "fanout", title: "Parallel", status: "ok", startedAt,
    children: ids.map((subRunId, i) => ({ id: `t${i}`, subRunId, task: "part", status: "done", startedAt })) }) as Steps[number];
const renamed = (from: string, to: string, startedAt: number): Steps[number] =>
  ({ id: `s${startedAt}`, kind: "tool", action: "files.rename.v1", title: "Rename", status: "ok", startedAt, output: { path: to, from } }) as Steps[number];
const OPEN_FILE = [{ id: FOUND_OPEN_FILE, label: "Open in the Editor" }];
const OPEN_NOTE = [{ id: FOUND_OPEN_NOTE, label: "Open in Notes" }];
const rows = (e: ReturnType<typeof foundEntries>) => e.map((x) => [x.id, x.title]);

// The newest run handed the writing to a sub-agent, which wrote queue.ts and made a note.
const k1 = sub("k1", "r3", 32, { files: [wrote("src/queue.ts", 33), made("n_plan1", "Queue plan", 34)] });
const r3 = run("r3", 30, { steps: [delegate("k1")], sources: [{ url: "https://example.com/durable", title: "Durable queues" }] });

describe("files and notes a sub-agent wrote (Kin, round two hundred and forty)", () => {
  it("lists a sub-agent's file and note under the chat, after the run's own writes and before its pages, with no path", () => {
    const lead = run("r3", 30, { files: [wrote("src/own.ts", 31)], steps: [delegate("k1", 32)], sources: r3.sources });
    const e = foundEntries(conv, lead, [lead, k1]);
    expect(e.map((x) => [x.id, x.title, x.subtitle, x.actions ?? null, x.from, x.parentId])).toEqual([
      ["found:r3:f0", "own.ts", "Made in Queues", OPEN_FILE, [{ rel: "made", id: "c1" }], "c1"],
      ["found:k1:f0", "queue.ts", "Made in Queues", OPEN_FILE, [{ rel: "made", id: "c1" }], "c1"],
      ["found:k1:f1", "Queue plan", "Made in Queues", OPEN_NOTE, [{ rel: "made", id: "c1" }], "c1"],
    ]);
    expect(JSON.stringify(e)).not.toMatch(/src\/|n_plan1/);
    for (const x of e) expect(checkEntryKin(x)).toEqual({ ok: true, from: x.from });
    // Its page comes after, when there is room.
    expect(rows(foundEntries(conv, r3, [r3, k1]))).toEqual([["found:k1:f0", "queue.ts"], ["found:k1:f1", "Queue plan"], ["found:r3:p0", "Durable queues"]]);
    // Without the sub-agent's run held here, as before.
    expect(rows(foundEntries(conv, r3, [r3]))).toEqual([["found:r3:p0", "Durable queues"]]);
  });

  it("reads a sub-agent's file and note back with the chat's run as the one shown", () => {
    expect(foundFileOf("found:k1:f0", [conv], { r3, k1 })).toEqual({ path: "src/queue.ts", chat: "c1", run: r3 });
    expect(foundNoteOf("found:k1:f1", [conv], { r3, k1 })).toEqual({ note: "n_plan1", chat: "c1" });
    expect(foundFileOf("found:k1:f1", [conv], { r3, k1 })).toBeUndefined();
    // Not when the chat is archived, its newest run is not held, or the sub-agent is not.
    expect(foundFileOf("found:k1:f0", [{ ...conv, archived: true }], { r3, k1 })).toBeUndefined();
    expect(foundFileOf("found:k1:f0", [conv], { k1 })).toBeUndefined();
    expect(foundFileOf("found:k1:f0", [conv], { r3 })).toBeUndefined();
  });

  it("lists the children of a parallel step, and a sub-agent's own sub-agent, in the order the work was handed on", () => {
    const a = sub("ka", "r3", 32, { files: [wrote("a.ts", 33)], steps: [delegate("kg", 34)] });
    const g = sub("kg", "ka", 35, { files: [wrote("g.ts", 36)] });
    const b = sub("kb", "r3", 32, { files: [wrote("b.ts", 33)] });
    const lead = run("r3", 30, { steps: [fanout(["ka", "kb"])] });
    expect(rows(foundEntries(conv, lead, [lead, b, g, a]))).toEqual([["found:ka:f0", "a.ts"], ["found:kg:f0", "g.ts"], ["found:kb:f0", "b.ts"]]);
    expect(foundFileOf("found:kg:f0", [conv], { r3: lead, ka: a, kg: g, kb: b })).toEqual({ path: "g.ts", chat: "c1", run: lead });
    // Three deep is past what the loop allows: not read.
    const deep = sub("kd", "kg", 37, { files: [wrote("d.ts", 38)] });
    const g2 = { ...g, files: [], steps: [delegate("kd", 36)] };
    const solo = run("r3", 30, { steps: [delegate("ka")] });
    expect(rows(foundEntries(conv, solo, [solo, { ...a, files: [] }, g2, deep]))).toEqual([]);
  });

  it("names a file once, by the run that handed the work on when it wrote the file too", () => {
    const lead = run("r3", 30, { files: [wrote("src/queue.ts", 31, true)], steps: [delegate("k1", 32)] });
    expect(rows(foundEntries(conv, lead, [lead, k1]))).toEqual([["found:r3:f0", "queue.ts"], ["found:k1:f1", "Queue plan"]]);
    // Two sub-agents writing one file: the first one handed the work names it.
    const k2 = sub("k2", "r3", 40, { files: [wrote("src/queue.ts", 41)] });
    const two = run("r3", 30, { steps: [delegate("k1", 32), delegate("k2", 40)] });
    expect(rows(foundEntries(conv, two, [two, k2, k1]))).toEqual([["found:k1:f0", "queue.ts"], ["found:k1:f1", "Queue plan"]]);
  });

  it("lists what an older run's sub-agent wrote, after the newest run's own writes", () => {
    const k0 = sub("k0", "r1", 12, { files: [wrote("old.ts", 13)] });
    const r1 = run("r1", 10, { steps: [delegate("k0", 11)] });
    const newest = run("r3", 30, { files: [wrote("new.ts", 31)] });
    expect(rows(foundEntries(conv, newest, [r1, k0, newest]))).toEqual([["found:r3:f0", "new.ts"], ["found:k0:f0", "old.ts"]]);
    expect(foundFileOf("found:k0:f0", [conv], { r1, k0, r3: newest })).toEqual({ path: "old.ts", chat: "c1", run: r1 });
    // A sub-agent's run is never read as an older run of the chat, even when its sub-task names the chat itself.
    const stray = sub("k9", "rX", 20, { conversationId: "c1", files: [wrote("stray.ts", 21)] });
    expect(rows(foundEntries(conv, newest, [stray, newest]))).toEqual([["found:r3:f0", "new.ts"]]);
    // A note an older run's sub-agent made, then moved to Trash by a later step of the chat, is left out.
    const kn = sub("kn", "r1", 12, { files: [made("n_gone1", "Gone note", 13)] });
    const r1n = run("r1", 10, { steps: [delegate("kn", 11)] });
    const trash = run("r3", 30, { steps: [{ id: "t", kind: "tool", action: "notes.delete.v1", title: "Delete", status: "ok", startedAt: 31, input: { id: "n_gone1" } } as Steps[number]] });
    expect(rows(foundEntries(conv, trash, [r1n, kn, trash]))).toEqual([]);
  });

  it("follows a rename a sub-agent made, and one the lead made after its sub-agent wrote the file", () => {
    const kr = sub("kr", "r3", 32, { files: [wrote("src/queue.ts", 33)], steps: [renamed("src/queue.ts", "src/ring.ts", 34)] });
    const lead = run("r3", 30, { steps: [delegate("kr", 32)] });
    expect(rows(foundEntries(conv, lead, [lead, kr]))).toEqual([["found:kr:f0", "ring.ts"]]);
    expect(foundFileOf("found:kr:f0", [conv], { r3: lead, kr })?.path).toBe("src/ring.ts");
    const later = run("r3", 30, { steps: [delegate("k1", 32), renamed("src/queue.ts", "src/buffer.ts", 50)] });
    expect(foundFileOf("found:k1:f0", [conv], { r3: later, k1 })?.path).toBe("src/buffer.ts");
    // A sub-agent's rename moves a file the lead wrote before it.
    const own = run("r3", 30, { files: [wrote("src/queue.ts", 31)], steps: [delegate("kr2", 32)] });
    const kr2 = sub("kr2", "r3", 32, { steps: [renamed("src/queue.ts", "src/ring.ts", 34)] });
    expect(rows(foundEntries(conv, own, [own, kr2]))).toEqual([["found:r3:f0", "ring.ts"]]);
    // A rename by a sub-agent that may not share takes the row away instead of naming it anew.
    const hid = { ...kr2, context: { incognito: true } } as FoundRun;
    expect(rows(foundEntries(conv, own, [own, hid]))).toEqual([]);
  });

  it("reads nothing from a bot, a worktree of its own, a step only simulated, a private sub-agent or another chat's", () => {
    const leadWith = (over: Record<string, unknown>) => run("r3", 30, { steps: [delegate("k1", 31, over)] });
    expect(rows(foundEntries(conv, leadWith({ subBotId: "bot_1" }), [k1]))).toEqual([]);
    expect(rows(foundEntries(conv, leadWith({ input: { task: "x", isolation: "worktree" } }), [k1]))).toEqual([]);
    expect(rows(foundEntries(conv, leadWith({ simulated: true }), [k1]))).toEqual([]);
    expect(rows(foundEntries(conv, leadWith({ virtual: "handoff" }), [k1]))).toEqual([]);
    expect(rows(foundEntries(conv, leadWith({}), [k1]))).toHaveLength(2);
    // The sub-agent must name the lead and the chat back.
    expect(rows(foundEntries(conv, leadWith({}), [{ ...k1, parentRunId: "r2" }]))).toEqual([]);
    expect(rows(foundEntries(conv, leadWith({}), [{ ...k1, rootConversationId: "c2" }]))).toEqual([]);
    expect(rows(foundEntries(conv, leadWith({}), [{ ...k1, parentRunId: undefined }]))).toEqual([]);
    // Incognito or walled in a Room: nothing of it, nor of the sub-agents under it.
    for (const context of [{ incognito: true }, { room: "rm_birch", roomName: "Client Birch" }]) {
      expect(rows(foundEntries(conv, leadWith({}), [{ ...k1, context } as FoundRun]))).toEqual([]);
      const mid = sub("km", "r3", 32, { context, steps: [delegate("kz", 33)] } as Partial<FoundRun>);
      const kz = sub("kz", "km", 34, { files: [wrote("z.ts", 35)] });
      expect(rows(foundEntries(conv, run("r3", 30, { steps: [delegate("km", 31)] }), [mid, kz]))).toEqual([]);
    }
    // A lead that may not share lists nothing, its sub-agents included.
    expect(foundEntries(conv, { ...r3, context: { incognito: true } } as FoundRun, [k1])).toEqual([]);
    expect(foundFileOf("found:k1:f0", [conv], { r3: { ...r3, context: { incognito: true } } as FoundRun, k1 })).toBeUndefined();
  });

  it("keeps each chat's sub-agents apart in the whole list", () => {
    const c2 = { id: "c2", title: "Other", updatedAt: 20, lastRunId: "q1", lastStatus: "done" as const };
    const q1 = run("q1", 20, { conversationId: "c2", steps: [delegate("k1", 21)] });
    const chats = [{ id: "c1", kind: "chat" as const, title: "Queues" }, { id: "c2", kind: "chat" as const, title: "Other" }];
    const e = withFound(chats, [conv, c2] as never, { r3, k1, q1 });
    expect(e.map((x) => x.id)).toEqual(["c1", "found:k1:f0", "found:k1:f1", "found:r3:p0", "c2"]);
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

  it("opens a sub-agent's file and note from their rows' actions, and the chat (not the sub-task) on a press of the row", async () => {
    const h = harness({ convs: [conv], runs: { r3, k1 } });
    expect(h.sets[0]?.map((x) => x.id)).toEqual(["c1", "found:k1:f0", "found:k1:f1", "found:r3:p0"]);
    expect(JSON.stringify(h.sets)).not.toMatch(/src\/queue|n_plan1|task_k1/);
    expect(await h.handlers.action?.({ id: "found:k1:f0", action: FOUND_OPEN_FILE })).toEqual({ done: true });
    expect(await h.handlers.action?.({ id: "found:k1:f1", action: FOUND_OPEN_NOTE })).toEqual({ done: true });
    expect(h.views).toEqual([
      { app: EDITOR, view: "main", params: { path: "src/queue.ts", kinFrom: "c1" } },
      { app: NOTES, view: "main", params: { noteId: "n_plan1" } },
    ]);
    expect(await h.handlers.activate?.({ id: "found:k1:f0" })).toEqual({ opened: true });
    expect(h.opened).toEqual(["c1"]);
    h.stop();
  });
});
