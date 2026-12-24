import { beforeEach, describe, expect, it, vi } from "vitest";
import { signal } from "@preact/signals";

const h = vi.hoisted(() => ({ settings: { labsPageChecks: false } as Record<string, unknown>, run: vi.fn(), record: vi.fn(async () => {}), load: vi.fn(async () => {}) }));
vi.mock("../state", () => ({ settings: { peek: () => h.settings } }));
vi.mock("../mini", () => ({ mini: { handle: vi.fn() } }));
vi.mock("./checks", () => ({ loadChecks: h.load, checkById: (id: string) => (id === "c1" ? { id } : undefined) }));
vi.mock("./run", () => ({ runCheck: h.run }));
vi.mock("./record", () => ({ startRecording: h.record, recording: signal(null) }));
const { recordAction, runAction } = await import("./actions");

const ME = { actor: { kind: "user" } } as never;
const said = (p: Promise<unknown>) => p.then(() => "went through", (e: { code: string; message: string }) => `${e.code}: ${e.message}`);

beforeEach(() => { h.settings.labsPageChecks = true; h.run.mockReset(); h.record.mockClear(); h.load.mockClear(); });

describe("who may run and record a page check", () => {
  it.each([
    ["the agent", { actor: { kind: "agent", appId: "dev.mini.agent" } }],
    ["an outside assistant", { actor: { kind: "external" } }],
    ["another maker's app", { actor: { kind: "app", appId: "com.example.other" } }],
    ["a task", { actor: { kind: "app", appId: "dev.mini.tests" }, task: "t1" }],
    ["nobody said", undefined],
  ])("%s is refused before anything loads", async (_who, ctx) => {
    expect(await said(runAction({ id: "c1" }, ctx as never))).toMatch(/^forbidden: .*person/);
    expect(await said(recordAction({}, ctx as never))).toMatch(/^forbidden: .*person/);
    expect(h.load).not.toHaveBeenCalled(); expect(h.run).not.toHaveBeenCalled(); expect(h.record).not.toHaveBeenCalled();
  });
  it("says how to turn it on when the switch is off", async () => {
    h.settings.labsPageChecks = false;
    expect(await said(runAction({ id: "c1" }, ME))).toMatch(/Labs/);
    expect(await said(recordAction({}, ME))).toMatch(/Labs/);
    expect(h.run).not.toHaveBeenCalled(); expect(h.record).not.toHaveBeenCalled();
  });
});

describe("the run action", () => {
  it("answers with small facts, and a step that never ran is skipped", async () => {
    h.run.mockResolvedValue({ hasPicture: true, outcome: { ok: false, ms: 10.6, said: "Failed at step 2", kept: {}, repairs: [], steps: [{ say: "Open a.test", state: "passed", ms: 1.2 }, { say: "Click “Go”", state: "failed", ms: 9.4, note: "Nothing like it." }, { say: "Click “End”", state: "waiting", ms: 0 }] } });
    expect(await runAction({ id: "c1", values: { email: "x@y.test" } }, ME)).toEqual({
      ok: false, ms: 11, said: "Failed at step 2", hasPicture: true,
      steps: [{ say: "Open a.test", state: "passed", ms: 1 }, { say: "Click “Go”", state: "failed", ms: 9, note: "Nothing like it." }, { say: "Click “End”", state: "skipped", ms: 0 }],
    });
    expect(h.run).toHaveBeenCalledWith("c1", { values: { email: "x@y.test" } });
  });
  it("refuses a missing check and values that are not text", async () => {
    expect(await said(runAction({ id: "gone" }, ME))).toMatch(/^not_found/);
    expect(await said(runAction({}, ME))).toMatch(/^invalid_input/);
    expect(await said(runAction({ id: "c1", values: { a: 1 } }, ME))).toMatch(/^invalid_input/);
  });
  it("passes on why a run could not start", async () => {
    h.run.mockRejectedValue(new Error("Another page check is running."));
    expect(await said(runAction({ id: "c1" }, ME))).toBe("conflict: Another page check is running.");
  });
});
