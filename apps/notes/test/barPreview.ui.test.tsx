// @vitest-environment happy-dom
// The bar knows the pane, a dry run in Notes' pane (CONTRACT § 5): when the shell asks through `mini.bar.onPreview`, Notes
// draws the result along the bottom of its pane, tells the shell what it drew, takes it away when asked, and changes nothing.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";

const notes = [
  { id: "n_1", text: "Ring buffers\nA queue that wraps", title: "Ring buffers", pinned: false, createdAt: 1, updatedAt: 3 },
  { id: "n_2", text: "Queue notes\nring of workers", title: "Queue notes", pinned: false, createdAt: 1, updatedAt: 2 },
  { id: "n_3", text: "Groceries\nmilk", title: "Groceries", pinned: true, createdAt: 1, updatedAt: 1 },
];
const apiMocks = vi.hoisted(() => ({
  list: vi.fn(async () => [] as unknown[]), search: vi.fn(async () => [] as unknown[]), create: vi.fn(), update: vi.fn(), remove: vi.fn(), restore: vi.fn(),
  trash: vi.fn(async () => [] as unknown[]), revisions: vi.fn(async () => [] as unknown[]), restoreRevision: vi.fn(),
}));
const bar = vi.hoisted(() => ({ handler: null as null | ((req: { action: string; input: Record<string, unknown> }) => { label?: string; end: () => void } | null), off: vi.fn() }));
vi.mock("../src/api", () => ({ api: apiMocks, explain: (e: unknown) => String((e as Error)?.message ?? e) }));
vi.mock("@mini/sdk", () => ({
  mini: {
    context: { workspace: "local:ws_1" }, settings: {}, view: { params: {}, slot: "pane" },
    on: () => () => {}, handle: () => () => {}, sidebar: { on: () => () => {} },
    ui: { setTitle: vi.fn(), toast: vi.fn(), openView: vi.fn() },
    bar: { onPreview: (h: typeof bar.handler) => { bar.handler = h; return bar.off; } },
  },
}));
import { App } from "../src/App";

if (!globalThis.ResizeObserver) globalThis.ResizeObserver = class { observe() {} disconnect() {} unobserve() {} } as unknown as typeof ResizeObserver;
function must<T>(v: T | null | undefined, what = "value"): T { if (v == null) throw new Error(`missing ${what}`); return v; }
const host = document.createElement("div");
document.body.append(host);
const tick = async (n = 6) => { for (let i = 0; i < n; i++) await act(async () => { await Promise.resolve(); }); };
const mount = async () => { await act(async () => { render(<App />, host); }); await tick(); };
const drawn = () => host.querySelector<HTMLElement>(".bar-dry");
const ask = (action: string, input: Record<string, unknown>) => { let out: ReturnType<NonNullable<typeof bar.handler>> = null; act(() => { out = must(bar.handler, "preview handler")({ action, input }); }); return out as ReturnType<NonNullable<typeof bar.handler>>; };

beforeEach(() => {
  vi.clearAllMocks(); bar.handler = null;
  apiMocks.list.mockResolvedValue(notes); apiMocks.trash.mockResolvedValue([]);
});
afterEach(() => render(null, host));

