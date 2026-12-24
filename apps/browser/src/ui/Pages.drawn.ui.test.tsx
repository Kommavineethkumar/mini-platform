// A long History draws the rows in sight. Counted in rows, on a page 800px tall.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";

const store = new Map<string, unknown>();
vi.mock("../mini", () => ({
  standalone: false, isVisible: () => true, iframeRect: async () => null, refreshRect: async () => null, hostRole: async () => null, viewId: () => "main", viewInstance: () => "i1", viewParams: () => ({}),
  ready: async () => ({ view: { id: "main", instance: "i1", slot: "pane" }, settings: {} }),
  mini: {
    context: {}, audience: {}, call: vi.fn(), on: () => () => {}, redactWidget: (data: unknown) => ({ level: "full", data, interactive: false }),
    kv: { get: async (k: string) => store.get(k), set: async (k: string, v: unknown) => { store.set(k, structuredClone(v)); }, delete: async (k: string) => { store.delete(k); }, list: async () => [] },
    ui: { toast: vi.fn(), toastError: vi.fn(), openView: vi.fn() }, cap: vi.fn(async () => ({})), request: vi.fn(async () => ({})),
  },
}));
const S = await import("../state");
const P = await import("./Pages");
const { FIRST_ROWS } = await import("./drawnRows");

let root: HTMLElement;
beforeEach(() => { store.clear(); root = document.body.appendChild(document.createElement("div")); });
afterEach(() => { render(null, root); root.remove(); S.history.value = []; S.bookmarks.value = { folders: [], items: [] }; });
const PAGE_PX = 800, ROW_PX = 34;
const count = () => root.querySelectorAll(".hist-row").length;
const page = () => { const el = root.querySelector<HTMLElement>(".int"); if (!el) throw new Error("no page"); return el; };
const box = (top: number, height: number) => ({ top, bottom: top + height, height, left: 0, right: 0, width: 0, x: 0, y: top, toJSON: () => ({}) });
beforeEach(() => {
  vi.stubGlobal("IntersectionObserver", class { observe() {} unobserve() {} disconnect() {} });
  vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockReturnValue(PAGE_PX);
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
    return this.classList.contains("int") ? box(0, PAGE_PX) : box(count() * ROW_PX - (root.querySelector(".int")?.scrollTop ?? 0), 0);
  });
});
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); });
const toEnd = () => act(() => { page().scrollTop = 400 * ROW_PX; page().dispatchEvent(new Event("scroll")); });
const search = async (placeholder: string, text: string) => {
  const input = root.querySelector<HTMLInputElement>(`input[placeholder="${placeholder}"]`);
  if (!input) throw new Error("no search");
  await act(() => { input.value = text; input.dispatchEvent(new Event("input", { bubbles: true })); });
};
const button = (text: string) => { const b = [...root.querySelectorAll<HTMLButtonElement>("button")].find((x) => x.textContent?.startsWith(text)); if (!b) throw new Error(`no ${text}`); return b; };

it("draws History as far as it is looked at, and starts over for each letter of a search", async () => {
  const now = Date.now();
  S.history.value = Array.from({ length: 900 }, (_, i) => ({ url: `https://site${i}.fixture.invalid/`, title: `Page ${i}`, visitedAt: now - (900 - i) * 1000, by: "you" as const }));
  await act(() => { render(<P.HistoryPage onOpen={() => {}} />, root); });
  expect(count()).toBe(FIRST_ROWS);
  await toEnd();
  expect(count()).toBe(400);
  for (const text of ["p", "pa", "pag"]) {
    page().scrollTop = 0;
    await search("Search history", text);
    expect(count()).toBe(FIRST_ROWS);
  }
  expect(root.querySelector(".hist-found")?.textContent).toBe("First 400 shown");
  // "Show older pages" takes the keyboard to its first page, which is drawn for it.
  button("Show older pages").focus();
  await act(() => { button("Show older pages").click(); });
  expect(document.activeElement).toBe(root.querySelectorAll(".hist-row .lnk")[400]);
}, 20_000);
