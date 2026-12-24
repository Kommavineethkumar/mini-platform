// History past its first 400 rows: the list says there is more, and "Show older pages" brings it in.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";

vi.mock("../mini", () => ({
  standalone: false, isVisible: () => true, iframeRect: async () => null, refreshRect: async () => null, hostRole: async () => null, viewId: () => "main", viewInstance: () => "i1", viewParams: () => ({}),
  ready: async () => ({ view: { id: "main", instance: "i1", slot: "pane" }, settings: {} }),
  mini: {
    context: {}, audience: {}, call: vi.fn(), on: () => () => {}, redactWidget: (data: unknown) => ({ level: "full", data, interactive: false }),
    kv: { get: async () => undefined, set: async () => {}, delete: async () => {}, list: async () => [] },
    ui: { toast: vi.fn(), toastError: vi.fn(), openView: vi.fn() }, cap: vi.fn(async () => ({})), request: vi.fn(async () => ({})),
  },
}));
const S = await import("../state");
const P = await import("./Pages");

let root: HTMLElement;
beforeEach(() => { root = document.body.appendChild(document.createElement("div")); });
afterEach(() => { render(null, root); root.remove(); S.history.value = []; });

const links = () => [...root.querySelectorAll<HTMLButtonElement>(".hist-row .lnk")];
const more = () => [...root.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent === "Show older pages");
/** Newest first on the page: "Page 0" is the latest visit. */
const show = async (n: number) => {
  const now = Date.now();
  S.history.value = Array.from({ length: n }, (_, i) => ({ url: `https://site${n - 1 - i}.fixture.invalid/`, title: `Page ${n - 1 - i}`, visitedAt: now - (n - 1 - i) * 1000, by: "you" as const }));
  await act(() => { render(<P.HistoryPage onOpen={() => {}} />, root); });
};
const search = async (text: string) => {
  const box = root.querySelector<HTMLInputElement>('input[placeholder="Search history"]');
  if (!box) throw new Error("no search");
  await act(() => { box.value = text; box.dispatchEvent(new Event("input", { bubbles: true })); });
};

// These two draw up to 900 real rows, and again after a press: seconds on a busy machine.
it("brings in older pages until there are none, and moves the keyboard to the first of them", async () => {
  await show(900);
  expect(links()).toHaveLength(400);
  more()?.focus();
  await act(() => { more()?.click(); });
  expect(links()).toHaveLength(800);
  expect(document.activeElement).toBe(links()[400]);
  expect(document.activeElement?.textContent).toContain("Page 400");
  await act(() => { more()?.click(); });
  expect(links()).toHaveLength(900);
  expect(more()).toBeUndefined();
}, 20_000);

it("offers nothing more when all of history fits", async () => {
  await show(400);
  expect(links()).toHaveLength(400);
  expect(more()).toBeUndefined();
});

it("says a search shows only its first pages, and starts over for new words", async () => {
  await show(900);
  await search("fixture");
  expect(root.querySelector(".hist-found")?.textContent).toBe("First 400 shown");
  await act(() => { more()?.click(); });
  expect(root.querySelector(".hist-found")?.textContent).toBe("First 800 shown");
  await search("page");
  expect(links()).toHaveLength(400);
}, 20_000);
