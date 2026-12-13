// Kin, round two hundred and thirteen: a note a chat's older run made or changed in Notes stays listed under the chat after
// a later run, and opens in Notes from its row, by the action's id only. Only runs this view holds; never a note's id out.
import { checkEntryKin } from "@mini/types";
import { describe, expect, it } from "vitest";
import { chatEntries, FOUND_OPEN_FILE, FOUND_OPEN_NOTE, foundEntries, foundNoteOf, publishSidebar, withFound, type FoundRun } from "../src/ui/sidebar";

const conv = { id: "c1", title: "Queues", updatedAt: 30, lastRunId: "r3", lastStatus: "done" as const };
const NOTES = "dev.mini.notes";
const run = (id: string, startedAt: number, over: Partial<FoundRun> = {}): FoundRun => ({
  id, conversationId: "c1", startedAt, endedAt: startedAt + 1, steps: [], sources: [], files: [], ...over,
});
let n = 0;
const step = (action: string, id: string, over: Record<string, unknown> = {}) => ({
  id: `s${n++}`, kind: "tool" as const, action, title: action, status: "ok" as const, startedAt: 1,
  input: { id, text: "Weekly review\nnumbers" }, output: { note: { id, title: "Weekly review" } }, ...over,
});
const made = (id: string, title: string) => ({ action: "notes.create.v1", app: NOTES, id, title, existed: false, at: 1 });
const pages = [{ url: "https://lwn.net/a?x=1", title: "Ring buffers" }, { url: "https://example.com/b" }];

// The first run made a note and changed another; the newest only looked things up.
const r1 = run("r1", 10, { files: [made("n_plan1", "Queue plan")], steps: [step("notes.update.v1", "n_week1")] as never });
const r3 = run("r3", 30, { sources: pages });

