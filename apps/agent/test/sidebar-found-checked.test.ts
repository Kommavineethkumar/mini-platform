// Kin, round two hundred and forty-three: a found file deleted before any press stops being offered. As Kin is about to offer a
// chat's found files (a pulled thread, a found row's menu, the palette), the shell asks the Agent quietly, by the rows' ids only
// (`sidebar.action` `kin:there` with `ids`), whether those files are still there. The Agent checks each with the host check a
// press already makes (`host.fs` `stat`), marks a file the host says plainly is gone, and publishes the row again without
// Open in the Editor; a marked file the host says is there again is offered again. On any doubt nothing changes, and no path
// ever leaves the Agent.
import { checkEntryKin } from "@mini/types";
import { afterEach, describe, expect, it, vi } from "vitest";
import { FOUND_CHECK_FILES, FOUND_OPEN_FILE, MAX_FOUND_CHECK, checkFoundFiles, fileState, publishSidebar, type FoundGone, type FoundRun } from "../src/ui/sidebar";

const conv = { id: "c1", title: "Queues", updatedAt: 10, lastRunId: "r1", lastStatus: "done" as const };
const files = [
  { action: "editor.write.v1", app: "dev.mini.editor", path: "src/queue.ts", existed: false, at: 3 },
  { action: "editor.write.v1", app: "dev.mini.editor", path: "src/ring.ts", existed: true, at: 4 },
];
const run = (over: Partial<FoundRun> = {}): FoundRun => ({
  id: "r1", conversationId: "c1", startedAt: 1, endedAt: 5, steps: [], sources: [], files, ...over,
});
const OPEN_FILE = [{ id: FOUND_OPEN_FILE, label: "Open in the Editor" }];

type Stat = (id: string, op: string, args: { path: string }) => Promise<unknown>;

/** The Agent's sidebar with a host that answers `stat` from `there` (paths that exist). */
const harness = (opts: { there?: Set<string>; cap?: Stat | null; taken?: boolean; runs?: Record<string, FoundRun> } = {}) => {
  const handlers: Record<string, (e: Record<string, unknown>) => Promise<unknown>> = {};
  const views: unknown[] = [];
  const sets: { id: string; actions?: unknown }[][] = [];
  const asked: unknown[][] = [];
  const there = opts.there ?? new Set<string>();
  const cap: Stat = opts.cap ?? (async (id, op, args) => { asked.push([id, op, args]); return there.has(args.path) ? { exists: true, kind: "file" } : { exists: false }; });
  const mini = {
    context: { workspace: "w1" },
    ...(opts.cap === null ? {} : { cap }),
    sidebar: {
      set: async (entries: { id: string }[]) => { sets.push(entries); },
      upsert: async (entries: { id: string }[]) => { sets.push(entries); },
      on: (name: string, h: (e: Record<string, unknown>) => Promise<unknown>) => { handlers[name] = h; return () => {}; },
    },
    ui: { openView: (v: unknown) => { views.push(v); } },
  };
  let listener = () => {};
  const state = { convs: [conv], runs: opts.runs ?? { r1: run() } };
  const c = {
    mini, state, runningConversations: () => new Set(), open: async () => {},
    subscribe: (fn: () => void) => { listener = fn; return () => {}; },
    folderTaken: () => !!opts.taken,
  };
  const stop = publishSidebar(mini as never, c as never);
  const row = (id: string) => [...sets].reverse().flat().find((e) => e.id === id);
  const check = (ids: unknown) => handlers.action?.({ id: "found:r1:f0", action: FOUND_CHECK_FILES, ids });
  return { handlers, views, sets, asked, there, state, stop, row, check, changed: () => listener() };
};

afterEach(() => { vi.useRealTimers(); });

