// @vitest-environment happy-dom
import { expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import type { WorkerCtx } from "@mini/sdk/worker";
import worker from "../src/worker";
import { WorkView } from "../src/ui/WorkView";
import type { Controller, UiState } from "../src/ui/controller";
import type { WorkTask } from "../src/core/work";
import type { HeldReportReview } from "../src/core/work-run";

it.skipIf(!process.env.MINI_P211_BASE)("keeps an earlier report draft private and decides only the freshly reviewed report", async () => {
  const env = process.env;
  const base = new URL(env.MINI_P211_BASE!);
  expect(base.protocol).toBe("http:");
  expect(base.hostname).toBe("127.0.0.1");
  expect(base.port).not.toBe("");
  const id = env.MINI_P211_TASK!, owner = env.MINI_P211_OWNER!, reader = env.MINI_P211_READER!;
  const taskPath = `tasks/${encodeURIComponent(id)}`;
  const workPath = `${taskPath}/work`;
  const declinePath = `${workPath}/decline-report`;
  const decline = env.MINI_P211_DECISION === "decline";
  const requester = async (token: string, method: string, path: string, body?: unknown) => {
    const allowed = new Set(["me", workPath, declinePath, taskPath, `${taskPath}/comments`]);
    if (!allowed.has(path)) throw new Error("Unexpected fixture path");
    const response = await fetch(`${base.toString().replace(/\/$/, "")}/${path}`, {
      method, headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body), redirect: "error", signal: AbortSignal.timeout(3000),
    });
    return { status: response.status, body: await response.json() };
  };
  const writes: { path: string; body: unknown }[] = [];
  const ctx: WorkerCtx = {
    actor: { kind: "user" }, context: { org: env.MINI_P211_ORG, workspace: env.MINI_P211_WORKSPACE!, account: "fixture" }, settings: {},
    invoke: async () => { throw new Error("No worker invocation allowed"); }, log() {},
    async cap<T>(id: string, op: string, input?: unknown): Promise<T> {
      if (id === "storage.kv" && ["get", "delete"].includes(op)) return { value: null } as T;
      if (id !== "portal.api" || op !== "request") throw new Error("Unexpected capability");
      const request = input as { method: string; path: string; body?: unknown };
      if (request.method === "POST") writes.push({ path: request.path, body: request.body });
      const result = await requester(owner, request.method, request.path, request.body);
      if (decline && request.method === "POST" && request.path === declinePath && result.status === 200) {
        throw new Error("Fixture lost the committed decline reply");
      }
      return result as T;
    },
  };
  const callWorker = (op: "held" | "post" | "decline", text?: string, reviewed?: HeldReportReview) =>
    worker["agent.bot.work.v1"]({ op, taskId: id, host: "fixture-host", text, reviewed }, ctx);
  let checkCurrent = async () => {};
  const c = {
    loadWork: () => checkCurrent(), scheduledRuns: async () => [],
    workAct: (op: "post" | "decline", _id: string, text: string | undefined, reviewed: HeldReportReview) => callWorker(op, text, reviewed),
  } as unknown as Controller;
  const root = document.createElement("div");
  document.body.append(root);
  const select = () => root.querySelector<HTMLTextAreaElement>("textarea")!;
  const click = (label: string) => act(async () => {
    const button = [...root.querySelectorAll("button")].find(b => b.textContent?.trim() === label)!;
    expect(button).toBeTruthy();
    button.click();
  });
  const loadView = async () => {
    const info = await requester(owner, "GET", workPath);
    expect(info.status).toBe(200);
    const task = info.body.task as WorkTask;
    const { held } = await callWorker("held") as { held: { text: string; reviewed: HeldReportReview } | null };
    const s = { convs: [{ id: "triage", title: "Triage", bot: true }], sessions: {}, runs: {},
      work: { loading: false, team: true, bots: [{ id: "triage", title: "Triage", address: task.assignee, registered: true, tasks: [task], held: held ? { [id]: held.text } : {} }] },
    } as unknown as UiState;
    await act(async () => { render(h(WorkView, { c, s }), root); });
    return held;
  };
  const edit = (text: string) => act(async () => {
    select().value = text;
    select().dispatchEvent(new Event("input", { bubbles: true }));
  });
  try {
    const a = (await loadView())!;
    expect(a.reviewed.run).toBe("fixture_a");
    await edit("Private edits for fixture A");
    for (const [from, to] of [["waiting_owner", "failed"], ["failed", "queued"], ["queued", "claimed"], ["claimed", "running"]]) {
      const response = await requester(owner, "POST", workPath, { from, to, host: "fixture-host", ...(to === "failed" ? { code: "declined" } : {}) });
      expect(response.status).toBe(200);
    }
    const b = await requester(owner, "POST", workPath, {
      from: "running", to: "waiting_owner", host: "fixture-host", wait: "result",
      run: "fixture_b", reportHash: a.reviewed.hash, report: { body: a.text, via: "Triage" },
    });
    expect(b.status).toBe(200);
    await click(decline ? "Turn down" : "Post report");
    await vi.waitFor(() => expect(root.textContent).toContain(decline ? "This report is no longer waiting." : "The held report changed."));
    expect(select().value).toBe("Private edits for fixture A");
    expect(writes).toEqual(decline ? [{ path: declinePath, body: {
      host: "fixture-host", run: a.reviewed.run, reportHash: a.reviewed.hash,
    } }] : []);
    expect((await requester(reader, "GET", `${taskPath}/comments`)).body.comments).toEqual([]);

    expect((await loadView())?.reviewed.run).toBe("fixture_b");
    expect(root.querySelector<HTMLTextAreaElement>('textarea[id$="-private"]')?.value).toBe("Private edits for fixture A");
    await click("Review current report");
    expect(writes).toHaveLength(decline ? 1 : 0);
    if (decline) {
      await click("Turn down");
      await vi.waitFor(() => expect(root.textContent).toContain("Could not confirm that this report was turned down."));
      checkCurrent = async () => { await loadView(); };
      await click("Check now");
      await vi.waitFor(() => expect(root.textContent).toContain("Failed: Its owner turned it down."));
      const current = await requester(owner, "GET", workPath);
      expect(current.body.task.work).toMatchObject({ state: "failed", errorCode: "declined" });
      expect(current.body.task.work.held).toBeUndefined();
      expect(writes).toHaveLength(2);
      expect(writes[1]).toEqual({ path: declinePath, body: { host: "fixture-host", run: "fixture_b", reportHash: a.reviewed.hash } });
      expect((await requester(reader, "GET", `${taskPath}/comments`)).body.comments).toEqual([]);
    } else {
      await edit("Edited and reviewed fixture B.");
      await click("Post report");
      await vi.waitFor(() => expect(writes).toHaveLength(1));
      expect(writes[0]).toMatchObject({ path: workPath, body: { run: "fixture_b", reportHash: a.reviewed.hash } });
      await vi.waitFor(async () => {
        const comments = await requester(reader, "GET", `${taskPath}/comments`);
        expect(comments.status).toBe(200);
        expect(comments.body.comments).toMatchObject([{ body: "Edited and reviewed fixture B." }]);
        expect(comments.body.comments).toHaveLength(1);
      });
    }
  } finally {
    await act(async () => { render(null, root); });
    root.remove();
  }
});
