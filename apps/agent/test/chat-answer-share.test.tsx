// @vitest-environment happy-dom
import { contextItems } from "../src/core/context-review";
import { parseLaunch } from "../src/core/launch";
import { runTurn } from "../src/core/loop";
import { FakePlatform, done, opts, text } from "./fake";
import { render } from "preact";
import { act } from "preact/test-utils";
import { LiveRunBody } from "../src/ui/parts";
import type { Controller } from "../src/ui/controller";
import { K, sha256Hex } from "../src/core/store";
import { expect, it, vi } from "vitest";
import type { Conversation, Run } from "../src/core/types";
import { answerChatScope, ChatAnswerShare, finalAnswer } from "../src/ui/ChatAnswerShare";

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
      snapshotId: `snap_${sha256Hex(`agent-answer-v1\0author\0${path.split("/").at(-1)}`)}` };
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
  const openView = vi.fn();
  const mini = { context: { ...context }, portal: { request: requests }, kv, ui: { openView } };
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
    expect(button("Open in Portal")).toBeUndefined();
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
    const receiptKey = String(writes()[0][2]).split("/").at(-1);
    const open = button("Open in Portal")!;
    await act(async () => { open.click(); open.click(); });
    expect(openView).toHaveBeenCalledExactlyOnceWith({ app: "dev.mini.portal", view: "main", slot: "pane", newInstance: true,
      params: { section: "shared", account: "acct", org: "org", workspace: context.workspace, project: context.project,
        answerSnapshot: `snap_${sha256Hex(`agent-answer-v1\0author\0${receiptKey}`)}` } });
    expect(writes()).toHaveLength(1);
  } finally { render(null, root); root.remove(); }
});

it("does not confirm the earlier share for a changed answer with the same run ID", async () => {
  const root = document.createElement("div");
  document.body.append(root);
  const newer: Run = { ...run, endedAt: 2, segments: [{ type: "text", text: "Updated fixture answer, not submitted" }] };
  const original = {
    account: "acct", org: "org", workspace: "ws", project: "proj", author: "author",
    key: `1740000000000.${"a".repeat(32)}`, contentSha256: sha256Hex("Final displayed answer."),
  };
  const marker = `answer-share/v1/${sha256Hex(JSON.stringify([
    original.account, original.org, original.workspace, original.project, original.author, run.id,
  ]))}`;
  const requests = vi.fn(async (_account: string, method: string, path: string) => {
    expect(method).toBe("GET");
    if (path === "/me") return { projectAnswerSharing: 1, user: { id: original.author }, orgs: [{
      id: "org", workspaces: [{ id: "ws", projects: [{ id: "proj", name: "Fixture project" }] }],
    }] };
    return { state: "shared", projectId: "proj", contentSha256: original.contentSha256,
      snapshotId: `snap_${sha256Hex(`agent-answer-v1\0author\0${original.key}`)}` };
  });
  const kv = {
    get: vi.fn(async (key: string, workspace: string) => {
      expect(workspace).toBe(context.workspace);
      return key === marker ? { attempt: original } : undefined;
    }),
    compareExchange: vi.fn(async () => true),
  };
  const openView = vi.fn();
  const c = { mini: { context, portal: { request: requests }, kv, ui: { openView } },
    state: { conv: chat, runs: { run: newer } } } as unknown as Controller;
  const button = (label: string) => [...root.querySelectorAll("button")]
    .find(b => b.getAttribute("aria-label") === label || b.textContent?.trim() === label);
  try {
    await act(() => render(<ChatAnswerShare c={c} run={newer} />, root));
    await act(() => button("Share answer")?.click());
    await vi.waitFor(() => expect(button("Check Portal")).toBeDefined());
    expect(root.querySelector('[aria-label="Answer to share"]')?.textContent).toBe("Updated fixture answer, not submitted");
    await act(() => button("Check Portal")?.click());
    await vi.waitFor(() => expect(root.textContent).toContain("This saved share attempt belongs to a different version of the answer."));
    expect(root.textContent).not.toContain("Your teammates can open it");
    expect(button("Open in Portal")).toBeUndefined();
    expect(button("Share this answer")).toBeUndefined();
    expect(requests.mock.calls).toEqual([["acct", "GET", "/me"]]);
    expect(kv.compareExchange).not.toHaveBeenCalled();
    expect(openView).not.toHaveBeenCalled();
  } finally { render(null, root); root.remove(); }
});

