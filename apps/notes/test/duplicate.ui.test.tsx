// @vitest-environment happy-dom
// Notes answers Passing paper's Copy through the SDK's guard (`mini.duplicate`): `view.duplicate` makes "Copy of <title>" from the
// open note (saved first), and `view.duplicate.discard` moves that copy to Trash while it is unchanged.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";

const PLAN = { id: "n_1", text: "Plan\nfirst line", title: "Plan", pinned: false, createdAt: 1, updatedAt: 3_000 };
const apiMocks = vi.hoisted(() => ({
  list: vi.fn(async () => [] as unknown[]), search: vi.fn(async () => []),
  create: vi.fn(async (text: string) => ({ id: "n_copy", note: { id: "n_copy", text, title: "Copy of Plan", pinned: false, createdAt: 5, updatedAt: 5 } })),
  update: vi.fn(async (id: string, patch: { text?: string }) => ({ id, text: patch.text ?? "", title: "Plan", pinned: false, createdAt: 1, updatedAt: 4_000 })),
  remove: vi.fn(async () => true), restore: vi.fn(), trash: vi.fn(async () => [] as unknown[]), revisions: vi.fn(async () => [] as unknown[]), restoreRevision: vi.fn(),
}));
const handlers = vi.hoisted(() => new Map<string, (input: unknown) => unknown>());
const view = vi.hoisted(() => ({ params: { noteId: "n_1" } as Record<string, unknown>, slot: "pane" }));
vi.mock("../src/api", () => ({ api: apiMocks, explain: (e: unknown) => String((e as Error)?.message ?? e) }));
vi.mock("@mini/sdk", async () => {
  const { makeDuplicate } = await import("../../../sdk/js/src/viewDuplicate");
  const handle = (name: string, fn: (input: unknown) => unknown) => { handlers.set(name, fn); return () => { if (handlers.get(name) === fn) handlers.delete(name); }; };
  return {
    mini: {
      context: { workspace: "local:ws_1" }, settings: {}, view,
      on: () => () => {}, handle, duplicate: makeDuplicate(handle),
      sidebar: { on: () => () => {} }, ui: { setTitle: vi.fn(), toast: vi.fn(), openView: vi.fn() },
    },
  };
});
import { App } from "../src/App";

if (!globalThis.ResizeObserver) globalThis.ResizeObserver = class { observe() {} disconnect() {} unobserve() {} } as unknown as typeof ResizeObserver;
const host = document.createElement("div");
document.body.append(host);
const tick = async (n = 8) => { for (let i = 0; i < n; i++) await act(async () => { await Promise.resolve(); }); };
const call = async (name: string, input: unknown) => { let out: unknown; await act(async () => { out = await (handlers.get(name) as (i: unknown) => unknown)(input); }); await tick(); return out; };

describe("Notes makes a real Copy for Passing paper", () => {
  beforeEach(async () => {
    apiMocks.list.mockResolvedValue([PLAN]);
    apiMocks.create.mockClear(); apiMocks.remove.mockClear();
    view.params = { noteId: "n_1" };
    await act(async () => { render(<App />, host); });
    await tick();
  });
  afterEach(() => { render(null, host); });

  it("answers view.duplicate with a new note named Copy of its title", async () => {
    expect(handlers.has("view.duplicate")).toBe(true);
    expect(handlers.has("view.duplicate.discard")).toBe(true);
    const out = await call("view.duplicate", { params: { noteId: "n_1" } });
    expect(out).toEqual({ params: { noteId: "n_copy" }, title: "Copy of Plan" });
    // The copy is forked from the note open here (Notes' own id), which the worker keeps as the copy's `forkedFrom`.
    expect(apiMocks.create).toHaveBeenCalledWith("Copy of Plan\nfirst line", false, "local:ws_1", "n_1");
    expect(apiMocks.remove).not.toHaveBeenCalled();
  });

  it("moves the copy to Trash on discard while it is unchanged, and never the original", async () => {
    await call("view.duplicate", { params: { noteId: "n_1" } });
    expect(await call("view.duplicate.discard", { params: { noteId: "n_1" } })).toMatchObject({ deleted: false });
    apiMocks.list.mockResolvedValue([PLAN, { ...PLAN, id: "n_copy", text: "Copy of Plan\nfirst line", title: "Copy of Plan" }]);
    expect(await call("view.duplicate.discard", { params: { noteId: "n_copy" } })).toEqual({ deleted: true });
    expect(apiMocks.remove).toHaveBeenCalledTimes(1);
    expect(apiMocks.remove).toHaveBeenCalledWith("n_copy", "local:ws_1");
  });
});
