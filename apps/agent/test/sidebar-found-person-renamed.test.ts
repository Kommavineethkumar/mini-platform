// Kin, round two hundred and thirty-seven: a file a chat's run wrote that the person then renamed in Files is listed under the
// chat by its name now, and opens there in the Editor. Mini's window tells the Agent each rename it heard for Kin
// (`command labs.kin.moved {workspace, from, path, at}`); the Agent keeps them in memory only and follows them as it follows
// its own runs' renames. Never a path out.
import { checkEntryKin } from "@mini/types";
import { describe, expect, it } from "vitest";
import { KIN_MOVED_COMMAND, KinMovesHeard, MAX_KIN_MOVED, kinMovedOf, watchKinMoved, type HeardMove } from "../src/ui/kinMovedHeard";
import { FOUND_OPEN_FILE, foundEntries, foundFileOf, goneHeld, publishSidebar, withFound, type FoundRun } from "../src/ui/sidebar";

const conv = { id: "c1", title: "Queues", updatedAt: 30, lastRunId: "r3", lastStatus: "done" as const };
const EDITOR = "dev.mini.editor";
const run = (id: string, startedAt: number, over: Partial<FoundRun> = {}): FoundRun => ({
  id, conversationId: "c1", startedAt, endedAt: startedAt + 1, steps: [], sources: [], files: [], ...over,
});
const wrote = (path: string, at = 11, existed = false) => ({ action: "editor.write.v1", app: EDITOR, path, title: path.split("/").pop(), existed, at });
type Steps = FoundRun["steps"];
const renamed = (from: string, to: string, startedAt: number): Steps[number] =>
  ({ id: `s${startedAt}`, kind: "tool", action: "files.rename.v1", title: "Rename", status: "ok", startedAt, output: { path: to, from } }) as Steps[number];
const person = (from: string, to: string, at: number): HeardMove => ({ from, to, at });
const OPEN_FILE = [{ id: FOUND_OPEN_FILE, label: "Open in the Editor" }];
const rows = (e: ReturnType<typeof foundEntries>) => e.map((x) => [x.id, x.title]);

const r1 = run("r1", 10, { files: [wrote("src/queue.ts")] });
const r3 = run("r3", 30);

describe("the command Mini's window sends (Kin, round two hundred and thirty-seven)", () => {
  it("reads only two different workspace paths, a workspace and a time", () => {
    expect(kinMovedOf({ workspace: "w1", from: "src/queue.ts", path: "src/ring.ts", at: 40, extra: "x" })).toEqual({ workspace: "w1", from: "src/queue.ts", to: "src/ring.ts", at: 40 });
    for (const bad of [
      null, [], "x",
      { workspace: "w1", from: "src/a.ts", path: "src/a.ts", at: 40 },
      { workspace: "", from: "a.ts", path: "b.ts", at: 40 },
      { workspace: "w1", from: "/abs/a.ts", path: "b.ts", at: 40 },
      { workspace: "w1", from: "a.ts", path: "../b.ts", at: 40 },
      { workspace: "w1", from: "a.ts", path: "dir//b.ts", at: 40 },
      { workspace: "w1", from: "a.ts", path: "b\u0007.ts", at: 40 },
      { workspace: "w1", from: "src", path: "src/inner", at: 40 },
      { workspace: "w1", from: "a.ts", path: "b.ts" },
      { workspace: "w1", from: "a.ts", path: "b.ts", at: -1 },
      { workspace: "w1", from: "a.ts", path: "b.ts", at: 1.5 },
      { workspace: "w1", from: "a.ts", path: "b.ts", at: "40" },
      { workspace: 7, from: "a.ts", path: "b.ts", at: 40 },
    ]) expect(kinMovedOf(bad)).toBeUndefined();
  });

  it("keeps each rename once, in time order, per workspace, at most MAX_KIN_MOVED, and says when one is new", () => {
    const heard = new KinMovesHeard();
    let told = 0;
    const stop = heard.subscribe(() => { told++; });
    expect(heard.add({ workspace: "w1", from: "b.ts", to: "c.ts", at: 50 })).toBe(true);
    expect(heard.add({ workspace: "w1", from: "a.ts", to: "b.ts", at: 40 })).toBe(true);
    expect(heard.add({ workspace: "w1", from: "a.ts", to: "b.ts", at: 40 })).toBe(false);
    expect(heard.add({ workspace: "w2", from: "x.ts", to: "y.ts", at: 45 })).toBe(true);
    expect(told).toBe(3);
    expect(heard.of("w1")).toEqual([{ from: "a.ts", to: "b.ts", at: 40 }, { from: "b.ts", to: "c.ts", at: 50 }]);
    expect(heard.of("w2")).toEqual([{ from: "x.ts", to: "y.ts", at: 45 }]);
    expect(heard.of("")).toEqual([]);
    stop();
    heard.add({ workspace: "w1", from: "c.ts", to: "d.ts", at: 60 });
    expect(told).toBe(3);
    for (let i = 0; i < MAX_KIN_MOVED + 5; i++) heard.add({ workspace: "w3", from: `f${i}.ts`, to: `g${i}.ts`, at: 100 + i });
    expect(heard.of("w3")).toHaveLength(MAX_KIN_MOVED);
    expect(heard.of("w1")).toEqual([]);
  });

  it("hears only its own command, well formed", () => {
    let on: ((cmd: { name: string; args?: unknown }) => void) | undefined;
    const { heard, stop } = watchKinMoved({ on: (_ev, fn) => { on = fn; return () => { on = undefined; }; } });
    on?.({ name: "labs.stain.moved", args: { workspace: "w1", from: "a.ts", path: "b.ts", at: 40 } });
    on?.({ name: KIN_MOVED_COMMAND, args: { workspace: "w1", from: "a.ts", path: "a.ts", at: 40 } });
    expect(heard.of("w1")).toEqual([]);
    on?.({ name: KIN_MOVED_COMMAND, args: { workspace: "w1", from: "a.ts", path: "b.ts", at: 40 } });
    expect(heard.of("w1")).toEqual([{ from: "a.ts", to: "b.ts", at: 40 }]);
    stop();
    expect(on).toBeUndefined();
    // Outside the shell (no `on`), nothing is heard and nothing fails.
    expect(watchKinMoved({}).heard.of("w1")).toEqual([]);
  });
});

