// @vitest-environment happy-dom
// Leaving Trash with the keyboard: the header button the person pressed stays the focused one.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";

type Row = { id: string; text: string; title: string; pinned: boolean; kind?: string; createdAt: number; updatedAt: number };
const note = (id: string, text: string, updatedAt: number, kind?: string): Row => ({ id, text, title: text.split("\n")[0]!, pinned: false, ...(kind ? { kind } : {}), createdAt: 1, updatedAt });
const PLAN = note("n_1", "Plan\n#work the plan", 5_000, "note");
const IDEA = note("n_2", "Idea\n#home an idea", 4_000);
const CLIP_WORK = note("n_3", "Article\n#work saved from the web", 3_000, "clip");
const CLIP_HOME = note("n_4", "Essay\n#home also saved", 2_000, "clip");
const RECIPE = note("n_5", "Weekly report\n#work steps", 1_000, "recipe");
const PLAIN = [PLAN, IDEA];
const MIXED = [PLAN, IDEA, CLIP_WORK, CLIP_HOME, RECIPE];

const apiMocks = vi.hoisted(() => ({
  list: vi.fn(async () => [] as any[]),
  search: vi.fn(async (_query: string, _kind?: string) => [] as any[]),
  create: vi.fn(),
  update: vi.fn(async (_id: string, _patch: { text?: string; pinned?: boolean; kind?: string }, _ws?: string) => ({}) as any),
  remove: vi.fn(),
  restore: vi.fn(),
  trash: vi.fn(async () => [] as any[]),
  revisions: vi.fn(async () => [] as any[]),
  restoreRevision: vi.fn(),
}));
const sdk = vi.hoisted(() => ({ listeners: new Map<string, (a: any) => void>(), params: {} as Record<string, unknown> }));
vi.mock("../src/api", () => ({ api: apiMocks, explain: (e: unknown) => String((e as Error)?.message ?? e) }));
vi.mock("@mini/sdk", () => ({
  mini: {
    context: { workspace: "local:ws_1" }, settings: {}, view: { get params() { return sdk.params; }, slot: "pane" },
    on: (name: string, cb: (a: any) => void) => { sdk.listeners.set(name, cb); return () => {}; }, handle: () => () => {}, sidebar: { on: () => () => {} },
    ui: { setTitle: vi.fn(), toast: vi.fn(), openView: vi.fn() },
  },
}));
import { App } from "../src/App";

if (!globalThis.ResizeObserver) globalThis.ResizeObserver = class { observe() {} disconnect() {} unobserve() {} } as any;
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
    const next = { ...library.find((n) => n.id === id)!, ...(patch.kind ? { kind: patch.kind } : {}) };
    library = library.map((n) => (n.id === id ? next : n));
    return next;
  });
});
afterEach(() => render(null, host));
const tick = async (n = 6) => { for (let i = 0; i < n; i++) await act(async () => { await Promise.resolve(); }); };
const mount = async () => { await act(async () => { render(<App />, host); }); await tick(); };
const click = async (el: Element | null | undefined) => { expect(el).toBeTruthy(); await act(async () => { (el as HTMLElement).click(); }); await tick(); };

describe("the list header across Trash", () => {
  it("keeps keyboard focus on the header button when leaving Trash", async () => {
    sdk.params = { trash: true };
    await mount();
    const back = host.querySelector<HTMLElement>('.list-head [aria-label="Show all notes"]');
    expect(back).toBeTruthy();
    back!.focus();
    expect(document.activeElement).toBe(back);
    await click(back);
    // The same button, now "New note": a remount here would drop focus to the body.
    expect(document.activeElement?.getAttribute("aria-label")).toBe("New note");
    expect(host.querySelector('.list-head [aria-label="New note"]')).toBe(back);
  });
});
