// @vitest-environment happy-dom
// A workspace switch leaves one measure on the performance timeline, split into the time the host took to resolve,
// activate and refresh, so a slow switch can be diagnosed before anything is cached on a guess.
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Context } from "@mini/types";
import { contexts, layout, switchContext, toasts } from "../state/store";
import { SWITCH_MEASURE, SWITCH_PAINT_MEASURE } from "../state/switchTiming";

const tree = (ws: string) => ({ local: [{ id: "ws-a", name: "Personal" }, { id: "ws-b", name: "Atlas" }], accounts: [], active: { workspace: ws } });
let active = "ws-a";
let failSwitch = false;
vi.mock("../api/client", async (orig) => {
  const m = await orig<typeof import("../api/client")>();
  return {
    ...m,
    api: {
      ...m.api,
      coreSettings: async () => ({}), saveCoreSettings: async () => ({}), iconUrl: () => "",
      setActive: async (c: Context) => { if (failSwitch) throw new Error("The host refused the switch."); active = c.workspace; return c; },
      contexts: async () => tree(active), apps: async () => [], layout: async () => null, requests: async () => [], sessions: async () => [],
      saveLayout: async () => ({}),
    },
  };
});

const latest = () => performance.getEntriesByName(SWITCH_MEASURE).at(-1) as PerformanceMeasure | undefined;

beforeEach(() => {
  localStorage.setItem("mini.firstRunSeen", "true");
  // Only the apps of the workspace in front answer after a switch (as in workspaceSwitch.ui.test.ts).
  vi.stubGlobal("fetch", vi.fn((input: string) => new URL(input, location.origin).pathname === "/api/v1/apps" ? Promise.resolve(Response.json([])) : new Promise<Response>(() => {})));
  active = "ws-a"; failSwitch = false;
  contexts.value = tree("ws-a") as never;
  layout.value = { mode: 1, items: [] };
  toasts.value = [];
  performance.clearMeasures();
});

describe("workspace switch timing", () => {
  it("records one measure with its three phases after a switch", async () => {
    await switchContext({ workspace: "ws-b" });
    const m = latest();
    expect(m).toBeDefined();
    expect(m?.detail).toMatchObject({ ok: true });
    for (const p of ["resolve", "activate", "refresh"]) expect(performance.getEntriesByName(`${SWITCH_MEASURE}:${p}`)).toHaveLength(1);
  });

  it("keeps only the latest switch on the timeline", async () => {
    await switchContext({ workspace: "ws-b" });
    await switchContext({ workspace: "ws-a" });
    expect(performance.getEntriesByName(SWITCH_MEASURE)).toHaveLength(1);
  });

  it("a switch with nothing to switch to leaves the earlier measure alone", async () => {
    await switchContext({ workspace: "ws-b" });
    const before = latest();
    await switchContext(() => undefined);
    expect(latest()).toBe(before);
  });

  it("adds a paint measure after the next two frames, and a failing clock cannot break the next switch", async () => {
    await switchContext({ workspace: "ws-b" });
    await vi.waitFor(() => expect(performance.getEntriesByName(SWITCH_PAINT_MEASURE)).toHaveLength(1));
    const spy = vi.spyOn(performance, "measure").mockImplementation(() => { throw new Error("no clock"); });
    await expect(switchContext({ workspace: "ws-a" })).resolves.toBeUndefined();
    spy.mockRestore();
    await switchContext({ workspace: "ws-b" });
    expect(active).toBe("ws-b");
  });

  it("marks a refused switch as not ok", async () => {
    failSwitch = true;
    await switchContext({ workspace: "ws-b" });
    expect(latest()?.detail).toMatchObject({ ok: false });
    expect(performance.getEntriesByName(`${SWITCH_MEASURE}:refresh`)).toHaveLength(0);
  });
});