describe("a found file the person renamed in Files (Kin, round two hundred and thirty-seven)", () => {
  it("lists the file by its name now and reads it back there, with no path in any row", () => {
    const e = foundEntries(conv, r3, [r1, r3], undefined, [person("src/queue.ts", "src/ring.ts", 40)]);
    expect(e.map((x) => [x.id, x.title, x.subtitle, x.actions ?? null, x.from])).toEqual([
      ["found:r1:f0", "ring.ts", "Made in Queues", OPEN_FILE, [{ rel: "made", id: "c1" }]],
    ]);
    expect(JSON.stringify(e)).not.toMatch(/src\//);
    for (const x of e) expect(checkEntryKin(x)).toEqual({ ok: true, from: x.from });
    expect(foundFileOf("found:r1:f0", [conv], { r1, r3 }, [person("src/queue.ts", "src/ring.ts", 40)])).toEqual({ path: "src/ring.ts", chat: "c1", run: r1 });
    // Without the renames heard, as before.
    expect(rows(foundEntries(conv, r3, [r1, r3]))).toEqual([["found:r1:f0", "queue.ts"]]);
  });

  it("follows a renamed folder and two renames, but not one made before the file was written", () => {
    expect(foundFileOf("found:r1:f0", [conv], { r1, r3 }, [person("src", "lib", 40)])?.path).toBe("lib/queue.ts");
    expect(foundFileOf("found:r1:f0", [conv], { r1, r3 }, [person("sr", "lib", 40)])?.path).toBe("src/queue.ts");
    // Given in any order, the renames are followed by when they were heard.
    expect(foundFileOf("found:r1:f0", [conv], { r1, r3 }, [person("src/ring.ts", "src/buffer.ts", 50), person("src/queue.ts", "src/ring.ts", 40)])?.path).toBe("src/buffer.ts");
    // Renamed away before the run wrote it: the file written is the one listed, by its own name.
    expect(rows(foundEntries(conv, r3, [r1, r3], undefined, [person("src/queue.ts", "src/old.ts", 5)]))).toEqual([["found:r1:f0", "queue.ts"]]);
    // Renamed and renamed back.
    expect(foundFileOf("found:r1:f0", [conv], { r1, r3 }, [person("src/queue.ts", "src/x.ts", 40), person("src/x.ts", "src/queue.ts", 41)])?.path).toBe("src/queue.ts");
  });

  it("weaves the person's renames among the runs' own by when each was made", () => {
    // The person renamed it, then a later run renamed it again: its last name.
    const after = run("r3", 30, { steps: [renamed("src/ring.ts", "src/buffer.ts", 50)] });
    expect(foundFileOf("found:r1:f0", [conv], { r1, r3: after }, [person("src/queue.ts", "src/ring.ts", 40)])?.path).toBe("src/buffer.ts");
    // A run renamed it, then the person renamed it again.
    const before = run("r3", 30, { steps: [renamed("src/queue.ts", "src/ring.ts", 31)] });
    expect(foundFileOf("found:r1:f0", [conv], { r1, r3: before }, [person("src/ring.ts", "src/final.ts", 40)])?.path).toBe("src/final.ts");
    // The person's rename came first, so the run's later step on the old name moves nothing.
    expect(foundFileOf("found:r1:f0", [conv], { r1, r3: before }, [person("src/queue.ts", "src/mine.ts", 20)])?.path).toBe("src/mine.ts");
  });

  it("changes nothing for a rename of another file, a path outside the workspace, or a note or a page", () => {
    const pages = run("r3", 30, { sources: [{ url: "https://example.com/durable", title: "Durable queues" }] });
    const heard = [person("src/other.ts", "src/c.ts", 40), person("/abs/src/queue.ts", "/abs/src/d.ts", 41), person("src/queue.ts", "../e.ts", 42)];
    expect(rows(foundEntries(conv, pages, [r1, pages], undefined, heard))).toEqual([["found:r1:f0", "queue.ts"], ["found:r3:p0", "Durable queues"]]);
    const abs = run("r1", 10, { files: [wrote("/w/src/queue.ts")] });
    expect(foundFileOf("found:r1:f0", [conv], { r1: abs, r3 }, [person("w/src/queue.ts", "w/src/ring.ts", 40)])?.path).toBe("/w/src/queue.ts");
  });

  it("lists one row when the person renamed the file onto another the chat wrote", () => {
    const r2 = run("r2", 20, { files: [wrote("src/ring.ts", 21)] });
    const e = foundEntries(conv, r3, [r1, r2, r3], undefined, [person("src/queue.ts", "src/ring.ts", 40)]);
    expect(rows(e)).toEqual([["found:r2:f0", "ring.ts"]]);
  });

  it("lets a press's gone mark lapse once the person renamed something since", () => {
    const gone = new Map([["src/queue.ts", 35]]);
    expect([...goneHeld(gone, { r1, r3 })]).toEqual(["src/queue.ts"]);
    expect([...goneHeld(gone, { r1, r3 }, [person("src/x.ts", "src/queue.ts", 40)])]).toEqual([]);
    expect([...goneHeld(gone, { r1, r3 }, [person("src/x.ts", "src/queue.ts", 30)])]).toEqual(["src/queue.ts"]);
    // withFound passes the renames to each chat's rows.
    const entries = [{ id: "c1", kind: "chat" as const, title: "Queues" }];
    expect(withFound(entries as never, [conv as never], { r1, r3 }, undefined, [person("src/queue.ts", "src/ring.ts", 40)]).map((x) => x.title)).toEqual(["Queues", "ring.ts"]);
  });
});

describe("the sidebar follows a rename Mini's window told it", () => {
  const harness = () => {
    const handlers: Record<string, (e: { id: string; action?: string }) => Promise<unknown>> = {};
    const views: unknown[] = [];
    const sets: { id: string; title?: string; actions?: unknown }[][] = [];
    let command: ((cmd: { name: string; args?: unknown }) => void) | undefined;
    const mini = {
      context: { workspace: "w1" },
      on: (_ev: string, fn: (cmd: { name: string; args?: unknown }) => void) => { command = fn; return () => {}; },
      sidebar: {
        set: async (entries: { id: string }[]) => { sets.push(entries); },
        upsert: async (entries: { id: string }[]) => { sets.push(entries); },
        on: (name: string, h: (e: { id: string; action?: string }) => Promise<unknown>) => { handlers[name] = h; return () => {}; },
      },
      ui: { openView: (v: unknown) => { views.push(v); } },
    };
    const { heard } = watchKinMoved(mini as never);
    const c = { mini, state: { convs: [conv], runs: { r1, r3 } }, runningConversations: () => new Set(), subscribe: () => () => {}, open: async () => {} };
    const stop = publishSidebar(mini as never, c as never, { kinMoves: heard });
    const row = (id: string) => [...sets].reverse().flat().find((e) => e.id === id);
    const tell = (args: unknown) => command?.({ name: KIN_MOVED_COMMAND, args });
    return { handlers, views, sets, row, tell, stop };
  };
  const tick = () => new Promise((r) => setTimeout(r, 30));

  it("publishes the row again by its name now and opens it where it is, by the action's id only", async () => {
    const h = harness();
    expect(h.row("found:r1:f0")?.title).toBe("queue.ts");
    h.tell({ workspace: "w1", from: "src/queue.ts", path: "src/ring.ts", at: 40 });
    await tick();
    expect(h.row("found:r1:f0")?.title).toBe("ring.ts");
    expect(h.row("found:r1:f0")?.actions).toEqual(OPEN_FILE);
    expect(JSON.stringify(h.sets)).not.toMatch(/src\//);
    expect(await h.handlers.action?.({ id: "found:r1:f0", action: FOUND_OPEN_FILE })).toEqual({ done: true });
    expect(h.views).toEqual([{ app: EDITOR, view: "main", params: { path: "src/ring.ts", kinFrom: "c1" } }]);
    h.stop();
  });

  it("follows nothing told for another workspace, or malformed", async () => {
    const h = harness();
    const before = h.sets.length;
    h.tell({ workspace: "w2", from: "src/queue.ts", path: "src/ring.ts", at: 40 });
    h.tell({ workspace: "w1", from: "src/queue.ts", path: "/etc/ring.ts", at: 40 });
    await tick();
    expect(h.sets.length).toBe(before);
    expect(h.row("found:r1:f0")?.title).toBe("queue.ts");
    expect(await h.handlers.action?.({ id: "found:r1:f0", action: FOUND_OPEN_FILE })).toEqual({ done: true });
    expect(h.views).toEqual([{ app: EDITOR, view: "main", params: { path: "src/queue.ts", kinFrom: "c1" } }]);
    h.stop();
  });
});
