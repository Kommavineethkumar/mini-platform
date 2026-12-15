// Kin, round two hundred and thirty-one: a found file that is no longer in the workspace. On the person's press of "Open … in
// the Editor" the Agent asks the host whether the file is there (`host.fs` `stat`, the read-only check its manifest already
// declares); when the host says plainly it is not, nothing opens, the answer says `gone` (never the path), and the row is
// published again without the action. On any doubt the Editor opens as before.
import { checkEntryKin } from "@mini/types";
import { afterEach, describe, expect, it, vi } from "vitest";
import { FOUND_OPEN_FILE, fileGone, foundEntries, goneHeld, openFoundFile, publishSidebar, withFound, type FoundGone, type FoundRun } from "../src/ui/sidebar";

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

/** The Agent's sidebar with a host that answers `stat` from `there` (paths that exist), and a clock. */
const harness = (opts: { there?: Set<string>; cap?: Stat | null; taken?: boolean; runs?: Record<string, FoundRun> } = {}) => {
  const handlers: Record<string, (e: { id: string; action?: string }) => Promise<unknown>> = {};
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
      on: (name: string, h: (e: { id: string; action?: string }) => Promise<unknown>) => { handlers[name] = h; return () => {}; },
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
  return { handlers, views, sets, asked, there, state, stop, row, changed: () => listener() };
};

afterEach(() => { vi.useRealTimers(); });

describe("a found file that is no longer in the workspace", () => {
  it("says gone and opens nothing when the host says the file is not there, with no path in the answer", async () => {
    const h = harness({ there: new Set(["src/ring.ts"]) });
    const answer = await h.handlers.action?.({ id: "found:r1:f0", action: FOUND_OPEN_FILE });
    expect(answer).toEqual({ done: false, gone: true });
    expect(JSON.stringify(answer)).not.toContain("queue");
    expect(h.views).toEqual([]);
    expect(h.asked).toEqual([["host.fs", "stat", { path: "src/queue.ts" }]]);
    h.stop();
  });

  it("opens the Editor as before when the file is there", async () => {
    const h = harness({ there: new Set(["src/ring.ts"]) });
    expect(await h.handlers.action?.({ id: "found:r1:f1", action: FOUND_OPEN_FILE })).toEqual({ done: true });
    expect(h.views).toEqual([{ app: "dev.mini.editor", view: "main", params: { path: "src/ring.ts", kinFrom: "c1" } }]);
    h.stop();
  });

  it("publishes the row again without the action once the press found the file gone, and keeps the row", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const h = harness({ there: new Set(["src/ring.ts"]) });
    expect(h.row("found:r1:f0")?.actions).toEqual(OPEN_FILE);
    await h.handlers.action?.({ id: "found:r1:f0", action: FOUND_OPEN_FILE });
    await vi.advanceTimersByTimeAsync(20);
    const after = h.row("found:r1:f0");
    expect(after).toBeDefined();
    expect(after?.actions).toBeUndefined();
    expect(h.row("found:r1:f1")?.actions).toEqual(OPEN_FILE);
    expect(JSON.stringify(h.sets)).not.toContain("src/");
    for (const s of h.sets) for (const e of s) expect(checkEntryKin(e as never).ok).toBe(true);
    h.stop();
  });

  it("offers it again once a run does anything after the press, and the next press opens the file when it is back", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const h = harness();
    await h.handlers.action?.({ id: "found:r1:f0", action: FOUND_OPEN_FILE });
    await vi.advanceTimersByTimeAsync(20);
    expect(h.row("found:r1:f0")?.actions).toBeUndefined();
    // A newer run in the chat (it may have written the file again).
    h.state.runs = { ...h.state.runs, r2: { ...run({ id: "r2", files: [], startedAt: Date.now() + 1000, endedAt: Date.now() + 2000 }) } };
    h.changed();
    await vi.advanceTimersByTimeAsync(20);
    expect(h.row("found:r1:f0")?.actions).toEqual(OPEN_FILE);
    h.there.add("src/queue.ts");
    expect(await h.handlers.action?.({ id: "found:r1:f0", action: FOUND_OPEN_FILE })).toEqual({ done: true });
    h.stop();
  });

  it("opens as before on any doubt: no check here, the folder taken back, a refusal, no answer in time, an odd answer", async () => {
    const noCap = harness({ cap: null });
    expect(await noCap.handlers.action?.({ id: "found:r1:f0", action: FOUND_OPEN_FILE })).toEqual({ done: true });
    noCap.stop();

    const taken = harness({ taken: true });
    expect(await taken.handlers.action?.({ id: "found:r1:f0", action: FOUND_OPEN_FILE })).toEqual({ done: true });
    expect(taken.asked).toEqual([]);
    taken.stop();

    const refused = harness({ cap: async () => { throw Object.assign(new Error("no"), { code: "capability_not_granted" }); } });
    expect(await refused.handlers.action?.({ id: "found:r1:f0", action: FOUND_OPEN_FILE })).toEqual({ done: true });
    refused.stop();

    const odd = harness({ cap: async () => ({ kind: "file" }) });
    expect(await odd.handlers.action?.({ id: "found:r1:f0", action: FOUND_OPEN_FILE })).toEqual({ done: true });
    odd.stop();

    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const slow = harness({ cap: () => new Promise(() => {}) });
    const pressed = slow.handlers.action?.({ id: "found:r1:f0", action: FOUND_OPEN_FILE });
    await vi.advanceTimersByTimeAsync(1_600);
    expect(await pressed).toEqual({ done: true });
    slow.stop();
  });

  it("asks nothing for a row no longer listed, a note, a page or another action", async () => {
    const h = harness({ runs: { r1: run({ files: [...files, { action: "notes.create.v1", app: "dev.mini.notes", id: "n_ab", title: "Plan", existed: false, at: 4 }], sources: [{ url: "https://example.com/q" }] }) } });
    expect(await h.handlers.action?.({ id: "found:r1:f2", action: FOUND_OPEN_FILE })).toEqual({ done: false });
    expect(await h.handlers.action?.({ id: "found:r1:p0", action: FOUND_OPEN_FILE })).toEqual({ done: false });
    expect(await h.handlers.action?.({ id: "found:r1:f9", action: FOUND_OPEN_FILE })).toEqual({ done: false });
    expect(await h.handlers.action?.({ id: "found:r1:f0", action: "pin" })).toEqual({ done: false });
    expect(h.asked).toEqual([]);
    h.stop();
  });

  it("opens nothing when the row stopped naming that file while the host answered", async () => {
    let state: { convs: unknown[] } | undefined;
    const h = harness({ cap: async () => { if (state) state.convs = [{ ...conv, archived: true }]; return { exists: true }; } });
    state = h.state as never;
    expect(await h.handlers.action?.({ id: "found:r1:f0", action: FOUND_OPEN_FILE })).toEqual({ done: false });
    expect(h.views).toEqual([]);
    h.stop();
  });
});

