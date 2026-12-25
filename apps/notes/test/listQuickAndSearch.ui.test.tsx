// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";

const notes = [
  { id: "n_1", text: "First\nbody", title: "First", pinned: false, createdAt: 1, updatedAt: 10 },
  { id: "n_2", text: "Shop\n- [ ] milk", title: "Shop", pinned: false, createdAt: 1, updatedAt: 9 },
];
const apiMocks = vi.hoisted(() => ({
  list: vi.fn(async () => [] as unknown[]), search: vi.fn(async () => [] as unknown[]), create: vi.fn(), update: vi.fn(), remove: vi.fn(), restore: vi.fn(),
  trash: vi.fn(async () => [] as unknown[]), revisions: vi.fn(async () => [] as unknown[]), restoreRevision: vi.fn(),
}));
vi.mock("../src/api", () => ({ api: apiMocks, explain: (e: unknown) => String((e as Error)?.message ?? e) }));
vi.mock("@mini/sdk", () => ({
  mini: {
    context: { workspace: "local:ws_1" }, settings: {}, view: { params: {}, slot: "pane" },
    on: () => () => {}, handle: () => () => {}, sidebar: { on: () => () => {} },
    ui: { setTitle: vi.fn(), toast: vi.fn(), openView: vi.fn() },
    updateSettings: vi.fn(async function (this: { settings: Record<string, unknown> }, patch: Record<string, unknown>) { Object.assign(this.settings, patch); return this.settings; }),
  },
}));
import { mini } from "@mini/sdk";
import { App, isTyping } from "../src/App";

if (!globalThis.ResizeObserver) globalThis.ResizeObserver = class { observe() {} disconnect() {} unobserve() {} } as never;
const host = document.createElement("div");
document.body.append(host);
beforeEach(() => { vi.clearAllMocks(); apiMocks.list.mockResolvedValue(notes); apiMocks.trash.mockResolvedValue([]); });
afterEach(() => render(null, host));
const tick = async (n = 6) => { for (let i = 0; i < n; i++) await act(async () => { await Promise.resolve(); }); };

describe("the / shortcut for search", () => {
  it("shows a / keycap in the empty search box and jumps to search on /", async () => {
    await act(async () => { render(<App />, host); }); await tick();
    const search = host.querySelector<HTMLInputElement>(".list-head input")!;
    expect(host.querySelector(".list-head .search-key")?.textContent).toBe("/");
    (document.activeElement as HTMLElement | null)?.blur();
    const e = new KeyboardEvent("keydown", { key: "/", bubbles: true, cancelable: true });
    await act(async () => { document.body.dispatchEvent(e); });
    expect(e.defaultPrevented).toBe(true);
    expect(document.activeElement).toBe(search);
  });

  it("leaves / alone while the person is typing", () => {
    const ta = document.createElement("textarea");
    const box = document.createElement("input");
    const check = document.createElement("input"); check.type = "checkbox";
    expect(isTyping(ta)).toBe(true);
    expect(isTyping(box)).toBe(true);
    expect(isTyping(check)).toBe(false);
    expect(isTyping(document.body)).toBe(false);
  });
});

describe("quick filters", () => {
  it("shows With to-dos with its count, hides Pinned with none, and filters the list", async () => {
    await act(async () => { render(<App />, host); }); await tick();
    const group = host.querySelector('[aria-label="Quick filters"]')!;
    const chips = [...group.querySelectorAll("button")];
    expect(chips.map((c) => c.textContent)).toEqual(["With to-dos1"]);
    await act(async () => { chips[0].click(); }); await tick();
    expect([...host.querySelectorAll(".item .title")].map((t) => t.textContent)).toEqual(["Shop"]);
  });

  it("lets go of a filter that a new note does not fit, so the note is in the list once it is saved", async () => {
    await act(async () => { render(<App />, host); }); await tick();
    const pressed = () => host.querySelector('[aria-label="Quick filters"] button[aria-pressed="true"]');
    await act(async () => { host.querySelector<HTMLButtonElement>('[aria-label="Quick filters"] button')!.click(); }); await tick();
    expect(pressed()?.textContent).toBe("With to-dos1");
    await act(async () => { host.querySelector<HTMLButtonElement>('[aria-label="New note"]')!.click(); }); await tick();
    expect(host.querySelector("textarea")).toBeTruthy();
    expect(pressed()).toBeNull();
    expect([...host.querySelectorAll(".item .title")].map((t) => t.textContent)).toEqual(expect.arrayContaining(["First", "Shop"]));
  });

  it("opens with a quick filter on from a deep link's filter param", async () => {
    (mini.view as { params: unknown }).params = { filter: "tasks" };
    try {
      await act(async () => { render(<App />, host); }); await tick();
      const on = host.querySelector('[aria-label="Quick filters"] button[aria-pressed="true"]');
      expect(on?.textContent).toBe("With to-dos1");
      expect([...host.querySelectorAll(".item .title")].map((t) => t.textContent)).toEqual(["Shop"]);
    } finally { (mini.view as { params: unknown }).params = {}; }
  });

  it("sorts the list by title and back from the sort button", async () => {
    apiMocks.list.mockResolvedValue([
      { id: "n_z", text: "Zebra\nbody", title: "Zebra", pinned: false, createdAt: 1, updatedAt: 10 },
      { id: "n_a", text: "Apple\nbody", title: "Apple", pinned: false, createdAt: 1, updatedAt: 9 },
    ]);
    try {
      await act(async () => { render(<App />, host); }); await tick();
      const titles = () => [...host.querySelectorAll(".item .title")].map((t) => t.textContent);
      expect(titles()).toEqual(["Zebra", "Apple"]);
      await act(async () => { host.querySelector<HTMLButtonElement>('.list-head button[aria-label="Sort by title"]')!.click(); }); await tick();
      expect(mini.updateSettings).toHaveBeenCalledWith({ sort: "title" });
      expect(titles()).toEqual(["Apple", "Zebra"]);
      // The order in use is said over the rows, not only in the button's tooltip.
      expect(host.querySelector(".sec-order")?.textContent).toBe("Sorted by title");
      await act(async () => { host.querySelector<HTMLButtonElement>('.list-head button[aria-label="Sort by most recent"]')!.click(); }); await tick();
      expect(titles()).toEqual(["Zebra", "Apple"]);
      expect(host.querySelector(".sec-order")).toBeNull();
    } finally { delete (mini.settings as Record<string, unknown>).sort; }
  });
});
