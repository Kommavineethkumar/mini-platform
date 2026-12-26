// @vitest-environment happy-dom
// handToView: what the person's press hands one view of an app (a project to lay out on a board, projectBoard.ts). Only the view in front of
// them is asked, only once it is ready, and what it is handed is decided at that moment.
import { beforeEach, expect, it, vi } from "vitest";
import { handToView, sidebarCreate } from "./commands";

const fx = vi.hoisted(() => ({
  frames: new Map<string, { itemId: string; appId: string; ready: boolean; readyAt: number; context?: { workspace: string } }>(),
  items: [] as { id: string; appId: string; viewId: string; slot: string }[],
  answers: [] as { output?: unknown; error?: { code: string; message: string } }[], asked: [] as [string, string, unknown][],
  toast: vi.fn(), focusView: vi.fn(), openView: vi.fn(),
}));
const A = "dev.mini.canvas";
vi.mock("../bridge", () => ({
  framesOf: () => [...fx.frames.values()], frameById: (id: string) => fx.frames.get(id), waitReady: async () => true,
  AGAIN_MS: 1, starting: (c: { readyAt: number }) => performance.now() - c.readyAt < 6000,
  callFrame: async (ctx: { itemId: string }, name: string, args: unknown) => { fx.asked.push([ctx.itemId, name, args]); return fx.answers.shift() ?? { output: { ok: true } }; },
}));
vi.mock("../../state/store", () => ({
  appById: { value: new Map([["dev.mini.canvas", { enabled: true, manifest: { name: "Canvas", views: [{ id: "main" }] } }], ["dev.mini.off", { enabled: false, manifest: { name: "Off", views: [{ id: "main" }] } }]]) },
  activeContext: { value: { workspace: "w1" }, peek: () => ({ workspace: "w1" }) }, contexts: { peek: () => null }, focused: { value: null }, hiddenFrames: { value: [] },
  layout: { get value() { return { mode: 1, items: fx.items }; } }, focusView: fx.focusView, openView: fx.openView, toast: fx.toast, deliverParams: vi.fn(),
}));
vi.mock("../../state/frames", () => ({ mountedFrames: { value: new Map() }, parked: { value: [] }, discarding: { value: new Set() } }));
vi.mock("../../state/sidebar", () => ({ appName: () => "Canvas", hideOptimistically: vi.fn(), isSynthetic: () => false, snoozeOptimistically: vi.fn() }));
vi.mock("../../state/places", () => ({ opensPlace: () => false, placeOf: () => undefined }));
vi.mock("../../state/labSignals", () => ({ labGravity: { value: false } }));
vi.mock("../../state/gravityPlacePane", () => ({ paneForPlace: () => undefined }));
vi.mock("../../state/sidebarPeek", () => ({ putPeekAway: vi.fn() }));
vi.mock("../../state/otherWorkspace", () => ({ openBesideIn: vi.fn() }));
vi.mock("../../state/viewRows", () => ({ paneInUse: () => undefined, viewRows: { value: new Map() } }));
vi.mock("../../state/tabWindow", () => ({ windowOfTab: () => null }));
vi.mock("../../state/popWindows", () => ({ findPopInstance: () => null }));
vi.mock("../../state/runtimeBus", () => ({ runtimeBus: () => ({}) }));

const view = (id: string, workspace: string | undefined, readyAt = 0) => { fx.items.push({ id, appId: A, viewId: "main", slot: "pane" }); fx.frames.set(id, { itemId: id, appId: A, ready: true, readyAt, ...(workspace ? { context: { workspace } } : {}) }); };
const NONE = { error: { code: "not_found", message: 'This view does not handle "x".' } };
beforeEach(() => { fx.frames.clear(); fx.items.length = 0; fx.answers.length = 0; fx.asked.length = 0; vi.clearAllMocks(); fx.openView.mockImplementation(() => { view("new", "w1"); return "new"; }); });

it("asks the view of this workspace and answers what it said, passing one of another workspace over", async () => {
  view("other", "w2"); view("mine", "w1");
  fx.answers.push({ output: { board: "b" } });
  expect(await handToView(A, "x", () => ({ n: 1 }))).toEqual({ board: "b" });
  expect(fx.asked).toEqual([["mine", "x", { n: 1 }]]);
  expect(fx.focusView).toHaveBeenCalledWith("mine");
});

it("opens the app when only another workspace's view is there, for New … too", async () => {
  view("other", "w2");
  await handToView(A, "x", () => ({ n: 1 }));
  await sidebarCreate(A);
  expect(fx.asked).toEqual([["new", "x", { n: 1 }], ["new", "sidebar.create", {}]]);
});

it("sends nothing when it may not be said any more, or the app is off", async () => {
  view("mine", "w1");
  expect(await handToView(A, "x", () => null)).toBeNull();
  expect(await handToView("dev.mini.off", "x", () => ({ n: 1 }))).toBeNull();
  expect(fx.asked).toEqual([]);
  expect(fx.toast).not.toHaveBeenCalled();
});

it("asks again while the app is still starting, and says so when it cannot do it or refuses", async () => {
  view("mine", "w1", performance.now());
  fx.answers.push(NONE, NONE, { output: { board: "b" } });
  expect(await handToView(A, "x", () => ({ n: 1 }))).toEqual({ board: "b" });
  expect(fx.asked).toHaveLength(3);
  fx.frames.clear(); fx.items.length = 0; view("old", "w1", -1e6);
  fx.answers.push(NONE);
  expect(await handToView(A, "x", () => ({ n: 1 }))).toBeNull();
  expect(fx.toast.mock.calls.at(-1)?.[0]).toBe("Canvas needs an update to do that.");
  fx.answers.push({ error: { code: "internal", message: "You have as many boards as Canvas keeps. Delete one first." } });
  expect(await handToView(A, "x", () => ({ n: 1 }))).toBeNull();
  expect(fx.toast.mock.calls.at(-1)?.[0]).toBe("You have as many boards as Canvas keeps. Delete one first.");
});