describe("the marks a press keeps (pure)", () => {
  it("drops the action only for a marked path, and keeps the row and its link", () => {
    const e = foundEntries(conv, run(), [], new Set(["src/queue.ts"]));
    expect(e.map((x) => [x.id, x.actions ?? null, x.from])).toEqual([
      ["found:r1:f0", null, [{ rel: "made", id: "c1" }]],
      ["found:r1:f1", OPEN_FILE, [{ rel: "found", id: "c1" }]],
    ]);
    expect(foundEntries(conv, run()).map((x) => x.actions ?? null)).toEqual([OPEN_FILE, OPEN_FILE]);
  });

  it("holds a mark only while no run held here did anything after it", () => {
    const gone: FoundGone = new Map([["src/queue.ts", 100]]);
    expect([...goneHeld(gone, { r1: run() })]).toEqual(["src/queue.ts"]);
    expect([...goneHeld(gone, { r1: run({ endedAt: 101 }) })]).toEqual([]);
    expect([...goneHeld(gone, { r1: run({ files: [{ ...files[0], at: 150 }] }) })]).toEqual([]);
    expect([...goneHeld(gone, { r1: run({ steps: [{ id: "s", kind: "tool", action: "files.rename.v1", title: "Rename", status: "ok", startedAt: 90, endedAt: 120 }] as never }) })]).toEqual([]);
    expect([...goneHeld(new Map(), { r1: run() })]).toEqual([]);
    expect([...goneHeld(undefined, { r1: run() })]).toEqual([]);
  });

  it("withFound passes the marks that hold to each chat's rows", () => {
    const rows = withFound([{ id: "c1", kind: "chat", title: "Queues" }], [conv as never], { r1: run() }, new Map([["src/queue.ts", 100]]));
    expect(rows.map((x) => [x.id, x.actions ?? null])).toEqual([["c1", null], ["found:r1:f0", null], ["found:r1:f1", OPEN_FILE]]);
  });

  it("openFoundFile marks and clears the path by the host's answer", async () => {
    const gone: FoundGone = new Map();
    let there = false;
    const c = { mini: { context: { workspace: "w1" }, cap: async () => ({ exists: there }), ui: { openView: () => {} } }, state: { convs: [conv], runs: { r1: run() } } };
    expect(await openFoundFile(c as never, "found:r1:f0", gone, () => 42)).toEqual({ done: false, gone: true });
    expect([...gone]).toEqual([["src/queue.ts", 42]]);
    there = true;
    expect(await openFoundFile(c as never, "found:r1:f0", gone, () => 43)).toEqual({ done: true });
    expect(gone.size).toBe(0);
  });

  it("fileGone is false for a path with a placeholder and when the workspace changed meanwhile", async () => {
    const ctx = { workspace: "w1" };
    const mini = { context: ctx, cap: async () => { ctx.workspace = "w2"; return { exists: false }; } };
    expect(await fileGone({ mini }, "src/queue.ts")).toBe(false);
    const asked: unknown[] = [];
    expect(await fileGone({ mini: { context: { workspace: "w1" }, cap: async (...a: unknown[]) => { asked.push(a); return { exists: false }; } } }, `\${home}/x`)).toBe(false);
    expect(asked).toEqual([]);
    expect(await fileGone({ mini: { context: { workspace: "w1" }, cap: async () => ({ exists: false }) } }, "src/queue.ts")).toBe(true);
  });
});
