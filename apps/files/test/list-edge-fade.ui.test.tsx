// @vitest-environment happy-dom
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, expect, it, vi } from "vitest";
import { App } from "../src/App";

const api = vi.hoisted(() => ({
  list: vi.fn(async (path: string) => ({ path, entries: Array.from({ length: 40 }, (_, i) => ({ path: `f${i}.txt`, name: `f${i}.txt`, kind: "file", size: 1 })) })),
  read: vi.fn(async () => ({ preview: { kind: "text", text: "a" }, revision: "r" })),
  recent: vi.fn(async () => ({ items: [] })),
  bookmarks: vi.fn(async () => ({ bookmarks: [] })),
}));
vi.mock("../src/api", () => ({ api, explain: String }));
vi.mock("@mini/sdk", () => ({ mini: {
  context: { workspace: "fixture" }, view: { params: {}, slot: "full-page" }, on: () => () => {}, handle: () => () => {},
  ui: { setTitle: () => {} },
  fs: { watch: async () => () => {} },
} }));
if (!globalThis.ResizeObserver) globalThis.ResizeObserver = class { observe() {} disconnect() {} unobserve() {} } as unknown as typeof ResizeObserver;

const root = document.createElement("div");
afterEach(() => { act(() => render(null, root)); root.remove(); vi.restoreAllMocks(); });

it("fades the files list at the edge that cuts a row, once the listing replaces the loading state", async () => {
  vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockReturnValue(200);
  vi.spyOn(HTMLElement.prototype, "scrollHeight", "get").mockReturnValue(1280);
  document.body.append(root);
  await act(async () => { render(<App />, root); });
  await vi.waitFor(() => expect(root.querySelector(".file-list")).not.toBeNull());
  const list = root.querySelector<HTMLElement>(".file-list");
  if (!list) throw new Error("the files list is missing");
  expect(list.classList.contains("mini-scroll-fade")).toBe(true);
  expect(list.dataset.more).toBe("below");
  list.scrollTop = 400;
  // Scroll events are coalesced into one animation frame, so wait for that frame.
  await act(async () => {
    list.dispatchEvent(new Event("scroll"));
    await new Promise<void>((done) => requestAnimationFrame(() => done()));
  });
  expect(list.dataset.more).toBe("both");
});
