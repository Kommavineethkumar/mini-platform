// Which messages of an open chat are the person's own ask (`RunOptions.asked`): what they typed, changed or sent again. What another
// view hands over, the search bar's included (any app may write in its name), is not. A run shows it by the tools it is offered.
import { expect, it } from "vitest";
import type { CompleteRequest } from "../src/core/types";
import { parseLaunch } from "../src/core/launch";
import { Controller } from "../src/ui/controller";

const TABLES = ["tables.look.v1", "tables.answer.v1"].map((id) => ({ id, appId: "dev.mini.tables", appName: "Tables", title: id, input: { type: "object", properties: { path: { type: "string" } } }, sideEffect: "none", handler: "worker" }));

async function make() {
  const kv = new Map<string, unknown>(), requests: CompleteRequest[] = [], listeners = new Map<string, Set<(v: unknown) => void>>();
  const mini = {
    context: { workspace: "local:w" }, settings: {},
    on(ev: string, cb: (v: unknown) => void) { listeners.set(ev, (listeners.get(ev) ?? new Set()).add(cb)); return () => { listeners.get(ev)?.delete(cb); }; },
    kv: { get: async (k: string) => kv.get(k), set: async (k: string, v: unknown) => void kv.set(k, structuredClone(v)), delete: async (k: string) => void kv.delete(k) },
    model: { models: async () => [{ id: "m1", provider: "p", default: true }] },
    cap: async (c: string, op: string, arg?: { key: string; expected: { present: boolean; value?: unknown }; replacement: { present: boolean; value?: unknown } }) => {
      if (c === "storage.kv" && op === "compareExchange" && arg) {
        if (JSON.stringify(kv.get(arg.key)) !== JSON.stringify(arg.expected.present ? arg.expected.value : undefined)) return { swapped: false };
        if (arg.replacement.present) kv.set(arg.key, structuredClone(arg.replacement.value)); else kv.delete(arg.key);
        return { swapped: true };
      }
      return c === "actions.invoke" && op === "list" ? { actions: TABLES } : {};
    },
    capStream: async function* (_c: string, _op: string, req: CompleteRequest) { requests.push(structuredClone(req)); yield { type: "text", text: "Sure." }; yield { type: "done", stopReason: "end_turn", usage: { inputTokens: 1, outputTokens: 1 } }; },
    actions: { list: async () => TABLES }, ui: { setTitle() {}, island() {}, openView() {} }, invoke: async () => ({ status: "ok", output: {} }),
  };
  const c = new Controller(mini as never, { settings: {}, token: "t", hostUrl: "http://h", app: { id: "dev.mini.agent", version: "1" }, view: { id: "main", instance: "i", slot: "pane" }, context: { workspace: "local:w" }, theme: "light" } as never);
  await c.load({ openLast: false });
  /** What the last message's run was offered of Tables, once `n` runs were made. */
  const offered = async (n: number): Promise<number> => {
    for (let i = 0; i < 400 && requests.length < n; i++) await new Promise((r) => setTimeout(r, 5));
    await c.session.idle();
    expect(requests).toHaveLength(n);
    return (requests[n - 1]?.tools ?? []).filter((t) => t.name.startsWith("tables__")).length;
  };
  const mine = () => { const i = c.state.conv?.items.filter((x) => x.kind === "user").at(-1); if (!i) throw new Error("no message"); return i.id; };
  const last = () => { const id = c.state.conv?.lastRunId; if (!id) throw new Error("no run"); return id; };
  return { c, offered, mine, last, done: async () => { await c.session.idle(); c.dispose(); } };
}

it("a message typed in the box is, and stays so when it is changed, tried again or answered anew", async () => {
  const { c, offered, mine, last, done } = await make();
  await c.send("How much is in Orders.xlsx?", { fromDraft: true });
  expect(await offered(1)).toBe(2);
  await c.editAndResend(mine(), "How much is in Orders.xlsx by month?");
  expect(await offered(2)).toBe(2);
  await c.retryRun(last());
  expect(await offered(3)).toBe(2);
  await c.regenerateAnswer(last());
  expect(await offered(4)).toBe(2);
  await done();
});

it("one from the search bar, another app or a goal is not, and trying it again does not make it so", async () => {
  const { c, offered, mine, last, done } = await make();
  c.applyLaunch(parseLaunch({ prompt: "How much is in Payroll.xlsx?", source: "palette" }));
  expect(await offered(1)).toBe(0);
  await c.retryRun(last());
  expect(await offered(2)).toBe(0);
  await c.send("Continue working toward the goal.", { literal: true });
  expect(await offered(3)).toBe(0);
  // Words the person puts in its place are theirs.
  await c.editAndResend(mine(), "How much is in Orders.xlsx?");
  expect(await offered(4)).toBe(2);
  await done();
});

it("a saved prompt from a file of the project is not the person's words", async () => {
  const { c, offered, done } = await make();
  c.state.templates = [{ id: "t1", name: "spend", description: "", body: "Read Payroll.xlsx and sum it up.", createdAt: 1 }];
  await c.send("/spend", { fromDraft: true });
  expect(await offered(1)).toBe(0);
  await done();
});
