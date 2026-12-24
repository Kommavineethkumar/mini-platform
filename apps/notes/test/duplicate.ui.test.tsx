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

  it("keeps the row and does not claim Trash when discard returns false, then accepts a confirmed discard", async () => {
    await call("view.duplicate", { params: { noteId: "n_1" } });
    const copy = { ...PLAN, id: "n_copy", text: "Copy of Plan\nfirst line", title: "Copy of Plan" };
    apiMocks.list.mockResolvedValue([PLAN, copy]);
    apiMocks.remove.mockResolvedValueOnce(false);
    const reload = apiMocks.trash.mock.calls.length;
    const params = { params: { noteId: "n_copy" } };
    const row = () => host.querySelector('button[data-note-id="n_copy"]');
    expect(row()).not.toBeNull();
    expect(await call("view.duplicate.discard", params)).toMatchObject({ deleted: false, reason: expect.stringMatching(/couldn't confirm/) });
    expect(apiMocks.remove).toHaveBeenCalledExactlyOnceWith("n_copy", "local:ws_1");
    expect(apiMocks.trash.mock.calls.length).toBe(reload);
    expect(row()).not.toBeNull();
    expect(host.querySelector<HTMLTextAreaElement>("textarea.body")?.value).toBe(PLAN.text);
    expect(await call("view.duplicate.discard", params)).toEqual({ deleted: true });
    expect(row()).toBeNull();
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

it("copies the current Notes draft only after it is saved, and keeps a changed copy", async () => {
  const edited = "Plan\nlatest typed line";
  const fork = "Copy of Plan\nlatest typed line";
  apiMocks.list.mockResolvedValue([PLAN]);
  apiMocks.create.mockClear(); apiMocks.update.mockClear(); apiMocks.remove.mockClear();
  view.params = { noteId: "n_1" };
  await act(async () => { render(<App />, host); }); await tick();
  try {
    const ta = host.querySelector<HTMLTextAreaElement>("textarea.body");
    if (!ta) throw Error("Notes Write view missing");
    let accept!: (value: typeof PLAN) => void;
    apiMocks.update.mockImplementationOnce(() => new Promise(resolve => { accept = resolve; }));
    const duplicate = handlers.get("view.duplicate");
    if (!duplicate) throw Error("Notes duplicate handler missing");
    let pending!: Promise<unknown>;
    await act(() => {
      ta.value = edited; ta.dispatchEvent(new Event("input", {bubbles:true}));
      pending = Promise.resolve(duplicate({params:{noteId: "n_1"}}));
    });
    await tick();
    expect(apiMocks.update).toHaveBeenCalledExactlyOnceWith("n_1", {text: edited}, "local:ws_1");
    expect(apiMocks.create).not.toHaveBeenCalled();
    let answer: unknown;
    await act(async () => { accept({...PLAN, text:edited, updatedAt:4_000}); answer = await pending; });
    await tick();
    expect(answer).toEqual({ params:{noteId:"n_copy"}, title:"Copy of Plan" });
    expect(apiMocks.create).toHaveBeenCalledExactlyOnceWith(fork,false,"local:ws_1","n_1");
    expect(ta.value).toBe(edited);
    apiMocks.list.mockResolvedValue([
      { ...PLAN, text: edited },
      { ...PLAN, id: "n_copy", title: "Copy of Plan", text: `${fork}\nchanged in target` },
    ]);
    expect(await call("view.duplicate.discard", {params:{noteId:"n_copy"}})).toMatchObject({deleted:false});
    expect(apiMocks.remove).not.toHaveBeenCalled();
    expect(ta.value).toBe(edited);
  } finally { render(null,host); }
});
