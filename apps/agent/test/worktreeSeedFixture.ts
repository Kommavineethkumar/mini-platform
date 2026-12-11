// A fake `mini` for worktree threads with Labs: Worktree setup file: a repository at REPO whose files the test names, a
// git that makes one worktree at WT, and host tasks the test can finish.
import type { GitWorktreeSeeded } from "@mini/types";

export const REPO = "/w/repo";
export const WT = `${REPO}/.mini/worktrees/mini-fix-login`;
export const CONFIG = ".mini/worktree.json";

export const seedInit = { settings: {}, token: "fake", hostUrl: "http://invalid", app: { id: "dev.mini.agent", version: "1" }, view: { id: "main", instance: "i", slot: "pane" }, context: { workspace: "test" }, theme: "light" };

const notFound = (what: string) => Object.assign(new Error(what), { code: "not_found" });

type Args = Record<string, unknown> & { branch?: string; base?: string; path?: string; deleteBranch?: boolean; stat?: boolean; staged?: boolean; taskId?: string };
interface Swap { key: string; expected: { present: boolean; value?: unknown }; replacement: { present: boolean; value?: unknown } }

interface Task { state: "running" | "exited" | "killed" | "timed_out"; exitCode?: number; output: string }

export function seedHost(opts: { lab?: boolean; files?: Record<string, string>; seeded?: GitWorktreeSeeded[]; unreadable?: string[] } = {}) {
  const data = new Map<string, unknown>();
  const files = new Map(Object.entries(opts.files ?? {}));
  const tasks = new Map<string, Task>();
  const added: Args[] = [];
  const removed: Args[] = [];
  const reads: string[] = [];
  const started: Args[] = [];
  /** Every host call that changes something, in the order it was made. */
  const order: string[] = [];
  const status = { repo: WT, branch: "mini/fix-login", head: "abc", upstream: null, ahead: 0, behind: 0, clean: true, files: [] };
  const git = {
    branches: async () => ({ branches: [{ name: "main", current: true }], current: "main" }),
    worktrees: async () => ({ repo: REPO, worktrees: [] }),
    worktreeAdd: async (a: Args) => {
      added.push(a);
      order.push("worktreeAdd");
      return { path: WT, branch: a.branch, head: "abc", base: a.base ?? null, repo: REPO, ...(opts.seeded ? { seeded: opts.seeded } : {}) };
    },
    worktreeRemove: async (a: Args) => { removed.push(a); order.push("worktreeRemove"); return { removed: true, path: a.path, branchDeleted: !!a.deleteBranch }; },
    status: async () => status,
    diff: async (a: Args) => ({ files: [], patch: a.stat ? null : "", patchHash: "h", truncated: false, additions: 0, deletions: 0, staged: !!a.staged, base: a.base ?? null }),
    log: async () => [],
  };
  const mini = {
    context: { workspace: "test" },
    settings: opts.lab === false ? {} : { labsWorktreeSeed: true },
    on: () => () => {},
    kv: { get: async (k: string) => data.get(k), set: async (k: string, v: unknown) => void data.set(k, structuredClone(v)), delete: async (k: string) => void data.delete(k) },
    model: { models: async () => [{ id: "fake", provider: "test", default: true }] },
    cap: async (cap: string, op: string, input: unknown) => {
      const arg = (input ?? {}) as Args;
      if (cap === "storage.kv" && op === "compareExchange") {
        const { key, expected: was, replacement } = input as Swap;
        const expected = was.present ? was.value : undefined;
        if (JSON.stringify(data.get(key)) !== JSON.stringify(expected)) return { swapped: false };
        if (replacement.present) data.set(key, structuredClone(replacement.value)); else data.delete(key);
        return { swapped: true };
      }
      if (cap === "host.fs" && op === "read" && typeof arg.path === "string") {
        reads.push(arg.path);
        if (opts.unreadable?.includes(arg.path)) throw Object.assign(new Error("Not allowed"), { code: "forbidden" });
        const content = files.get(arg.path);
        if (content === undefined) throw notFound("No such file");
        return { content };
      }
      if (cap === "host.process") {
        if (op === "start") {
          const taskId = `task-${tasks.size + 1}`;
          tasks.set(taskId, { state: "running", output: "" });
          started.push(arg);
          order.push(`start ${taskId}`);
          return { taskId };
        }
        const task = tasks.get(String(arg.taskId));
        if (!task) throw notFound("Unknown process task");
        if (op === "status") return { state: task.state, exitCode: task.exitCode ?? null, startedAt: 1, endedAt: task.state === "running" ? null : 2 };
        if (op === "read") return { data: task.output, cursor: task.output.length, truncatedBefore: false };
        if (op === "kill") {
          order.push(`kill ${arg.taskId}`);
          if (task.state === "running") task.state = "killed";
          return {};
        }
      }
      return { actions: [] };
    },
    capStream: async function* () { yield { type: "done", stopReason: "end_turn", usage: { inputTokens: 1, outputTokens: 1 } }; },
    actions: { list: async () => [] },
    activity: { list: async () => [] },
    ui: { setTitle() {}, island() {}, toast() {}, openView() {} },
    invoke: async () => ({ status: "ok", output: {} }),
    git,
  };
  return {
    mini, files, tasks, added, removed, reads, started, order,
    /** What the Agent stored under a key of its own storage. */
    stored: (key: string) => data.get(key),
    /** The host forgets every task, as it does when it restarts. */
    restart: () => tasks.clear(),
  };
}

export const config = (value: Record<string, unknown>) => JSON.stringify({ version: 1, ...value });
