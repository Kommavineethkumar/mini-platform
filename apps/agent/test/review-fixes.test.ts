import { expect, it } from "vitest";
import { forkConversation } from "../src/core/branch";
import { computeUnifiedDiff } from "../src/core/diff";
import { loadProjectInstructions, PROJECT_INSTRUCTIONS_MAX_BYTES } from "../src/core/project-context";
import { AgentStore, MemoryKv } from "../src/core/store";
import type { Conversation } from "../src/core/types";
import { FakePlatform } from "./fake";

const chat = (id: string): Conversation => ({ id, title: id, createdAt: 1, updatedAt: 1, items: [], history: [] });
const wt = { path: "/worktree", branch: "feature", repo: "/main", base: "main", baseCommit: "abc", createdAt: 1 };

it("reloads instructions across project moves and reads worktree files from that root", async () => {
  const conv = chat("a");
  const p = new FakePlatform({ script: [], invoke: (_a, input, _t) => ({ status: "ok", output: { content: (input as { path: string }).path.startsWith("/worktree") ? "worktree rules" : "main rules" } }) });
  const load = () => loadProjectInstructions(p, { conversation: conv, task: "t", actions: [{ id: "editor.read.v1" }] });
  conv.projectId = "a";
  const a = await load();
  expect(await load()).toBe(a);
  conv.projectId = "b";
  expect(await load()).not.toBe(a);
  conv.worktree = wt;
  const w = await load();
  expect(w?.text).toContain("worktree rules");
  expect(w?.text).not.toContain("main rules");
  expect(w?.files.map((f) => f.path)).toContain("CLAUDE.md");
  expect(w!.files.reduce((n, f) => n + f.bytes, 0)).toBeLessThanOrEqual(PROJECT_INSTRUCTIONS_MAX_BYTES);
});

it("invalidates stored instruction context when moving projects", async () => {
  const store = new AgentStore(new MemoryKv());
  await store.saveConversation({ ...chat("a"), projectId: "a", projectContext: { text: "old", files: [] } });
  expect((await store.updateConversation("a", { projectId: "b" }))?.projectContext).toBeUndefined();
});

it("forks into the same checkout with the same immutable baseline", async () => {
  const store = new AgentStore(new MemoryKv());
  await store.saveConversation({ ...chat("a"), worktree: wt });
  const fork = await forkConversation(store, "a");
  expect(fork.ok).toBe(true);
  if (fork.ok) expect(fork.conversation.worktree).toEqual(wt);
});

it("searches assistant text beyond the first 200 threads and filters before limiting", async () => {
  const store = new AgentStore(new MemoryKv());
  for (let i = 0; i < 205; i++) await store.saveConversation({ ...chat(`c${i}`), updatedAt: i, history: [{ role: "assistant", content: "needle answer" }] });
  expect(await store.searchConversations("needle", 1, ["c0"])).toMatchObject([{ id: "c0", excerpt: expect.stringContaining("needle") }]);
});

it("preserves newline-only changes and treats CRLF as lines", () => {
  const d = computeUnifiedDiff("a", "hello", "hello\n");
  expect(d.complete).toBe(true);
  expect(d.unified).toContain("\\ No newline at end of file");
  expect(d.additions).toBe(1);
  expect(d.deletions).toBe(1);
  expect(computeUnifiedDiff("a", "a\r\nb\r\n", "a\nb\n").additions).toBe(0);
});

it("marks unseen changes after the line cap and output truncation as partial", () => {
  const prefix = "same\n".repeat(50_000);
  expect(computeUnifiedDiff("a", `${prefix}old\n`, `${prefix}new\n`).complete).toBe(false);
  expect(computeUnifiedDiff("a", "", "x\n".repeat(500), { maxChars: 200 }).complete).toBe(false);
});

it("caps all discovered instructions together at 12 KiB", async () => {
  const p = new FakePlatform({ script: [], invoke: () => ({ status: "ok", output: { content: "é".repeat(4000) } }) });
  const info = await loadProjectInstructions(p, { conversation: chat("a"), task: "t", actions: [{ id: "editor.read.v1" }] });
  expect(info?.files.reduce((n, f) => n + f.bytes, 0)).toBe(PROJECT_INSTRUCTIONS_MAX_BYTES);
  expect(info?.text).not.toContain("�");
});
