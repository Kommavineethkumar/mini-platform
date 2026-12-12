// @vitest-environment happy-dom
// The bar knows the pane, a dry run in the Focus pane (CONTRACT § 5): when the shell asks through `mini.bar.onPreview`,
// Focus draws what starting or changing a block would do from the timer it already holds, tells the shell what it drew,
// takes it away when asked, and calls, starts, stops and stores nothing for it.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";

type Handler = (req: { action: string; input: Record<string, string | number | boolean> }) => { label?: string; end: () => void } | null;
const mocks = vi.hoisted(() => ({ calls: [] as string[], status: {} as Record<string, unknown> }));
const bar = vi.hoisted(() => ({ handler: null as null | Handler, off: vi.fn() }));
vi.mock("@mini/sdk", () => ({ mini: {
  context: { workspace: "local:one" }, visible: true,
  activeInterval: () => () => {},
  on: () => () => {},
  ui: { setTitle: () => {}, openView: () => {} },
  actions: { did: () => true },
  call: async (name: string) => {
    mocks.calls.push(name);
    return name === "focus.presets.list.v1" ? { presets: [{ title: "Deep block", minutes: 25 }, { title: "Maker hour", minutes: 50 }] }
      : name === "focus.digest.list.v1" ? { digests: [] } : mocks.status;
  },
  bar: { onPreview: (h: Handler) => { bar.handler = h; return () => { bar.off(); if (bar.handler === h) bar.handler = null; }; } },
} }));

const { App } = await import("../src/App");
let root: HTMLDivElement;
const flush = async () => { for (let i = 0; i < 4; i++) await act(async () => { await new Promise((r) => setTimeout(r, 5)); }); };
const mount = async (status: Record<string, unknown>) => {
  mocks.status = status;
  await act(async () => { render(<App />, root); });
  await flush();
};
const ask = async (action: string, input: Record<string, string | number | boolean> = {}) => {
  let out: ReturnType<Handler> = null;
  await act(async () => { out = bar.handler?.({ action, input }) ?? null; });
  return out as ReturnType<Handler>;
};
const strip = () => root.querySelector(".bar-dry");

beforeEach(() => { mocks.calls = []; bar.handler = null; bar.off.mockClear(); root = document.createElement("div"); document.body.appendChild(root); });
afterEach(() => { act(() => render(null, root)); root.remove(); });

it("draws a start on the dial and in a strip, answers the bar, and takes it away, calling nothing", async () => {
  await mount({ status: "idle", remainingSeconds: 0, progress: 0, todayCount: 1 });
  expect(bar.handler).toBeTypeOf("function");
  const before = mocks.calls.length;
  const drawn = await ask("focus.session.start.v1", { title: "Pricing copy", minutes: 50 });
  expect(drawn?.label).toMatch(/^Would start “Pricing copy” for 50 minutes, ending at /);
  expect(strip()?.textContent).toContain("“Pricing copy” would start. Nothing has run yet.");
  expect(strip()?.textContent).toContain("That is your Maker hour preset.");
  expect(root.querySelector(".dial .time")?.textContent).toBe("50:00");
  expect(root.querySelector(".dial-caption")?.textContent).toBe("Preview");
  expect(root.querySelector(".stage-card.setup")?.classList.contains("dry-mark")).toBe(true);
  await act(async () => { drawn?.end(); });
  expect(strip()).toBeNull();
  expect(root.querySelector(".dial .time")?.textContent).toBe("25:00");
  expect(root.querySelector(".stage-card.dry-mark")).toBeNull();
  expect(mocks.calls.length).toBe(before);
});

it("outlines the running block and says a cancel records nothing, without stopping the timer", async () => {
  const startedAt = new Date(Date.now() - 10 * 60_000).toISOString(), endsAt = new Date(Date.now() + 15 * 60_000).toISOString();
  await mount({ status: "active", remainingSeconds: 15 * 60, progress: 0.4, todayCount: 0, session: { title: "Pricing copy", status: "active", durationMin: 25, startedAt, endsAt } });
  const before = mocks.calls.length;
  const drawn = await ask("focus.session.cancel.v1");
  expect(drawn?.label).toBe("“Pricing copy” would end now and record nothing: 10 minutes focused would not count");
  expect(root.querySelector(".stage-card.timer")?.classList.contains("dry-mark")).toBe(true);
  expect(strip()?.textContent).toContain("Finishing early keeps them instead.");
  expect(strip()?.querySelector(".bar-dry-undo")?.textContent).toBe("For 10 minutes, Undo in the bar can bring it back, if its time has not run out.");
  expect(strip()?.querySelector("button, a, input")).toBeNull();
  const refused = await ask("focus.session.start.v1", {});
  expect(refused?.label).toBe("Focus would refuse this: “Pricing copy” is already running");
  expect(root.querySelector(".stage-card.dry-mark")).toBeNull();
  expect(mocks.calls.length).toBe(before);
});

it("draws nothing for an action it does not dry-run, and lets go of the bar when it goes away", async () => {
  await mount({ status: "idle", remainingSeconds: 0, progress: 0, todayCount: 0 });
  expect(await ask("focus.session.status.v1")).toBeNull();
  expect(strip()).toBeNull();
  act(() => render(null, root));
  expect(bar.off).toHaveBeenCalled();
  expect(bar.handler).toBeNull();
});

it("draws bringing back the block just cancelled, with its time left and that Undo can cancel it again, calling nothing", async () => {
  const startedAt = new Date(Date.now() - 10 * 60_000).toISOString(), endsAt = new Date(Date.now() + 15 * 60_000).toISOString();
  const completedAt = new Date(Date.now() - 60_000).toISOString();
  await mount({ status: "idle", remainingSeconds: 0, progress: 0, todayCount: 0, session: { title: "Pricing copy", status: "cancelled", durationMin: 25, startedAt, endsAt, completedAt } });
  const before = mocks.calls.length;
  const drawn = await ask("focus.session.restore.v1");
  expect(drawn?.label).toMatch(/^“Pricing copy” would come back with 15 minutes left, ending at /);
  expect(strip()?.textContent).toContain("“Pricing copy” would come back. Nothing has run yet.");
  expect(strip()?.querySelector(".bar-dry-undo")?.textContent).toBe("For 10 minutes, Undo in the bar can cancel it again.");
  expect(strip()?.querySelector("button, a, input")).toBeNull();
  await act(async () => { drawn?.end(); });
  expect(strip()).toBeNull();
  expect(mocks.calls.length).toBe(before);
});

it("says finishing can't be undone, and refuses bringing back when nothing was cancelled", async () => {
  const startedAt = new Date(Date.now() - 10 * 60_000).toISOString(), endsAt = new Date(Date.now() + 15 * 60_000).toISOString();
  await mount({ status: "active", remainingSeconds: 15 * 60, progress: 0.4, todayCount: 0, session: { title: "Pricing copy", status: "active", durationMin: 25, startedAt, endsAt } });
  await ask("focus.session.complete.v1");
  expect(strip()?.querySelector(".bar-dry-undo")?.textContent).toMatch(/^Undo in the bar can't take this back/);
  const refused = await ask("focus.session.restore.v1");
  expect(refused?.label).toBe("Focus would refuse this: another block is running");
  expect(strip()?.querySelector(".bar-dry-undo")).toBeNull();
});