describe("a dry run in Notes' pane", () => {
  it("draws a search's matches with a count, says so to the shell, and changes nothing", async () => {
    await mount();
    expect(bar.handler).toBeTypeOf("function");
    expect(drawn()).toBeNull();
    const out = ask("notes.search.v1", { query: "ring" });
    await tick();
    expect(out?.label).toBe("2 notes match “ring”");
    expect(drawn()?.dataset.dry).toBe("search");
    expect(drawn()?.querySelector(".bar-dry-what")?.textContent).toBe("2 notes match “ring”. Nothing has changed yet.");
    expect([...must(drawn(), "drawing").querySelectorAll(".bar-dry-row .title")].map((e) => e.textContent)).toEqual(["Ring buffers", "Queue notes"]);
    // Only drawn: no button in it, and nothing was asked of storage.
    expect(must(drawn(), "drawing").querySelector("button")).toBeNull();
    expect(apiMocks.search).not.toHaveBeenCalled();
    expect(apiMocks.create).not.toHaveBeenCalled();
    expect(apiMocks.update).not.toHaveBeenCalled();
    act(() => must(out, "first answer").end()); await tick();
    expect(drawn()).toBeNull();
  });

  it("draws a new note, and a later ask replaces the drawing, whose old end then does nothing", async () => {
    await mount();
    const first = ask("notes.create.v1", { text: "Plan the week\nMonday first" });
    await tick();
    expect(drawn()?.dataset.dry).toBe("create");
    expect(drawn()?.querySelector(".bar-dry-row .title")?.textContent).toBe("Plan the week");
    expect(drawn()?.querySelector(".bar-dry-row .when")?.textContent).toBe("new");
    const second = ask("notes.update.v1", { id: "n_3", text: "Groceries for Friday\nmilk, bread" });
    await tick();
    expect(drawn()?.dataset.dry).toBe("update");
    expect(second?.label).toBe("“Groceries” would change to “Groceries for Friday”");
    act(() => must(first, "first answer").end()); await tick();
    expect(drawn()?.dataset.dry).toBe("update");
    act(() => must(second, "second answer").end()); await tick();
    expect(drawn()).toBeNull();
    expect(apiMocks.create).not.toHaveBeenCalled();
    expect(apiMocks.update).not.toHaveBeenCalled();
  });

  it.each(["", "  "])("warns when the proposed update clears all note text (%j)", async text => {
    await mount();
    const out = ask("notes.update.v1", { id: "n_1", text });
    await tick();
    expect(out?.label).toBe("“Ring buffers” would lose all its text");
    expect(drawn()?.dataset.dry).toBe("update");
    expect(drawn()?.querySelector(".bar-dry-row .title")?.textContent).toBe("Untitled");
    expect(drawn()?.textContent).not.toContain("A queue that wraps");
    expect(apiMocks.update).not.toHaveBeenCalled();
  });

  it("draws a note coming out of Trash from the Trash it holds, and says Undo could move it back", async () => {
    apiMocks.trash.mockResolvedValue([{ id: "n_9", text: "Old plan\nfrom March", title: "Old plan", pinned: false, createdAt: 1, updatedAt: 1, trashedAt: 5 }]);
    await mount();
    const out = ask("notes.restore.v1", { id: "n_9" });
    await tick();
    expect(out?.label).toBe("“Old plan” would come back from Trash, as it was");
    expect(drawn()?.dataset.dry).toBe("restore");
    expect(drawn()?.querySelector(".bar-dry-row .title")?.textContent).toBe("Old plan");
    expect(drawn()?.querySelector(".bar-dry-row .when")?.textContent).toBe("from Trash");
    expect(drawn()?.querySelector(".bar-dry-undo")?.textContent).toBe("For 10 minutes, Undo in the bar can move it back to Trash, if it has not changed since.");
    expect(must(drawn(), "drawing").querySelector("button")).toBeNull();
    expect(apiMocks.restore).not.toHaveBeenCalled();
  });

  it("draws the bar's undo of a text change, and says when the note changed since", async () => {
    await mount();
    // No History open: it says what it would do, and where to see the version.
    let out = ask("notes.revisions.restore.v1", { id: "n_1", revisionId: "r_1", expectedUpdatedAt: 3 });
    await tick();
    expect(out?.label).toBe("“Ring buffers” would go back to an earlier version");
    expect(drawn()?.dataset.dry).toBe("revert");
    expect(drawn()?.textContent).toContain("Open History on this note to see that version.");
    expect(drawn()?.querySelector(".bar-dry-undo")?.textContent).toContain("The text it replaces is kept as a version");
    // The undo was made when the note read as of time 2; it has been edited since (time 3).
    out = ask("notes.revisions.restore.v1", { id: "n_1", revisionId: "r_1", expectedUpdatedAt: 2 });
    await tick();
    expect(out?.label).toBe("“Ring buffers” changed since, so it would be left as it is");
    expect(drawn()?.querySelector(".bar-dry-undo")).toBeNull();
    expect(apiMocks.restoreRevision).not.toHaveBeenCalled();
    expect(apiMocks.revisions).not.toHaveBeenCalled();
  });

  it("says whether Undo could take a change back", async () => {
    await mount();
    ask("notes.create.v1", { text: "Plan the week" });
    await tick();
    expect(drawn()?.querySelector(".bar-dry-undo")?.textContent).toBe("For 10 minutes, Undo in the bar can move it to Trash, if it has not changed since.");
    ask("notes.update.v1", { id: "n_3", pinned: false });
    await tick();
    expect(drawn()?.querySelector(".bar-dry-undo")?.textContent).toBe("Undo in the bar can't take back a change that pins or unpins a note.");
    ask("notes.search.v1", { query: "ring" });
    await tick();
    expect(drawn()?.querySelector(".bar-dry-undo")).toBeNull();
  });

  it("answers nothing drawn for an action it does not dry-run, and stops listening when it goes", async () => {
    await mount();
    expect(ask("notes.delete.v1", { id: "n_1" })).toBeNull();
    expect(ask("notes.create.v1", {})).toBeNull();
    await tick();
    expect(drawn()).toBeNull();
    act(() => render(null, host));
    expect(bar.off).toHaveBeenCalled();
  });
});
