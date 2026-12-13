// Kin, round two hundred and nineteen: a file a chat's run wrote and a later step renamed with Files' own `files.rename.v1`
// is listed under the chat by its name now, and opens there in the Editor, instead of offering the old name that no longer
// opens anything. A rename by a run that may not share takes the row away rather than showing its new name. Never a path out.
import { checkEntryKin } from "@mini/types";
import { describe, expect, it } from "vitest";
import { FOUND_OPEN_FILE, foundEntries, foundFileOf, publishSidebar, type FoundRun } from "../src/ui/sidebar";

const conv = { id: "c1", title: "Queues", updatedAt: 30, lastRunId: "r3", lastStatus: "done" as const };
const EDITOR = "dev.mini.editor";
const run = (id: string, startedAt: number, over: Partial<FoundRun> = {}): FoundRun => ({
  id, conversationId: "c1", startedAt, endedAt: startedAt + 1, steps: [], sources: [], files: [], ...over,
});
const wrote = (path: string, at = 1, existed = false) => ({ action: "editor.write.v1", app: EDITOR, path, title: path.split("/").pop(), existed, at });
type Steps = FoundRun["steps"];
const renamed = (from: string, to: string, startedAt = 100, over: Record<string, unknown> = {}): Steps[number] =>
  ({ id: `s${startedAt}`, kind: "tool", action: "files.rename.v1", title: "Rename", status: "ok", startedAt, output: { path: to, from }, ...over }) as Steps[number];
const OPEN_FILE = [{ id: FOUND_OPEN_FILE, label: "Open in the Editor" }];
const rows = (e: ReturnType<typeof foundEntries>) => e.map((x) => [x.id, x.title]);

const r1 = run("r1", 10, { files: [wrote("src/queue.ts")] });