it.each(["ready", "pending"] as const)("retires a %s answer-share review when the same run's displayed reply changes", async stage => {
  const root = document.body.appendChild(document.createElement("div"));
  const before = { ...run, endedAt: 1 };
  const after: Run = { ...before, segments: [{ type: "text", text: "Revised displayed answer." }] };
  let release = () => {};
  const held = new Promise<unknown>(resolve => { release = () => resolve({ projectAnswerSharing: 0 }); });
  const account = { projectAnswerSharing: 1, user: { id: "author", name: "Fixture Author" }, orgs: [{
    id: "org", workspaces: [{ id: "ws", projects: [{ id: "proj", name: "Fixture project" }] }],
  }] };
  const request = vi.fn(async (_account: string, method: string, path: string): Promise<unknown> => {
    if (method !== "GET" || path !== "/me") throw new Error("Unexpected fixture request");
    return account;
  });
  if (stage === "pending") request.mockReturnValueOnce(held);
  const compareExchange = vi.fn(async () => true);
  const openView = vi.fn();
  const c = { mini: { context, portal: { request }, kv: { get: vi.fn(async () => undefined), compareExchange }, ui: { openView } },
    state: { conv: chat, runs: { run: before } } } as unknown as Controller;
  const button = (label: string) => [...root.querySelectorAll<HTMLButtonElement>("button")]
    .find(b => b.getAttribute("aria-label") === label || b.textContent?.trim() === label);
  const preview = () => root.querySelector('[aria-label="Answer to share"]')?.textContent;
  const show = (shown: Run) => act(() => {
    c.state.runs[shown.id] = shown;
    render(<ChatAnswerShare c={c} run={shown} />, root);
  });
  try {
    await show(before);
    await act(() => button("Share answer")?.click());
    if (stage === "ready") await vi.waitFor(() => expect(preview()).toBe("Final displayed answer."));
    else expect(root.textContent).toContain("Checking the project");
    await show({ ...before, segments: before.segments.map(s => ({ ...s })) });
    expect(request).toHaveBeenCalledTimes(1);
    if (stage === "ready") expect(preview()).toBe("Final displayed answer.");
    else expect(root.textContent).toContain("Checking the project");

    await show(after);
    expect(preview()).toBeUndefined();
    expect(root.textContent).not.toContain("Checking the project");
    expect(button("Share this answer")).toBeUndefined();
    await act(() => button("Share answer")?.click());
    await vi.waitFor(() => expect(preview()).toBe("Revised displayed answer."));
    await act(async () => { release(); await held; });
    expect(preview()).toBe("Revised displayed answer.");
    expect(root.textContent).not.toContain("does not support sharing Agent answers");
    expect(request.mock.calls).toEqual([["acct", "GET", "/me"], ["acct", "GET", "/me"]]);
    expect(compareExchange).not.toHaveBeenCalled();
    expect(openView).not.toHaveBeenCalled();
  } finally {
    release();
    await act(() => render(null, root));
    root.remove();
  }
});

