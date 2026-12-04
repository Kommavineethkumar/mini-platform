// The controller's side of drafting a bot: which model is asked (the one named, else the composer's), that it goes
// through the app's own one-off completion call, and that with no model nothing is called at all.
import { describe, expect, it } from "vitest";
import type { CompleteRequest, ModelChunk } from "../src/core/types";
import { Controller } from "../src/ui/controller";

type CasArg = { key: string; expected: { present: boolean; value?: unknown }; replacement: { present: boolean; value?: unknown } };

function stub(models: { id: string; provider: string; default?: boolean }[] = [{ id: "m1", provider: "p", default: true }]) {
  const kv = new Map<string, unknown>();
  const asked: { cap: string; op: string; req: CompleteRequest }[] = [];
  const reply: { chunks: ModelChunk[] } = { chunks: [] };
  const mini = {
    context: { workspace: "local:w" },
    settings: {},
    on: () => () => undefined,
    kv: {
      get: async (k: string) => kv.get(k),
      set: async (k: string, v: unknown) => void kv.set(k, structuredClone(v)),
      delete: async (k: string) => void kv.delete(k),
    },
    model: { models: async () => models },
    cap: async (c: string, op: string, arg: CasArg) => {
      if (c === "storage.kv" && op === "compareExchange") {
        const old = kv.get(arg.key);
        const expected = arg.expected.present ? arg.expected.value : undefined;
        if (JSON.stringify(old) !== JSON.stringify(expected)) return { swapped: false };
        if (arg.replacement.present) kv.set(arg.key, structuredClone(arg.replacement.value)); else kv.delete(arg.key);
        return { swapped: true };
      }
      return c === "actions.invoke" && op === "list" ? { actions: [] } : {};
    },
    capStream: (cap: string, op: string, req: CompleteRequest) => {
      asked.push({ cap, op, req });
      return (async function* () { for (const c of reply.chunks) yield c; })();
    },
    actions: { list: async () => [] },
    ui: { setTitle() {}, island() {}, openView() {} },
    invoke: async () => ({ status: "ok", output: {} }),
  };
  return { mini, kv, asked, reply };
}

const INIT = { settings: {}, token: "t", hostUrl: "http://h", app: { id: "dev.mini.agent", version: "1" }, view: { id: "main", instance: "i", slot: "pane" }, context: { workspace: "local:w" }, theme: "light" } as never;

async function controller(s = stub()) {
  const c = new Controller(s.mini as never, INIT);
  await c.load();
  return { c, ...s };
}

const text = (t: string): ModelChunk[] => [{ type: "text", text: t }, { type: "done", stopReason: "end_turn" }];

describe("drafting a bot from the controller", () => {
  it("asks the composer's model through the app's completion call", async () => {
    const { c, asked, reply } = await controller();
    reply.chunks = text(JSON.stringify({ name: "Scout", tagline: "Finds things" }));
    expect(await c.draftBot("A bot that finds things")).toEqual({ ok: true, value: { name: "Scout", tagline: "Finds things" }, left: [] });
    const calls = asked.filter((a) => a.cap === "model" && a.op === "complete");
    expect(calls).toHaveLength(1);
    expect(calls[0].req).toMatchObject({ provider: "p", model: "m1", messages: [{ role: "user", content: "A bot that finds things" }] });
  });

  it("asks the model the draft names, when it names one", async () => {
    const { c, asked, reply } = await controller();
    reply.chunks = text(JSON.stringify({ name: "Scout" }));
    await c.draftBot("A bot that finds things", { model: "other::m9" });
    expect(asked.at(-1)?.req).toMatchObject({ provider: "other", model: "m9" });
  });

  it("says there is no model, and calls nothing, when none is set up", async () => {
    const { c, asked } = await controller(stub([]));
    expect(c.state.model).toBeFalsy();
    expect(await c.draftBot("A bot that finds things")).toMatchObject({ ok: false, why: "no-model" });
    expect(await c.draftInstructions({ name: "Scout", role: "Researcher", goal: "" })).toMatchObject({ ok: false, why: "no-model" });
    expect(asked).toHaveLength(0);
  });

  it("writes instructions with the same call", async () => {
    const { c, asked, reply } = await controller();
    reply.chunks = text("Find the thing. Report where it was.");
    expect(await c.draftInstructions({ name: "Scout", role: "Researcher", goal: "Find things" })).toEqual({ ok: true, value: "Find the thing. Report where it was.", left: [] });
    expect(asked).toHaveLength(1);
  });

  it("hands a model error back as a sentence, and saves nothing", async () => {
    const { c, reply, kv } = await controller();
    const before = JSON.stringify([...kv.entries()]);
    reply.chunks = [{ type: "error", message: "rate limited" }];
    expect(await c.draftBot("A bot that finds things")).toEqual({ ok: false, why: "failed", message: "The draft did not arrive: rate limited. Nothing was changed." });
    expect(JSON.stringify([...kv.entries()])).toBe(before);
    expect(c.state.convs.some((x) => x.bot)).toBe(false);
  });

  it("stops when asked to", async () => {
    const { c, reply } = await controller();
    reply.chunks = text(JSON.stringify({ name: "Scout" }));
    const stop = new AbortController();
    stop.abort();
    expect(await c.draftBot("A bot that finds things", { signal: stop.signal })).toMatchObject({ ok: false, why: "stopped" });
  });
});
