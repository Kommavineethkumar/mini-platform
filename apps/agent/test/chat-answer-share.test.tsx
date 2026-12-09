// @vitest-environment happy-dom
import { render } from "preact";
import { act } from "preact/test-utils";
import { LiveRunBody } from "../src/ui/parts";
import type { Controller } from "../src/ui/controller";
import { K, sha256Hex } from "../src/core/store";
import { expect, it, vi } from "vitest";
import type { Conversation, Run } from "../src/core/types";
import { answerChatScope, finalAnswer } from "../src/ui/ChatAnswerShare";

const context = { account: "acct", org: "acct/org", workspace: "acct/ws", project: "acct/proj" };
const chat = { id: "chat", items: [{ kind: "run", runId: "run" }] } as Conversation;
const run = {
  id: "run", conversationId: "chat", status: "done", origin: "ui",
  skillsContext: { workspace: context.workspace, project: context.project },
  segments: [{ type: "text", text: "Earlier narration" }, { type: "step", stepId: "tool" },
    { type: "thinking", text: "Hidden reasoning" }, { type: "text", text: " Final displayed answer. " }],
} as Run;

it("selects only the final displayed answer and not a tool-only or in-flight run", () => {
  expect(finalAnswer(run)).toBe("Final displayed answer.");
  expect(finalAnswer({ ...run, status: "running" })).toBeUndefined();
  expect(finalAnswer({ ...run, segments: [...run.segments, { type: "step", stepId: "late-tool" }] })).toBeUndefined();
});

it("only offers sharing for the exact original project of an ordinary visible chat run", () => {
  expect(answerChatScope(context, chat, run)).toEqual({ account: "acct", org: "org", workspace: "acct/ws", project: "proj" });
  expect(answerChatScope({ ...context, workspace: "other-account/ws" }, chat, run)).toBeUndefined();
  expect(answerChatScope({ ...context, project: "acct/different" }, chat, run)).toBeUndefined();
  expect(answerChatScope(context, { ...chat, items: [] }, run)).toBeUndefined();
  expect(answerChatScope(context, { ...chat, bot: true }, run)).toBeUndefined();
  expect(answerChatScope(context, chat, { ...run, parentRunId: "parent" })).toBeUndefined();
});

it("renders the normal chat run's action, rechecks the durable reply, and sends only its final bubble", async () => {
  const root = document.createElement("div");
  document.body.append(root);
  const done = { ...run, steps: [], sources: [], tokens: { inputTokens: 0, outputTokens: 0 }, endedAt: 1 };
  let durable: Run = done;
  const saved = new Map<string, unknown>();
  const requests = vi.fn(async (_account: string, method: string, path: string, _body?: unknown) => {
    if (path === "/me") return { projectAnswerSharing: 1, user: { id: "author", name: "Fixture Author" }, orgs: [{ id: "org", name: "Fixture Organisation",
      workspaces: [{ id: "ws", projects: [{ id: "proj", name: "Brief review" }] }] }] };
    expect(method).toBe("POST");
    return { state: "shared", projectId: "proj", contentSha256: sha256Hex("Final displayed answer."),
      snapshotId: "snap_" + sha256Hex(`agent-answer-v1\0author\0${path.split("/").at(-1)}`) };
  });
  const kv = {
    get: vi.fn(async (key: string, workspace: string) => {
      expect(workspace).toBe(context.workspace);
      return key === K.run(done.id) ? durable : saved.get(key);
    }),
    compareExchange: vi.fn(async (key: string, expected: unknown, replacement: unknown, workspace: string) => {
      expect(workspace).toBe(context.workspace);
      if (JSON.stringify(saved.get(key)) !== JSON.stringify(expected)) return false;
      if (replacement === undefined) saved.delete(key);
      else saved.set(key, structuredClone(replacement));
      return true;
    }),
  };
  const mini = { context: { ...context }, portal: { request: requests }, kv };
  const c = { mini, state: { conv: chat, runs: { run: done }, sessions: {} }, subscribeRun: () => () => {} } as unknown as Controller;
  const show = (allowed: boolean) => act(async () => render(<LiveRunBody runId={done.id} c={c} shareAnswer={allowed} />, root));
  const button = (label: string) => [...root.querySelectorAll<HTMLButtonElement>("button")]
    .find(b => b.getAttribute("aria-label") === label || b.textContent?.trim() === label);
  const click = (label: string) => act(async () => button(label)?.click());
  const has = (label: string) => vi.waitFor(() => expect(button(label)).toBeTruthy());
  const writes = () => requests.mock.calls.filter(([, method]) => method === "POST");
  try {
    await show(false);
    expect(button("Share answer")).toBeUndefined();
    mini.context.workspace = "other/ws";
    await show(true);
    expect(button("Share answer")).toBeUndefined();
    mini.context.workspace = context.workspace;
    await show(true);
    await has("Share answer"); await click("Share answer"); await has("Share this answer");
    const preview = root.querySelector('[aria-label="Answer to share"]');
    expect(preview?.textContent).toBe("Final displayed answer.");
    expect(root.textContent).toContain("Fixture Organisation / Brief review");
    expect(root.textContent).toContain("Portal account: Fixture Author");
    durable = { ...done, endedAt: 2 };
    await click("Share this answer");
    await vi.waitFor(() => expect(root.textContent).toContain("The answer or project changed."));
    expect(writes()).toHaveLength(0);
    durable = done;
    await click("Cancel");
    await click("Share answer"); await has("Share this answer"); await click("Share this answer");
    await vi.waitFor(() => expect(root.textContent).toContain("Your teammates can open it"));
    expect(writes()).toHaveLength(1);
    expect(writes()[0]).toMatchObject(["acct", "POST", expect.stringMatching(/^\/projects\/proj\/answer-shares\//),
      { title: "Agent answer", content: "Final displayed answer." }]);
  } finally { render(null, root); root.remove(); }
});
