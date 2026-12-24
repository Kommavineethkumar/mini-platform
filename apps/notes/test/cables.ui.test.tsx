// @vitest-environment happy-dom
// Patch cables in Notes: the shell's `cable.in` adds a line to the open note through the same path as typing (so it is
// saved like any edit), `cable.undo` takes it back out, and Notes says why when it cannot.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";

const PLAN = { id: "n_1", text: "Plan\nfirst line", title: "Plan", pinned: false, createdAt: 1, updatedAt: 3_000 };
const apiMocks = vi.hoisted(() => ({
  list: vi.fn(async () => [] as unknown[]), search: vi.fn(async () => []), create: vi.fn(async (input: { text: string }) => ({ id: "n_new", text: input.text, title: "x", pinned: false, createdAt: 5, updatedAt: 5 })),
  update: vi.fn(async (id: string, patch: { text?: string }) => ({ id, text: patch.text ?? "", title: "Plan", pinned: false, createdAt: 1, updatedAt: 4_000 })),
  remove: vi.fn(), restore: vi.fn(), trash: vi.fn(async () => [] as unknown[]), revisions: vi.fn(async () => [] as unknown[]), restoreRevision: vi.fn(),
}));
const handlers = vi.hoisted(() => new Map<string, (input: unknown) => unknown>());
const view = vi.hoisted(() => ({ params: { noteId: "n_1" } as Record<string, unknown>, slot: "pane" }));
vi.mock("../src/api", () => ({ api: apiMocks, explain: (e: unknown) => String((e as Error)?.message ?? e) }));
vi.mock("@mini/sdk", () => ({
  mini: {
    context: { workspace: "local:ws_1" }, settings: {}, view,
    on: () => () => {}, handle: (name: string, fn: (input: unknown) => unknown) => { handlers.set(name, fn); return () => { if (handlers.get(name) === fn) handlers.delete(name); }; },
    sidebar: { on: () => () => {} }, ui: { setTitle: vi.fn(), toast: vi.fn(), openView: vi.fn() },
  },
}));
import { App } from "../src/App";

if (!globalThis.ResizeObserver) globalThis.ResizeObserver = class { observe() {} disconnect() {} unobserve() {} } as never;
const host = document.createElement("div");
document.body.append(host);
const tick = async (n = 8) => { for (let i = 0; i < n; i++) await act(async () => { await Promise.resolve(); }); };
const call = async (name: string, input: unknown) => { let out: unknown; await act(async () => { out = await handlers.get(name)!(input); }); await tick(); return out as { ok: boolean; reason?: string }; };
const editor = () => host.querySelector("textarea") as HTMLTextAreaElement;

describe("Notes takes a patch cable", () => {
  beforeEach(async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    apiMocks.list.mockResolvedValue([PLAN]);
    apiMocks.update.mockClear(); apiMocks.create.mockClear();
    view.params = { noteId: "n_1" };
    await act(async () => { render(<App />, host); });
    await tick();
  });
  afterEach(() => { render(null, host); vi.useRealTimers(); });

  it("answers both commands", () => {
    expect(handlers.has("cable.in")).toBe(true);
    expect(handlers.has("cable.undo")).toBe(true);
  });

  it("adds what crossed as a new line at the end of the open note, and saves it like typing", async () => {
    expect(editor().value).toBe("Plan\nfirst line");
    expect(await call("cable.in", { text: "from the page\nsecond", from: "Browser" })).toEqual({ ok: true });
    expect(editor().value).toBe("Plan\nfirst line\nfrom the page second");
    await act(async () => { await vi.advanceTimersByTimeAsync(800); });
    await tick();
    expect(apiMocks.update).toHaveBeenCalledWith("n_1", expect.objectContaining({ text: "Plan\nfirst line\nfrom the page second" }), expect.anything(), expect.any(Number));
  });

  it("takes the line back out on undo, and says so when it is gone", async () => {
    await call("cable.in", { text: "a crossing" });
    expect(await call("cable.undo", { text: "a crossing" })).toEqual({ ok: true });
    expect(editor().value).toBe("Plan\nfirst line");
    expect(await call("cable.undo", { text: "a crossing" })).toEqual({ ok: false, reason: "That line is no longer in the note open in Notes." });
  });

  it("with no note open, starts one for the line without taking the keyboard", async () => {
    render(null, host);
    apiMocks.list.mockResolvedValue([]);
    view.params = {};
    await act(async () => { render(<App />, host); });
    await tick();
    const elsewhere = document.createElement("button");
    document.body.append(elsewhere);
    elsewhere.focus();
    expect(await call("cable.in", { text: "the first line" })).toEqual({ ok: true });
    await act(async () => { await vi.advanceTimersByTimeAsync(50); });
    await tick();
    expect(editor().value).toBe("the first line");
    expect(document.activeElement).toBe(elsewhere);
    elsewhere.remove();
  });

  it("refuses nothing to add", async () => {
    expect(await call("cable.in", { text: "  ​ " })).toEqual({ ok: false, reason: "Nothing to add." });
    expect(editor().value).toBe("Plan\nfirst line");
  });
});
