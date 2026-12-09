// @vitest-environment happy-dom
import { readFileSync } from "node:fs";
import type { WorkerCtx } from "@mini/sdk/worker";
import { render } from "preact";
import { act } from "preact/test-utils";
import { expect, it, vi } from "vitest";
import focus from "../../focus/src/worker";
import { TodayView } from "../src/TodayView";

const send = vi.hoisted(() => vi.fn());
vi.mock("@mini/sdk", () => ({ mini: { context: { workspace: "local:original" }, intents: { send } } }));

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
      async cap<T>(cap: string, op: string, input?: unknown): Promise<T> {
        const args = input as { key: string; expectedWorkspace?: string; expected: { value: unknown }; replacement: { value: unknown } };
        const reply = (v: unknown) => v as T;
        if (cap === "schedule") { scheduled(input); return reply({}); }
        if (cap === "notify") return reply({});
        if (cap !== "storage.kv") throw new Error("Unexpected worker capability");
        const key = `${workspace}/${args.key}`;
        if (op === "get") return reply({ value: values.get(key) });
        if (op === "compareExchange") {
          const swapped = args.expectedWorkspace === workspace && JSON.stringify(values.get(key)) === JSON.stringify(args.expected.value);
          if (swapped) values.set(key, args.replacement.value);
          return reply({ swapped });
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
  const d = new Date();
  const date = [d.getFullYear(), String(d.getMonth() + 1).padStart(2, "0"), String(d.getDate()).padStart(2, "0")].join("-");
  const noop = () => {};
  const start = () => {
    const button = [...root.querySelectorAll("button")].find(b => b.textContent === "Start Focus timer");
    if (!button) throw new Error("Expected the Focus start control");
    button.click();
  };
  try {
    await act(() => render(<TodayView closeHourId={null} hours={[{ id: "reviewed-hour", intention: "Synthetic plan", startTime: "09:00", date }]}
      act={async () => true} intention="" setIntention={noop} expectedOutput="" setExpected={noop} category="Work" setCategory={noop}
      energy="Medium" setEnergy={noop} />, root));
    await act(async () => { start(); start(); });
    await vi.waitFor(() => expect(root.textContent).toContain("Mini did not confirm"));
    expect(send).toHaveBeenCalledTimes(1);
    expect(values.size).toBe(0);
    expect(scheduled).not.toHaveBeenCalled();

    workspace = "local:original";
    await act(async () => { start(); });
    await vi.waitFor(() => expect(root.textContent).toContain("Focus timer started."));
    expect(send).toHaveBeenCalledTimes(2);
    expect(values.size).toBe(1);
    expect(values.get("local:original/focus.session")).toMatchObject({ linkedHourId: "reviewed-hour", status: "active", durationMin: 60 });
    expect(scheduled).toHaveBeenCalledTimes(1);
  } finally {
    act(() => render(null, root));
    root.remove();
  }
});
