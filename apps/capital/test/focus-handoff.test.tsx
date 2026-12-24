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
  const d = new Date();
  const date = [d.getFullYear(), String(d.getMonth() + 1).padStart(2, "0"), String(d.getDate()).padStart(2, "0")].join("-");
  const noop = () => {};
  // Start Focus timer is in the row's menu; both presses land before the menu goes.
  const start = async (presses: number) => {
    await act(async () => root.querySelector<HTMLButtonElement>('button[aria-label="More for Synthetic plan"]')?.click());
    const button = [...document.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')].find(b => b.textContent === "Start Focus timer");
    if (!button) throw new Error("Expected the Focus start control");
    await act(async () => { for (let i = 0; i < presses; i++) button.click(); });
  };
  try {
    await act(() => render(<TodayView closeHourId={null} hours={[{ id: "reviewed-hour", intention: "Synthetic plan", startTime: "09:00", date }]}
      act={async () => true} intention="" setIntention={noop} expectedOutput="" setExpected={noop} category="Work" setCategory={noop}
      energy="Medium" setEnergy={noop} />, root));
    await start(2);
    await vi.waitFor(() => expect(root.textContent).toContain("Mini did not confirm"));
    expect(send).toHaveBeenCalledTimes(1);
    expect(values.size).toBe(0);
    expect(scheduled).not.toHaveBeenCalled();

    workspace = "local:original";
    await start(1);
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
