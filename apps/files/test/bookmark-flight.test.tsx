// @vitest-environment happy-dom
import { render } from "preact";
import { act } from "preact/test-utils";
import { expect, it, vi } from "vitest";
import { App } from "../src/App";

const api = vi.hoisted(() => ({
  list: vi.fn(async (path: string) => ({ path, entries: path ? [] : [{ path: "research", name: "research", kind: "dir", size: 0 }] })),
  recent: vi.fn(async () => ({ items: [] })),
  bookmarks: vi.fn(),
  addBookmark: vi.fn(),
  removeBookmark: vi.fn(),
}));
vi.mock("../src/api", () => ({ api, explain: String }));
vi.mock("@mini/sdk", () => ({ mini: {
  context: { workspace: "fixture" }, view: { params: {}, slot: "full-page" }, on: () => () => {}, handle: () => () => {},
  ui: { setTitle: () => {} },
} }));
if (!globalThis.ResizeObserver) globalThis.ResizeObserver = class { observe() {} disconnect() {} unobserve() {} } as unknown as typeof ResizeObserver;

function required<T>(value: T | null): T {
  if (!value) throw new Error("Expected rendered bookmark control");
  return value;
}

function pending() {
  let finish!: (value: { bookmarks: string[] }) => void;
  const promise = new Promise<{ bookmarks: string[] }>(resolve => { finish = resolve; });
  return { promise, finish };
}

it("sends one folder bookmark change and flips the action only after confirmation", async () => {
  const root = document.createElement("div");
  document.body.append(root);
  const saved = pending();
  api.bookmarks.mockResolvedValue({ bookmarks: [] });
  api.addBookmark.mockReturnValue(saved.promise);
  const add = () => required(root.querySelector<HTMLButtonElement>('[aria-label="Bookmark this folder"]'));
  try {
    await act(async () => { render(<App />, root); });
    await vi.waitFor(() => expect(root.querySelector('[role="option"]')).not.toBeNull());
    await act(async () => { required(root.querySelector<HTMLButtonElement>('[role="option"]')).click(); });
    await vi.waitFor(() => expect(api.list).toHaveBeenLastCalledWith("research", true));
    act(() => { const button = add(); button.click(); button.click(); });
    expect(api.addBookmark).toHaveBeenCalledExactlyOnceWith("research");
    expect(api.removeBookmark).not.toHaveBeenCalled();
    expect(add().disabled).toBe(true);
    await act(async () => { saved.finish({ bookmarks: ["research"] }); });
    const remove = () => root.querySelector<HTMLButtonElement>('[aria-label="Remove folder bookmark"]');
    await vi.waitFor(() => expect(remove()?.disabled).toBe(false));
  } finally {
    saved.finish({ bookmarks: [] });
    act(() => render(null, root));
    root.remove();
  }
});