describe("the shell's question: are a chat's found files still there", () => {
  it("answers the gone rows by id only and publishes them again without Open in the Editor, before any press", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const h = harness({ there: new Set(["src/ring.ts"]) });
    expect(h.row("found:r1:f0")?.actions).toEqual(OPEN_FILE);
    const answer = await h.check(["found:r1:f0", "found:r1:f1"]);
    expect(answer).toEqual({ done: true, gone: ["found:r1:f0"] });
    expect(JSON.stringify(answer)).not.toContain("src/");
    expect(h.asked).toEqual([["host.fs", "stat", { path: "src/queue.ts" }], ["host.fs", "stat", { path: "src/ring.ts" }]]);
    await vi.advanceTimersByTimeAsync(20);
    expect(h.row("found:r1:f0")).toBeDefined();
    expect(h.row("found:r1:f0")?.actions).toBeUndefined();
    expect(h.row("found:r1:f1")?.actions).toEqual(OPEN_FILE);
    expect(h.views).toEqual([]);
    expect(JSON.stringify(h.sets)).not.toContain("src/");
    for (const s of h.sets) for (const e of s) expect(checkEntryKin(e as never).ok).toBe(true);
    // A press after the check finds it gone again, and opens nothing.
    expect(await h.handlers.action?.({ id: "found:r1:f0", action: FOUND_OPEN_FILE })).toEqual({ done: false, gone: true });
    h.stop();
  });

  it("offers a file again once the host says it is back, and leaves rows alone when all are there", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const h = harness({ there: new Set(["src/ring.ts"]) });
    await h.check(["found:r1:f0"]);
    await vi.advanceTimersByTimeAsync(20);
    expect(h.row("found:r1:f0")?.actions).toBeUndefined();
    const before = h.sets.length;
    h.there.add("src/queue.ts");
    expect(await h.check(["found:r1:f0"])).toEqual({ done: true, gone: [] });
    await vi.advanceTimersByTimeAsync(20);
    expect(h.row("found:r1:f0")?.actions).toEqual(OPEN_FILE);
    expect(h.sets.length).toBe(before + 1);
    // Everything there and nothing marked: nothing published again.
    expect(await h.check(["found:r1:f0", "found:r1:f1"])).toEqual({ done: true, gone: [] });
    await vi.advanceTimersByTimeAsync(20);
    expect(h.sets.length).toBe(before + 1);
    h.stop();
  });

  it("changes nothing on any doubt: no check here, the folder taken back, a refusal, no answer in time, an odd answer", async () => {
    const noCap = harness({ cap: null });
    expect(await noCap.check(["found:r1:f0"])).toEqual({ done: true, gone: [] });
    noCap.stop();

    const taken = harness({ taken: true });
    expect(await taken.check(["found:r1:f0"])).toEqual({ done: true, gone: [] });
    expect(taken.asked).toEqual([]);
    taken.stop();

    const refused = harness({ cap: async () => { throw new Error("no"); } });
    expect(await refused.check(["found:r1:f0"])).toEqual({ done: true, gone: [] });
    refused.stop();

    const odd = harness({ cap: async () => ({ kind: "file" }) });
    expect(await odd.check(["found:r1:f0"])).toEqual({ done: true, gone: [] });
    odd.stop();

    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const slow = harness({ cap: () => new Promise(() => {}) });
    const asked = slow.check(["found:r1:f0"]);
    await vi.advanceTimersByTimeAsync(1_600);
    expect(await asked).toEqual({ done: true, gone: [] });
    expect(slow.row("found:r1:f0")?.actions).toEqual(OPEN_FILE);
    slow.stop();
  });

  it("asks nothing for rows that name no file: a note, a page, a row no longer listed, a chat, odd ids or no ids", async () => {
    const h = harness({ runs: { r1: run({ files: [...files, { action: "notes.create.v1", app: "dev.mini.notes", id: "n_ab", title: "Plan", existed: false, at: 4 }], sources: [{ url: "https://example.com/q" }] }) } });
    expect(await h.check(["found:r1:f2", "found:r1:p0", "found:r1:f9", "c1", 7, null, "found:x"])).toEqual({ done: true, gone: [] });
    expect(await h.check(undefined)).toEqual({ done: true, gone: [] });
    expect(await h.check("found:r1:f0")).toEqual({ done: true, gone: [] });
    expect(h.asked).toEqual([]);
    h.stop();
  });

  it("asks once per path, and at most MAX_FOUND_CHECK rows", async () => {
    const many = Array.from({ length: 20 }, (_, i) => ({ action: "editor.write.v1", app: "dev.mini.editor", path: `src/f${i}.ts`, existed: true, at: 3 }));
    const c = { mini: { context: { workspace: "w1" }, cap: async (_: string, __: string, a: { path: string }) => { seen.push(a.path); return { exists: false }; } }, state: { convs: [conv], runs: { r1: run({ files: many }) } } };
    const seen: string[] = [];
    // foundSpots lists at most 3 rows for a chat, so only those can be read back.
    const ids = Array.from({ length: 20 }, (_, i) => `found:r1:f${i}`);
    const gone: FoundGone = new Map();
    const out = await checkFoundFiles(c as never, [...ids, ...ids], gone, () => 50);
    expect(seen.length).toBe(new Set(seen).size);
    expect(seen.length).toBeLessThanOrEqual(MAX_FOUND_CHECK);
    expect(out.gone.length).toBe(seen.length);
    expect([...gone.values()].every((at) => at === 50)).toBe(true);
  });

  it("marks nothing when the row stopped naming that file while the host answered", async () => {
    const gone: FoundGone = new Map();
    const state = { convs: [conv] as unknown[], runs: { r1: run() } };
    const c = { mini: { context: { workspace: "w1" }, cap: async () => { state.convs = [{ ...conv, archived: true }]; return { exists: false }; } }, state };
    expect(await checkFoundFiles(c as never, ["found:r1:f0"], gone, () => 50)).toEqual({ gone: [], changed: false });
    expect(gone.size).toBe(0);
  });

  it("a mark it makes lapses as the press's does, once a run does anything after it", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const h = harness();
    await h.check(["found:r1:f0"]);
    await vi.advanceTimersByTimeAsync(20);
    expect(h.row("found:r1:f0")?.actions).toBeUndefined();
    h.state.runs = { ...h.state.runs, r2: run({ id: "r2", files: [], startedAt: Date.now() + 1000, endedAt: Date.now() + 2000 }) };
    h.changed();
    await vi.advanceTimersByTimeAsync(20);
    expect(h.row("found:r1:f0")?.actions).toEqual(OPEN_FILE);
    h.stop();
  });

  it("fileState tells gone, there and doubt apart", async () => {
    const at = (v: unknown) => ({ mini: { context: { workspace: "w1" }, cap: async () => v } });
    expect(await fileState(at({ exists: false }), "a.ts")).toBe("gone");
    expect(await fileState(at({ exists: true }), "a.ts")).toBe("there");
    expect(await fileState(at({ kind: "file" }), "a.ts")).toBeNull();
    expect(await fileState(at(null), "a.ts")).toBeNull();
    expect(await fileState(at({ exists: false }), `${"$"}{home}/a.ts`)).toBeNull();
    const ctx = { workspace: "w1" };
    expect(await fileState({ mini: { context: ctx, cap: async () => { ctx.workspace = "w2"; return { exists: true }; } } }, "a.ts")).toBeNull();
  });
});
