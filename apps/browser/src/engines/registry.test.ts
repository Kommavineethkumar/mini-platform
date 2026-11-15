import { expect, it, vi } from "vitest";
const hostGet = vi.fn(async (): Promise<unknown> => null);
const listeners = new Map<string, (value: any) => void>();
vi.mock("../mini", () => ({ engineAction: vi.fn(), hostGet, mini: { on: (event: string, fn: any) => { listeners.set(event, fn); return () => {}; }, kv: { get: async () => undefined, set: async () => {} } } }));
const R = await import("./registry");
it("updates progress and the global engine immediately from host events", () => {
  R.engines.value = [{ id: "chromium", family: "chromium", label: "Chromium", builtIn: false, installed: true, downloaded: false, available: true }];
  R.startEngineEvents();
  listeners.get("engine.progress")!({ id: "chromium", phase: "downloading", received: 50, total: 100 });
  expect(R.engines.value[0]?.download).toMatchObject({ received: 50, total: 100 });
  expect(R.engineBusy(R.engines.value[0])).toBe(true);
  listeners.get("engine.progress")!({ id: "chromium", phase: "ready" });
  expect(R.engines.value[0]?.downloaded).toBe(true);
  listeners.get("engine.changed")!({ to: "chromium" });
  expect(R.currentEngine.value).toBe("chromium");
  expect(R.engines.value[0]?.selected).toBe(true);
});

it("does not overwrite a newer progress event with a delayed engine list", async () => {
  let respond!: (value: unknown) => void;
  hostGet.mockImplementationOnce(() => new Promise((r) => { respond = r; }));
  const loading = R.loadEngines();
  listeners.get("engine.progress")!({ id: "chromium", phase: "downloading", received: 90, total: 100 });
  respond({ engines: [{ id: "chromium", download: { phase: "downloading", received: 10, total: 100 } }] });
  await loading;
  expect(R.engines.value[0]?.download?.received).toBe(90);
});
