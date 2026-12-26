// @vitest-environment happy-dom
import { readFileSync } from "node:fs";
import type { WorkerCtx } from "@mini/sdk/worker";
import { render } from "preact";
import { act } from "preact/test-utils";
import { expect, it, vi } from "vitest";
import focus from "../../focus/src/worker";
import { useWork, type Work } from "../src/work/useWork";

const send = vi.hoisted(() => vi.fn());
vi.mock("@mini/sdk", () => ({ mini: { context: { workspace: "local:original" }, intents: { send }, on: () => () => {}, cap: async () => ({ actions: [] }) } }));

it("passes the original workspace through the Focus manifest into the real worker", async () => {
  const manifest = JSON.parse(readFileSync("../focus/manifest.json", "utf8")) as {
    intents: { intent: string; action: string; map: Record<string, string> }[];
  };
  const handler = manifest.intents.find(item => item.intent === "focus.start");
  if (handler?.action !== "focus.session.start.v1") throw new Error("Expected the Focus timer worker handler");
  const values = new Map<string, unknown>();
  const scheduled = vi.fn();
  const deliver = async (data: Record<string, unknown>, workspace: string) => {
    const args = Object.fromEntries(Object.entries(handler.map).flatMap(([key, spec]) => {
      if (!/^\$\.\w+$/.test(spec)) throw new Error("Expected a simple action input selector");
      const input = data[spec.slice(2)];
      return input !== undefined ? [[key, input]] : [];
    }));
    const ctx: WorkerCtx = {
      actor: { kind: "user" }, context: { workspace }, settings: {}, log() {},
      invoke: async () => { throw new Error("Unexpected worker call"); },
      // biome-ignore lint/suspicious/noExplicitAny: a stand-in for the worker host, whose capability calls are untyped here
      async cap(cap, op, args: any): Promise<any> {
        if (cap === "schedule") { scheduled(args); return {}; }
        if (cap === "notify") return {};
        if (cap !== "storage.kv") throw new Error("Unexpected worker capability");
        const key = `${workspace}/${args.key}`;
        if (op === "get") return { value: values.get(key) };
        if (op === "compareExchange") {
          const swapped = args.expectedWorkspace === workspace && JSON.stringify(values.get(key)) === JSON.stringify(args.expected.value);
          if (swapped) values.set(key, args.replacement.value);
          return { swapped };
        }
        throw new Error("Unexpected storage operation");
      },
    };
    try { return { ok: true, status: "ok", output: await focus["focus.session.start.v1"](args, ctx) }; }
    catch { return { ok: false, status: "error" }; }
  };
  let workspace = "local:elsewhere";
  send.mockImplementation(({ data }) => deliver(data, workspace));
  const root = document.createElement("div");
  document.body.append(root);
  let work!: Work;
  const Holder = () => { work = useWork("local:original"); return <p>{work.problem}</p>; };
  const start = () => work.start({ id: "reviewed-hour", intention: "Synthetic plan", category: "Learning" }, 60);
  try {
    await act(() => render(<Holder/>, root));
    // Pressed twice, it is asked for once.
    await act(async () => { await Promise.all([start(), start()]); });
    expect(root.textContent).toContain("Mini did not confirm");
    expect(send).toHaveBeenCalledTimes(1);
    expect(values.size).toBe(0);
    expect(scheduled).not.toHaveBeenCalled();

    workspace = "local:original";
    await act(async () => { expect(await start()).toBe(true); });
    expect(root.textContent).toBe("");
    expect(send).toHaveBeenCalledTimes(2);
    expect(values.size).toBe(1);
    expect(values.get("local:original/focus.session")).toMatchObject({ linkedHourId: "reviewed-hour", status: "active", durationMin: 60 });
    expect(scheduled).toHaveBeenCalledTimes(1);
  } finally {
    act(() => render(null, root));
    root.remove();
  }
});
