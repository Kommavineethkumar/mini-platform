// @vitest-environment happy-dom
// Leaving Trash with the keyboard: the header button the person pressed stays the focused one.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";

type Row = { id: string; text: string; title: string; pinned: boolean; kind?: string; createdAt: number; updatedAt: number };
const note = (id: string, text: string, updatedAt: number, kind?: string): Row => ({ id, text, title: must(text.split("\n")[0]), pinned: false, ...(kind ? { kind } : {}), createdAt: 1, updatedAt });
const PLAN = note("n_1", "Plan\n#work the plan", 5_000, "note");
const IDEA = note("n_2", "Idea\n#home an idea", 4_000);
const PLAIN = [PLAN, IDEA];

const apiMocks = vi.hoisted(() => ({
  list: vi.fn(async () => [] as unknown[]),
  search: vi.fn(async (_query: string, _kind?: string) => [] as unknown[]),
  create: vi.fn(),
  update: vi.fn(async (_id: string, _patch: { text?: string; pinned?: boolean; kind?: string }, _ws?: string) => ({}) as unknown),
  remove: vi.fn(),
  restore: vi.fn(),
  trash: vi.fn(async () => [] as unknown[]),
  revisions: vi.fn(async () => [] as unknown[]),
  restoreRevision: vi.fn(),
}));
const sdk = vi.hoisted(() => ({ listeners: new Map<string, (a: unknown) => void>(), params: {} as Record<string, unknown> }));
vi.mock("../src/api", () => ({ api: apiMocks, explain: (e: unknown) => String((e as Error)?.message ?? e) }));
vi.mock("@mini/sdk", () => ({
  mini: {
    context: { workspace: "local:ws_1" }, settings: {}, view: { get params() { return sdk.params; }, slot: "pane" },
    on: (name: string, cb: (a: unknown) => void) => { sdk.listeners.set(name, cb); return () => {}; }, handle: () => () => {}, sidebar: { on: () => () => {} },
    ui: { setTitle: vi.fn(), toast: vi.fn(), openView: vi.fn() },
  },
}));
import { App } from "../src/App";

/** The value, or the test fails here saying it was missing. */
function must<T>(v: T | null | undefined): T {
  if (v === null || v === undefined) throw new Error("expected a value");
  return v;
}

if (!globalThis.ResizeObserver) globalThis.ResizeObserver = class { observe() {} disconnect() {} unobserve() {} } as unknown as typeof ResizeObserver;
const host = document.createElement("div");
document.body.append(host);
let library: Row[] = [];
beforeEach(() => {
  vi.clearAllMocks(); sdk.listeners.clear(); sdk.params = {};
  library = PLAIN;
  apiMocks.list.mockImplementation(async () => library);
  apiMocks.trash.mockResolvedValue([]); apiMocks.search.mockResolvedValue([]);
  // As the worker answers: the note with the new kind ("note" for a plain one), and the library holds it from then on.
  apiMocks.update.mockImplementation(async (id, patch) => {
    const next = { ...must(library.find((n) => n.id === id)), ...(patch.kind ? { kind: patch.kind } : {}) };
    library = library.map((n) => (n.id === id ? next : n));
    return next;
  });
});
afterEach(() => render(null, host));
const tick = async (n = 6) => { for (let i = 0; i < n; i++) await act(async () => { await Promise.resolve(); }); };
const mount = async () => { await act(async () => { render(<App />, host); }); await tick(); };
const click = async (el: Element | null | undefined) => { expect(el).toBeTruthy(); await act(async () => { (el as HTMLElement).click(); }); await tick(); };

describe("the list header across Trash", () => {
  it("clears the old Trash Restore failure when the person explicitly retries", async () => {
    sdk.params = { trash: true };
    library = [IDEA];
    apiMocks.trash.mockResolvedValue([{ ...PLAN, trashedAt: 6000 }]);
    apiMocks.restore.mockRejectedValueOnce(new Error("Fixture Trash Restore refused"));
    let restored!: (value: Row) => void;
    const pending = new Promise<Row>(resolve => { restored = resolve; });
    apiMocks.restore.mockReturnValueOnce(pending);
    const button = () => [...host.querySelectorAll("button")].find(b => b.textContent?.trim() === "Restore");
    await mount();
    await click([...host.querySelectorAll("button")].find(b => b.textContent?.includes("Plan")));
    await click(button());
    expect(apiMocks.restore).toHaveBeenCalledExactlyOnceWith("n_1", "local:ws_1");
    expect(host.textContent).toContain("Fixture Trash Restore refused");
    const retry = must(button());
    await act(() => { retry.click(); retry.click(); });
    expect(apiMocks.restore).toHaveBeenCalledTimes(2);
    expect(host.textContent).not.toContain("Fixture Trash Restore refused");
    await act(async () => { restored(PLAN); await pending; });
    await tick();
    expect(host.querySelector("textarea")?.value).toBe(PLAN.text);
    expect(host.textContent).not.toContain("Fixture Trash Restore refused");
  });

  it.each([IDEA, { ...PLAN, text: undefined }])("keeps a note in Trash after an unconfirmed restore: %j", async (receipt) => {
    sdk.params = { trash: true };
    library = [IDEA];
    apiMocks.trash.mockResolvedValue([{ ...PLAN, trashedAt: 6000 }]);
    apiMocks.restore.mockResolvedValueOnce(receipt);
    const button = () => [...host.querySelectorAll("button")].find(b => b.textContent?.trim() === "Restore");
    await mount();
    await click([...host.querySelectorAll("button")].find(b => b.textContent?.includes("Plan")));
    await click(button());
    expect(apiMocks.restore).toHaveBeenCalledExactlyOnceWith("n_1", "local:ws_1");
    expect(host.textContent).toContain("Check Notes and Trash before trying again.");
    expect(button()).toBeTruthy();
    expect(host.querySelector("textarea")).toBeNull();
  });

  it("keeps keyboard focus on the header button when leaving Trash", async () => {
    sdk.params = { trash: true };
    await mount();
    const back = host.querySelector<HTMLElement>('.list-head [aria-label="Show all notes"]');
    expect(back).toBeTruthy();
    back?.focus();
    expect(document.activeElement).toBe(back);
    await click(back);
    // The same button, now "New note": a remount here would drop focus to the body.
    expect(document.activeElement?.getAttribute("aria-label")).toBe("New note");
    expect(host.querySelector('.list-head [aria-label="New note"]')).toBe(back);
  });
});