describe("notes a chat's older runs made or changed (Kin, round two hundred and thirteen)", () => {
  it("lists them after a later run, after its files and notes and before its pages, each from its own run", () => {
    const e = foundEntries(conv, r3, [r1, r3]);
    expect(e.map((x) => [x.id, x.title, x.subtitle, x.actions ?? null, x.from, x.lastActiveAt])).toEqual([
      ["found:r1:f0", "Queue plan", "Made in Queues", [{ id: FOUND_OPEN_NOTE, label: "Open in Notes" }], [{ rel: "made", id: "c1" }], 11],
      ["found:r1:u0", "Weekly review", "Found in Queues", [{ id: FOUND_OPEN_NOTE, label: "Open in Notes" }], [{ rel: "found", id: "c1" }], 11],
      ["found:r3:p0", "Ring buffers", "Found in Queues", null, [{ rel: "found", id: "c1" }], 31],
    ]);
    expect(JSON.stringify(e)).not.toMatch(/n_plan1|n_week1/);
    for (const x of e) expect(checkEntryKin(x)).toEqual({ ok: true, from: x.from });
    // Without the older runs, the newest run's rows are as before.
    expect(foundEntries(conv, r3).map((x) => x.id)).toEqual(["found:r3:p0", "found:r3:p1"]);
    // The newest run's own files and notes come first, and the three-row cut still holds.
    const busy = run("r3", 30, { files: [{ action: "editor.write.v1", app: "dev.mini.editor", path: "/w/q.ts", existed: false, at: 1 }], steps: [step("notes.update.v1", "n_other1", { output: { note: { id: "n_other1", title: "Other" } } })] as never, sources: pages });
    expect(foundEntries(conv, busy, [r1, busy]).map((x) => [x.id, x.actions?.[0]?.id ?? null])).toEqual([
      ["found:r3:f0", FOUND_OPEN_FILE], ["found:r3:u0", FOUND_OPEN_NOTE], ["found:r1:f0", FOUND_OPEN_NOTE],
    ]);
  });

  it("names each note once, by the newest run that made or changed it, newest run first", () => {
    const again = run("r3", 30, { steps: [step("notes.update.v1", "n_week1", { output: { note: { id: "n_week1", title: "Weekly review v3" } } })] as never });
    // The newest run changed the same note: its own row, not the older one.
    expect(foundEntries(conv, again, [r1, again]).map((x) => [x.id, x.title])).toEqual([["found:r3:u0", "Weekly review v3"], ["found:r1:f0", "Queue plan"]]);
    // A middle run changed the plan: it names it; the first run still names the weekly review.
    const r2 = run("r2", 20, { steps: [step("notes.update.v1", "n_plan1", { output: { note: { id: "n_plan1", title: "Queue plan v2" } } })] as never });
    expect(foundEntries(conv, r3, [r3, r1, r2]).map((x) => [x.id, x.title])).toEqual([["found:r2:u0", "Queue plan v2"], ["found:r1:u0", "Weekly review"], ["found:r3:p0", "Ring buffers"]]);
  });

  it("leaves out a note a later step moved to Trash, until a later step restored it", () => {
    const trashed = run("r3", 30, { steps: [step("notes.delete.v1", "n_plan1", { output: { deleted: true } })] as never, sources: pages });
    expect(foundEntries(conv, trashed, [r1, trashed]).map((x) => x.id)).toEqual(["found:r1:u0", "found:r3:p0", "found:r3:p1"]);
    const back = run("r3", 30, { steps: [step("notes.delete.v1", "n_plan1"), step("notes.restore.v1", "n_plan1")] as never });
    expect(foundEntries(conv, back, [r1, back]).map((x) => x.id)).toEqual(["found:r1:f0", "found:r1:u0"]);
    // The run itself trashed it after making it.
    const self = run("r1", 10, { files: [made("n_plan1", "Queue plan")], steps: [step("notes.delete.v1", "n_plan1")] as never });
    expect(foundEntries(conv, r3, [self, r3]).map((x) => x.id)).toEqual(["found:r3:p0", "found:r3:p1"]);
    // A delete that failed or was only simulated changes nothing.
    const tried = run("r3", 30, { steps: [step("notes.delete.v1", "n_plan1", { status: "error" }), step("notes.delete.v1", "n_week1", { simulated: true })] as never });
    expect(foundEntries(conv, tried, [r1, tried]).map((x) => x.id)).toEqual(["found:r1:f0", "found:r1:u0"]);
  });

  it("carries nothing from an older run that may not share, nor when the newest run may not or is not held", () => {
    const quiet = { ...r1, context: { incognito: true } } as FoundRun;
    expect(foundEntries(conv, r3, [quiet, r3]).map((x) => x.id)).toEqual(["found:r3:p0", "found:r3:p1"]);
    expect(foundEntries(conv, { ...r3, context: { incognito: true } } as FoundRun, [r1])).toEqual([]);
    expect(foundEntries(conv, undefined, [r1])).toEqual([]);
    // Another chat's run and a note with no title are not carried. (Round two hundred and sixteen: an older run's file now
    // is, after the newest run's own files and notes; its pages, the same as the newest run's, are named by the newest run.)
    const other = run("r9", 25, { conversationId: "c2", files: [made("n_far1", "Elsewhere")] });
    const filed = run("r2", 20, { files: [{ action: "editor.write.v1", app: "dev.mini.editor", path: "/w/old.ts", existed: false, at: 1 }, made("n_blank1", " ")], sources: pages });
    expect(foundEntries(conv, r3, [other, filed, r3]).map((x) => x.id)).toEqual(["found:r2:f0", "found:r3:p0", "found:r3:p1"]);
  });

  it("publishes them with the chat's own runs only, through withFound", () => {
    const convs = [conv, { id: "c2", title: "Flights", updatedAt: 20, lastRunId: "r8", lastStatus: "done" as const }];
    const runs = { r1, r3, r8: run("r8", 15, { conversationId: "c2" }), r7: run("r7", 5, { conversationId: "c2", files: [made("n_fly1", "Flight plan")] }) };
    const e = withFound(chatEntries(convs as never), convs as never, runs);
    expect(e.map((x) => x.id)).toEqual(["c1", "found:r1:f0", "found:r1:u0", "found:r3:p0", "c2", "found:r7:f0"]);
    expect(e.find((x) => x.id === "found:r7:f0")?.parentId).toBe("c2");
  });

  it("reads an older run's note back only while its chat still lists that row", () => {
    const runs = { r1, r3 };
    expect(foundNoteOf("found:r1:f0", [conv], runs)).toEqual({ note: "n_plan1", chat: "c1" });
    expect(foundNoteOf("found:r1:u0", [conv], runs)).toEqual({ note: "n_week1", chat: "c1" });
    expect(foundNoteOf("found:r1:u1", [conv], runs)).toBeUndefined();
    expect(foundNoteOf("found:r3:p0", [conv], runs)).toBeUndefined(); // a page
    expect(foundNoteOf("found:r1:f0", [{ ...conv, archived: true }], runs)).toBeUndefined();
    expect(foundNoteOf("found:r1:f0", [{ ...conv, lastRunId: "r4" }], runs)).toBeUndefined(); // the newest run is not held
    // Cut by a newest run that fills the three rows itself.
    const full = run("r3", 30, { files: [made("n_a1", "A"), made("n_b1", "B"), made("n_c1", "C")] });
    expect(foundNoteOf("found:r1:f0", [conv], { r1, r3: full })).toBeUndefined();
    // Trashed since.
    const trashed = run("r3", 30, { steps: [step("notes.delete.v1", "n_week1")] as never });
    expect(foundNoteOf("found:r1:u0", [conv], { r1, r3: trashed })).toBeUndefined();
    expect(foundNoteOf("found:r1:f0", [conv], { r1, r3: trashed })).toEqual({ note: "n_plan1", chat: "c1" });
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

  it("opens an older run's note in Notes on the row's action, and opens the chat on a press of the row", async () => {
    const h = harness({ convs: [conv], runs: { r1, r3 } });
    expect(h.sets[0]?.map((x) => x.id)).toEqual(["c1", "found:r1:f0", "found:r1:u0", "found:r3:p0"]);
    expect(JSON.stringify(h.sets)).not.toMatch(/n_plan1|n_week1/);
    expect(await h.handlers.action?.({ id: "found:r1:u0", action: FOUND_OPEN_NOTE })).toEqual({ done: true });
    expect(h.views).toEqual([{ app: NOTES, view: "main", params: { noteId: "n_week1" } }]);
    expect(await h.handlers.action?.({ id: "found:r1:u0", action: FOUND_OPEN_FILE })).toEqual({ done: false });
    expect(await h.handlers.activate?.({ id: "found:r1:f0" })).toEqual({ opened: true });
    expect(h.opened).toEqual(["c1"]);
    h.stop();
    // Not when the chat's newest run is not held here.
    const g = harness({ convs: [{ ...conv, lastRunId: "r4" }], runs: { r1, r3 } });
    expect(await g.handlers.action?.({ id: "found:r1:f0", action: FOUND_OPEN_NOTE })).toEqual({ done: false });
    expect(g.views).toEqual([]);
    g.stop();
  });
});
