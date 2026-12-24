import { describe, expect, it } from "vitest";
import { personalBoard, personalKey, type KvStore, type PersonalState } from "../src/personal";

function makePersonalState(taskCount: number, depCount: number, milestoneCount: number): PersonalState {
  const cols = ["todo", "doing", "done"];
  const now = 1_700_000_000_000;
  const milestones = Array.from({ length: milestoneCount }, (_, i) => ({
    id: `ms_${i}`,
    title: `Milestone ${i}`,
    description: "",
    dueDate: "2026-12-31",
    status: "open" as const,
    createdAt: now - i * 1000,
    updatedAt: now - i * 1000,
  }));
  const tasks = Array.from({ length: taskCount }, (_, i) => ({
    id: `tsk_${i}`,
    boardId: "personal:ws1",
    workspaceId: "local:ws1",
    projectId: null,
    title: `Task number ${i}`,
    notes: `Details for task ${i} with planning notes and context.`,
    column: cols[i % 3] ?? "todo",
    order: i,
    due: null,
    labels: i % 4 === 0 ? ["perf"] : [],
    fields: {},
    createdBy: { id: "me", name: "You" },
    via: null,
    createdAt: now - i * 1000,
    updatedAt: now - i * 500,
    commentCount: 0,
    assignee: null,
    assigneeLabel: null,
    milestoneId: milestones[i % milestoneCount]?.id ?? null,
    writtenBy: ["me"],
  }));
  const deps = Array.from({ length: depCount }, (_, i) => ({
    taskId: `tsk_${(i + 1) % taskCount}`,
    dependsOn: `tsk_${i % taskCount}`,
  }));
  return {
    v: 1,
    seq: taskCount + 1,
    createdAt: now - 10_000,
    tasks,
    comments: [],
    deps,
    milestones,
  };
}

function makeKv(initial: PersonalState, ws: string): KvStore & { gets: number; cas: number } {
  const map = new Map<string, string>();
  map.set(personalKey(ws), JSON.stringify(initial));
  const kv = {
    gets: 0,
    cas: 0,
    async get<T>(key: string): Promise<T | null> {
      kv.gets++;
      const raw = map.get(key);
      return raw === undefined ? null : (JSON.parse(raw) as T);
    },
    async set(key: string, value: unknown): Promise<void> {
      map.set(key, JSON.stringify(value));
    },
    async compareExchange(key: string, expected: unknown, replacement: unknown): Promise<boolean> {
      kv.cas++;
      const cur = map.get(key);
      const exp = expected === undefined ? undefined : JSON.stringify(expected);
      if (cur !== exp) return false;
      map.set(key, JSON.stringify(replacement));
      return true;
    },
  };
  return kv;
}

describe("teamboard personal perf baseline & regression guard", () => {
  it("benchmarks board() with 500 tasks, 400 blockers, and 20 milestones", async () => {
    const ws = "local:ws1";
    const kv = makeKv(makePersonalState(500, 400, 20), ws);
    const { api } = personalBoard(kv, { workspace: ws });

    await api.board(); // warm
    const runs = 10;
    const t0 = performance.now();
    let taskTotal = 0;
    for (let r = 0; r < runs; r++) {
      const b = await api.board();
      const ms = await api.milestones();
      taskTotal += b.tasks.length + ms.length;
    }
    const elapsedMs = performance.now() - t0;
    console.log(
      JSON.stringify({
        bench: "teamboard.personal_board_and_milestones_500t_400d",
        runs,
        totalMs: +elapsedMs.toFixed(2),
        msPerRead: +(elapsedMs / runs).toFixed(3),
        taskTotal,
      }),
    );
    expect(taskTotal).toBe(runs * 520);
    expect(elapsedMs / runs).toBeLessThan(50);
  });

  it("benchmarks 25 updateTask mutations on 500-task personal board", async () => {
    const ws = "local:ws1";
    const kv = makeKv(makePersonalState(500, 400, 20), ws);
    const { api } = personalBoard(kv, { workspace: ws });

    const runs = 25;
    const t0 = performance.now();
    for (let i = 0; i < runs; i++) {
      await api.updateTask(`tsk_${i}`, { title: `Updated task ${i}` });
    }
    const elapsedMs = performance.now() - t0;
    console.log(
      JSON.stringify({
        bench: "teamboard.personal_updateTask_500t_x25",
        runs,
        totalMs: +elapsedMs.toFixed(2),
        msPerUpdate: +(elapsedMs / runs).toFixed(3),
        gets: kv.gets,
        cas: kv.cas,
      }),
    );
    expect(kv.cas).toBe(runs);
    expect(elapsedMs / runs).toBeLessThan(50);
  });
});
