// "Add to a task…" in a chat's menu (ui/toTask.ts): only the chat's id and title go, and never those of a private one.
import { expect, it, vi } from "vitest";
import { readTaskLink } from "../../teamboard/src/taskLinks";
import type { Run } from "../src/core/types";
import { chatOnTask, mayGoOnTask } from "../src/ui/toTask";

const run = (id: string, context: object = {}): Run => ({ id, conversationId: "c1", context, steps: [], segments: [] }) as unknown as Run;
const cv = { id: "c1", title: "Offsite", lastRunId: "r2" };
function at(runs: Run[], held: Run[] = []) {
  const failures: string[] = [], send = vi.fn(async (_: unknown) => ({ ok: true }));
  return { failures, send, c: {
    state: { conv: undefined, runs: Object.fromEntries(held.map((r) => [r.id, r])) },
    store: { getConversation: async () => ({ id: "c1", items: [{ kind: "user", id: "u", text: "PRIVATE" }, ...runs.map((r) => ({ kind: "run", id: `i${r.id}`, runId: r.id }))] }), getRun: async (id: string) => runs.find((r) => r.id === id) },
    mini: { intents: { send }, ui: { toastError: (t: string) => failures.push(t) } },
  } as unknown as Parameters<typeof chatOnTask>[0] };
}

it("hands over the chat's title and the way back to it, as Board reads it", async () => {
  const { c, send, failures } = at([run("r1"), run("r2")]);
  await chatOnTask(c, cv);
  expect(send).toHaveBeenCalledExactlyOnceWith({ intent: "task.link", data: { title: "Offsite", back: { view: "main", params: { conversationId: "c1" } } } });
  expect(readTaskLink({ ...send.mock.calls[0]?.[0] as object, from: "dev.mini.agent" })).toMatchObject({ ok: true, work: { app: "dev.mini.agent", title: "Offsite" } });
  expect(failures).toEqual([]);
});

it("has no row for a private or incognito chat, or a bot's, a mail's or a task's own", () => {
  expect(mayGoOnTask(cv, {})).toBe(true);
  for (const context of [{ private: true }, { incognito: true }]) {
    expect(mayGoOnTask(cv, { r2: run("r2", context) })).toBe(false);
    expect(mayGoOnTask(cv, { r1: run("r1", context) })).toBe(false);
  }
  for (const kind of [{ bot: true }, { mailOf: "b" }, { workOf: "b" }]) expect(mayGoOnTask({ ...cv, ...kind }, {})).toBe(false);
});

it("looks at every run before anything leaves: a chat that was private once stays, and says why", async () => {
  const { c, send, failures } = at([run("r1", { incognito: true }), run("r2")]);
  await chatOnTask(c, cv);
  expect(send).not.toHaveBeenCalled();
  expect(failures).toEqual(["That chat was private or kept in a Room, so it stays there."]);
});

it("says so when it could not be handed over", async () => {
  const { c, send, failures } = at([run("r2")]);
  send.mockRejectedValueOnce(new Error("bridge"));
  await chatOnTask(c, cv);
  expect(failures).toEqual(["“Offsite” could not be handed over. Try again."]);
});