describe("a file a later step renamed (Kin, round two hundred and nineteen)", () => {
  it("lists an older run's file by its name now after a newer run renamed it, and opens it there", () => {
    const r3 = run("r3", 30, { steps: [renamed("src/queue.ts", "src/ring.ts", 31)] });
    const e = foundEntries(conv, r3, [r1, r3]);
    expect(e.map((x) => [x.id, x.title, x.subtitle, x.actions ?? null, x.from])).toEqual([
      ["found:r1:f0", "ring.ts", "Made in Queues", OPEN_FILE, [{ rel: "made", id: "c1" }]],
    ]);
    // Neither the old path nor the new one leaves the Agent.
    expect(JSON.stringify(e)).not.toMatch(/src\//);
    for (const x of e) expect(checkEntryKin(x)).toEqual({ ok: true, from: x.from });
    expect(foundFileOf("found:r1:f0", [conv], { r1, r3 })).toEqual({ path: "src/ring.ts", chat: "c1", run: r1 });
  });

  it("follows a rename later in the same run, but not one made before the file was written", () => {
    const after = run("r3", 30, { files: [wrote("src/queue.ts", 32)], steps: [renamed("src/queue.ts", "src/ring.ts", 33)] });
    expect(rows(foundEntries(conv, after, [after]))).toEqual([["found:r3:f0", "ring.ts"]]);
    expect(foundFileOf("found:r3:f0", [conv], { r3: after })?.path).toBe("src/ring.ts");
    // Renamed away first, then written anew at the old name: the new file is the one listed, by its own name.
    const before = run("r3", 30, { files: [wrote("src/queue.ts", 34)], steps: [renamed("src/queue.ts", "src/ring.ts", 33)] });
    expect(rows(foundEntries(conv, before, [before]))).toEqual([["found:r3:f0", "queue.ts"]]);
    expect(foundFileOf("found:r3:f0", [conv], { r3: before })?.path).toBe("src/queue.ts");
  });

  it("follows a renamed folder and a file renamed twice, in the order the runs ran", () => {
    const folder = run("r3", 30, { steps: [renamed("src", "lib", 31)] });
    expect(rows(foundEntries(conv, folder, [r1, folder]))).toEqual([["found:r1:f0", "queue.ts"]]);
    expect(foundFileOf("found:r1:f0", [conv], { r1, r3: folder })?.path).toBe("lib/queue.ts");
    // A folder that only starts with the same letters is another folder.
    const near = run("r3", 30, { steps: [renamed("sr", "lib", 31)] });
    expect(foundFileOf("found:r1:f0", [conv], { r1, r3: near })?.path).toBe("src/queue.ts");
    const r2 = run("r2", 20, { steps: [renamed("src/queue.ts", "src/ring.ts", 21)] });
    const r3 = run("r3", 30, { steps: [renamed("src/ring.ts", "src/buffer.ts", 31)] });
    // Given in any order, the runs are read oldest first.
    expect(rows(foundEntries(conv, r3, [r3, r1, r2]))).toEqual([["found:r1:f0", "buffer.ts"]]);
    expect(foundFileOf("found:r1:f0", [conv], { r1, r2, r3 })?.path).toBe("src/buffer.ts");
    // A rename by a run older than the one that wrote the file does not move it.
    const r0 = run("r0", 5, { steps: [renamed("src/queue.ts", "src/old.ts", 6)] });
    const plain = run("r3", 30);
    expect(rows(foundEntries(conv, plain, [r0, r1, plain]))).toEqual([["found:r1:f0", "queue.ts"]]);
    // Renamed and renamed back: as written.
    const back = run("r3", 30, { steps: [renamed("src/queue.ts", "src/ring.ts", 31), renamed("src/ring.ts", "src/queue.ts", 32)] });
    expect(foundFileOf("found:r1:f0", [conv], { r1, r3: back })?.path).toBe("src/queue.ts");
  });

  it("changes nothing for a rename that failed, was simulated, was of another file or is not a workspace path", () => {
    const steps: Steps = [
      renamed("src/queue.ts", "src/a.ts", 31, { status: "error" }),
      renamed("src/queue.ts", "src/b.ts", 32, { simulated: true }),
      renamed("src/other.ts", "src/c.ts", 33),
      renamed("/abs/src/queue.ts", "/abs/src/d.ts", 34),
      renamed("src/queue.ts", "../e.ts", 35),
      renamed("src/queue.ts", "src/f.ts", 36, { action: "files.write.v1" }),
      renamed("src/queue.ts", "src/g.ts", 37, { kind: "agent" }),
    ];
    const r3 = run("r3", 30, { steps });
    expect(rows(foundEntries(conv, r3, [r1, r3]))).toEqual([["found:r1:f0", "queue.ts"]]);
    expect(foundFileOf("found:r1:f0", [conv], { r1, r3 })?.path).toBe("src/queue.ts");
    // A file written at a path outside the workspace is left as it was.
    const abs = run("r1", 10, { files: [wrote("/w/src/queue.ts")] });
    const r3b = run("r3", 30, { steps: [renamed("w/src/queue.ts", "w/src/ring.ts", 31)] });
    expect(foundFileOf("found:r1:f0", [conv], { r1: abs, r3: r3b })?.path).toBe("/w/src/queue.ts");
  });

  it("takes the row away when a run that may not share renamed the file, and never shows its new name", () => {
    for (const context of [{ incognito: true }, { room: "rm_birch", roomName: "Client Birch" }]) {
      const r2 = run("r2", 20, { context, steps: [renamed("src/queue.ts", "src/secret-plan.ts", 21)] } as Partial<FoundRun>);
      const r3 = run("r3", 30, { sources: [{ url: "https://example.com/durable", title: "Durable queues" }] });
      const e = foundEntries(conv, r3, [r1, r2, r3]);
      expect(rows(e)).toEqual([["found:r3:p0", "Durable queues"]]);
      expect(JSON.stringify(e)).not.toContain("secret-plan");
      expect(foundFileOf("found:r1:f0", [conv], { r1, r2, r3 })).toBeUndefined();
    }
  });

  it("lists both when the old name was written anew, each once, by its name now", () => {
    // The newest run renamed the first run's file away and wrote a new file at the old name.
    const r3 = run("r3", 30, { files: [wrote("src/queue.ts", 32)], steps: [renamed("src/queue.ts", "src/ring.ts", 31)] });
    expect(rows(foundEntries(conv, r3, [r1, r3]))).toEqual([["found:r3:f0", "queue.ts"], ["found:r1:f0", "ring.ts"]]);
    expect(foundFileOf("found:r3:f0", [conv], { r1, r3 })?.path).toBe("src/queue.ts");
    expect(foundFileOf("found:r1:f0", [conv], { r1, r3 })?.path).toBe("src/ring.ts");
    // A newer run wrote the new name itself: its own row names it, the older one is not listed again.
    const r3b = run("r3", 30, { files: [wrote("src/ring.ts", 32, true)] });
    const r2 = run("r2", 20, { steps: [renamed("src/queue.ts", "src/ring.ts", 21)] });
    expect(rows(foundEntries(conv, r3b, [r1, r2, r3b]))).toEqual([["found:r3:f0", "ring.ts"]]);
    expect(foundFileOf("found:r1:f0", [conv], { r1, r2, r3: r3b })).toBeUndefined();
    // Notes and pages are not moved by a file's rename.
    const mixed = run("r1", 10, { files: [{ action: "notes.create.v1", app: "dev.mini.notes", id: "n_plan1", title: "Queue plan", existed: false, at: 1 }], sources: [{ url: "https://lwn.net/ring", title: "Ring buffers" }] });
    const r3c = run("r3", 30, { steps: [renamed("Queue plan", "Ring plan", 31)] });
    expect(rows(foundEntries(conv, r3c, [mixed, r3c]))).toEqual([["found:r1:f0", "Queue plan"], ["found:r1:p0", "Ring buffers"]]);
  });

  it("opens the file where it is now on the row's action, by the action's id only", async () => {
    const r3 = run("r3", 30, { steps: [renamed("src/queue.ts", "src/ring.ts", 31)] });
    const handlers: Record<string, (e: { id: string; action?: string }) => Promise<unknown>> = {};
    const views: unknown[] = [];
    const sets: { id: string; title?: string }[][] = [];
    const mini = {
      sidebar: { set: async (entries: { id: string }[]) => { sets.push(entries); }, on: (name: string, h: (e: { id: string; action?: string }) => Promise<unknown>) => { handlers[name] = h; return () => {}; } },
      ui: { openView: (v: unknown) => { views.push(v); } },
    };
    const c = { mini, state: { convs: [conv], runs: { r1, r3 } }, runningConversations: () => new Set(), subscribe: () => () => {}, open: async () => {} };
    const stop = publishSidebar(mini as never, c as never);
    expect(sets[0]?.map((x) => [x.id, x.title])).toEqual([["c1", "Queues"], ["found:r1:f0", "ring.ts"]]);
    expect(JSON.stringify(sets)).not.toMatch(/src\//);
    expect(await handlers.action?.({ id: "found:r1:f0", action: FOUND_OPEN_FILE })).toEqual({ done: true });
    expect(views).toEqual([{ app: EDITOR, view: "main", params: { path: "src/ring.ts", kinFrom: "c1" } }]);
    stop();
  });
});