it.skipIf(!process.env.MINI_P426_FIXTURE)("shares one rendered Agent chat answer on a real Portal", async () => {
  const f = JSON.parse(process.env.MINI_P426_FIXTURE!) as Record<"base" | "org" | "workspace" | "project" | "author" | "reader" | "outside", string>;
  const base = new URL(f.base);
  if (base.protocol !== "http:" || base.hostname !== "127.0.0.1" || !base.port || base.pathname.replace(/\/$/, "") !== "/portal/v1")
    throw new Error("Use the disposable Portal fixture.");
  const raw = async (token: string, method: string, path: string, body?: unknown) => {
    const response = await fetch(base.href.replace(/\/$/, "") + path, { method, redirect: "error", signal: AbortSignal.timeout(5000),
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const value = await response.json();
    if (!response.ok) throw { status: response.status };
    return value;
  };
  const ctx = { account: "fixture-account", org: `fixture-account/${f.org}`, workspace: `fixture-account/${f.workspace}`, project: `fixture-account/${f.project}` };
  const done = { ...run, skillsContext: { workspace: ctx.workspace, project: ctx.project }, steps: [], sources: [],
    tokens: { inputTokens: 0, outputTokens: 0 }, endedAt: 1 };
  const saved = new Map<string, unknown>();
  const root = document.createElement("div"); document.body.append(root);
  let posts = 0;
  const mini = { context: ctx, portal: { request: async (account: string, method: string, path: string, body?: unknown) => {
    expect(account).toBe(ctx.account);
    const reply = await raw(f.author, method, path, body);
    if (method === "POST") {
      posts++;
      expect(body).toEqual({ title: "Agent answer", content: "Final displayed answer." });
      throw new Error("Fixture dropped the confirmed response");
    }
    return reply;
  } }, kv: {
    get: async (key: string, workspace: string) => {
      expect(workspace).toBe(ctx.workspace);
      return key === K.run(done.id) ? done : saved.get(key);
    },
    compareExchange: async (key: string, expected: unknown, value: unknown, workspace: string) => {
      expect(workspace).toBe(ctx.workspace);
      if (JSON.stringify(saved.get(key)) !== JSON.stringify(expected)) return false;
      if (value === undefined) saved.delete(key); else saved.set(key, structuredClone(value));
      return true;
    },
  } };
  const c = { mini, state: { conv: chat, runs: { run: done }, sessions: {} }, subscribeRun: () => () => {} } as unknown as Controller;
  const button = (name: string) => [...root.querySelectorAll<HTMLButtonElement>("button")]
    .find(b => b.getAttribute("aria-label") === name || b.textContent?.trim() === name);
  const click = (name: string) => act(async () => button(name)?.click());
  const shown = (name: string) => vi.waitFor(() => expect(button(name)).toBeTruthy());
  const list = async (token: string) => (await raw(token, "GET", `/orgs/${f.org}/snapshots`)).snapshots;
  const show = () => act(async () => render(<LiveRunBody runId={done.id} c={c} shareAnswer />, root));
  try {
    await show();
    await click("Share answer"); await shown("Share this answer"); await click("Cancel");
    expect(await list(f.reader)).toEqual([]);
    await click("Share answer"); await shown("Share this answer"); await click("Share this answer");
    await shown("Check Portal");
    await act(async () => render(null, root));
    await show();
    await click("Share answer"); await shown("Check Portal");
    expect(button("Share this answer")).toBeUndefined();
    await click("Check Portal");
    await vi.waitFor(() => expect(root.textContent).toContain("Your teammates can open it"));
    expect(posts).toBe(1);
    const visible = await list(f.reader);
    expect(visible).toHaveLength(1);
    expect((await raw(f.reader, "GET", `/snapshots/${visible[0].id}`)).content).toBe("Final displayed answer.");
    expect(await list(f.outside)).toEqual([]);
    await expect(raw(f.outside, "GET", `/snapshots/${visible[0].id}`)).rejects.toMatchObject({ status: 404 });
  } finally { render(null, root); root.remove(); }
}, 12000);

it("explains why an answer without project provenance stays private, without checking or writing Portal", async () => {
  const root = document.createElement("div");
  document.body.append(root);
  const done = { ...run, skillsContext: undefined, steps: [], sources: [], tokens: { inputTokens: 0, outputTokens: 0 }, endedAt: 1 };
  const request = vi.fn();
  const c = { mini: { context, portal: { request }, kv: { get: vi.fn(), compareExchange: vi.fn() } },
    state: { conv: chat, runs: { run: done }, sessions: {} }, subscribeRun: () => () => {} } as unknown as Controller;
  const button = (label: string) => [...root.querySelectorAll<HTMLButtonElement>("button")]
    .find(b => b.getAttribute("aria-label") === label);
  try {
    await act(async () => render(<LiveRunBody runId={done.id} c={c} shareAnswer />, root));
    expect(button("Share answer")).toBeUndefined();
    expect(button("Why can't I share this answer?")).toBeTruthy();
    await act(async () => button("Why can't I share this answer?")?.click());
    expect(root.textContent).toContain("Choose a project in the chat menu before sending a new question");
    expect(root.textContent).toContain("This answer stays private");
    expect(request).not.toHaveBeenCalled();
    expect(c.mini.kv.get).not.toHaveBeenCalled();
  } finally { render(null, root); root.remove(); }
});

it("compares only the reviewed Browser excerpt, then shares the exact answer and nothing else", async () => {
  const root = document.body.appendChild(document.createElement("div"));
  const selection = "The pilot starts on Tuesday. Capacity is 40.";
  const answer = "The pilot starts on Tuesday. See https://example.test/calendar";
  const launch = parseLaunch({ intent: "ask.agent", data: { prompt: "Explain the plan", attachments: [
    { kind: "page", title: "Release", url: "https://example.test/private-path?key=hidden-query#hidden-fragment", text: selection },
  ] } });
  expect(launch.send).toBe(false);
  const scope = { workspace: context.workspace, project: context.project };
  const destination = { provider: "mock", model: "test-model" };
  const items = await contextItems({ scope, attachments: launch.attachments });
  const agent = new FakePlatform({ script: [[text(answer), done()]] });
  const turn = await runTurn(agent, { text: launch.prefill, attachments: launch.attachments,
    options: opts({ ...destination, scope, context, memory: false }),
    contextReview: { scope, destination, items: items.map(({ id, revision }) => ({ id, revision })) } });
  const { conversation, run: finished } = turn;
  const question = conversation.items[0];
  if (question?.kind !== "user") throw new Error("Expected the original question");
  conversation.items.push({ ...question, id: "later", attachments: [{ ...question.attachments![0], excerpt: "Later question" }] });
  const request = vi.fn(async (_account: string, method: string, path: string, _body?: unknown) => {
    if (path === "/me") return { projectAnswerSharing: 1, user: { id: "author" }, orgs: [{
      id: "org", workspaces: [{ id: "ws", projects: [{ id: "proj", name: "Pilot" }] }],
    }] };
    expect(method).toBe("POST");
    return { state: "shared", projectId: "proj", contentSha256: sha256Hex(answer),
      snapshotId: "snap_" + sha256Hex("agent-answer-v1\0author\0" + path.split("/").at(-1)) };
  });
  const kv = { get: vi.fn(async (key: string) => key === K.run(finished.id) ? finished : undefined),
    compareExchange: vi.fn(async () => true) };
  const c = { mini: { context, portal: { request }, kv }, state: { conv: conversation, runs: { [finished.id]: finished } } } as unknown as Controller;
  const button = (name: string) => [...root.querySelectorAll("button")].find(b => b.getAttribute("aria-label") === name || b.textContent === name);
  const click = (name: string) => act(async () => button(name)!.click());
  const compare = "Compare with attached page";
  try {
    await act(() => render(<ChatAnswerShare c={c} run={finished} />, root));
    await click("Share answer");
    await vi.waitFor(() => expect(button("Share this answer")).toBeDefined());
    await vi.waitFor(() => expect(button(compare)).toBeDefined());
    expect(root.textContent).not.toContain(selection);
    await click(compare);
    expect(root.textContent).toContain(selection);
    expect(root.textContent).not.toMatch(/private-path|hidden-query|hidden-fragment|Later question/);
    expect(root.querySelector('[aria-label="Answer to share"]')?.textContent).toBe(answer);
    // The question can be refreshed without changing the finished answer or its recorded digest.
    const original = question.attachments![0]!;
    const redraw = () => act(() => render(<ChatAnswerShare c={c} run={finished} />, root));
    question.attachments = [{ ...original, excerpt: "Unreviewed replacement" }];
    await redraw();
    expect(button(compare)).toBeUndefined();
    expect(root.textContent).not.toContain("Unreviewed replacement");
    question.attachments = [original];
    const approved = finished.consumedContext!;
    for (const invalid of [undefined, { ...approved, leftOut: [null as never] }, { ...approved, scope: { ...scope, project: "other/proj" } },
      { ...approved, leftOut: [{ id: approved.sent[0]!.id, reason: "removed" as const }] }]) {
      finished.consumedContext = invalid;
      await redraw();
      expect(button(compare)).toBeUndefined();
      expect(root.textContent).not.toContain(selection);
    }
    finished.consumedContext = approved;
    await redraw();
    await vi.waitFor(() => expect(button(compare)).toBeDefined());
    await click(compare);
    await click("Hide attached page");
    expect(root.textContent).not.toContain(selection);
    await click(compare);
    expect(request.mock.calls).toEqual([["acct", "GET", "/me"]]);
    expect(kv.get).toHaveBeenCalledTimes(1);
    expect(kv.compareExchange).not.toHaveBeenCalled();
    await click("Share this answer");
    await vi.waitFor(() => expect(root.textContent).toContain("Your teammates can open it"));
    expect(root.textContent).not.toContain(selection);
    expect(button(compare)).toBeUndefined();
    expect(request.mock.calls.filter(([, method]) => method === "POST")).toEqual([
      ["acct", "POST", expect.stringMatching(/^\/projects\/proj\/answer-shares\//), { title: "Agent answer", content: answer }],
    ]);
    expect(JSON.stringify(kv.compareExchange.mock.calls)).not.toMatch(/Capacity|hidden-query|private-path/);
  } finally { render(null, root); root.remove(); }
});
