// What links to this page (Labs) in History and Bookmarks: the faint count on a row, its list from the row's menu, and pages found by
// the title of a thing that links to them.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";

vi.mock("../mini", () => ({
  standalone: false, isVisible: () => true, iframeRect: async () => null, refreshRect: async () => null, hostRole: async () => null, viewId: () => "main", viewInstance: () => "i1", viewParams: () => ({}),
  ready: async () => ({ view: { id: "main", instance: "i1", slot: "pane" }, settings: {} }),
  mini: {
    hostUrl: "http://127.0.0.1:1/", context: {}, audience: {}, call: vi.fn(), on: () => () => {}, redactWidget: (data: unknown) => ({ level: "full", data, interactive: false }),
    kv: { get: async () => undefined, set: async () => {}, delete: async () => {}, list: async () => [] },
    ui: { toast: vi.fn(), toastError: vi.fn(), openView: vi.fn() }, cap: vi.fn(async () => ({})), request: vi.fn(async () => ({})),
  },
}));
const S = await import("../state");
const P = await import("./Pages");
const { buildPageLinks } = await import("../core/pageLinks");
const { pageLinksIndex } = await import("../pageLinks");
const { mini } = await import("../mini");

const PIER = "https://pier.fixture.invalid/times", FERRY = "https://ferry.fixture.invalid/map";
let root: HTMLElement;
const settle = () => new Promise((r) => setTimeout(r, 20));
const lists = [
  ["History", (viewer?: object) => h(P.HistoryPage, { onOpen() {}, viewer } as never), "Search history"],
  ["Bookmarks", (viewer?: object) => h(P.BookmarksPage, { onOpen() {}, viewer } as never), "Search bookmarks"],
] as const;
const titles = () => [...root.querySelectorAll(".hist-row .ti")].map((el) => el.textContent);
const notes = () => [...root.querySelectorAll(".hist-row")].map((el) => el.querySelector(".hist-linked")?.textContent ?? "");
const row = (title: string) => [...root.querySelectorAll<HTMLButtonElement>(".hist-row .lnk")].find((el) => el.querySelector(".ti")?.textContent === title);
const items = () => [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')];
const menu = async (title: string) => { await act(async () => { row(title)?.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: 40, clientY: 60 })); }); };
const search = async (placeholder: string, text: string) => {
  const field = root.querySelector<HTMLInputElement>(`input[placeholder="${placeholder}"]`);
  if (!field) throw new Error("no search");
  await act(async () => { field.value = text; field.dispatchEvent(new Event("input", { bubbles: true })); await settle(); });
};

beforeEach(() => {
  root = document.body.appendChild(document.createElement("div"));
  S.history.value = [{ url: FERRY, title: "Ferry map", visitedAt: Date.now(), by: "you" }, { url: PIER, title: "Opening times", visitedAt: Date.now() + 1, by: "you" }];
  S.bookmarks.value = { folders: [], items: [{ id: "p", url: PIER, title: "Opening times", folder: null, addedAt: 1 }, { id: "f", url: FERRY, title: "Ferry map", folder: null, addedAt: 2 }] };
  pageLinksIndex.value = buildPageLinks([{ appId: "dev.mini.notes", appName: "Notes", items: ["Harbor walk", "Sunday plan"].map((title, i) => ({ id: `n${i}`, title, kind: "Note", open: { view: "main", params: { noteId: `n${i}` } }, pages: [PIER] })) }]);
});
afterEach(() => { render(null, root); document.body.innerHTML = ""; pageLinksIndex.value = null; S.history.value = []; S.bookmarks.value = { folders: [], items: [] }; vi.clearAllMocks(); });

for (const [name, page, placeholder] of lists) {
  const draw = (viewer?: object) => act(async () => { render(page(viewer), root); await settle(); });

  it(`${name}: a linked page wears the count as words, with no button of its own`, async () => {
    await draw();
    expect(titles()).toEqual(["Opening times", "Ferry map"]);
    expect(notes()).toEqual(["2 in Notes", ""]);
    expect(root.querySelector(".hist-linked")?.getAttribute("title")).toBe("2 things in Notes link to this page");
    expect(root.querySelector(".hist-linked button, button.hist-linked")).toBeNull();
  });

  it(`${name}: the row's menu opens the same list, and a press opens the thing`, async () => {
    await draw();
    await menu("Ferry map");
    expect(items().map((el) => el.textContent)).not.toContain("Links to this page");
    await act(async () => { document.activeElement?.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })); await settle(); });
    await menu("Opening times");
    await act(async () => { items().find((el) => el.textContent === "Links to this page")?.click(); await settle(); });
    const list = () => document.querySelector('[role="menu"][aria-label="Links to this page"]');
    await vi.waitFor(() => expect(list()).not.toBeNull());
    expect(items().map((el) => el.textContent)).toEqual(["Harbor walk, Note", "Sunday plan, Note"]);
    await act(async () => { items()[0]?.click(); await settle(); });
    expect(mini.ui.openView).toHaveBeenCalledExactlyOnceWith({ app: "dev.mini.notes", view: "main", slot: "pane", params: { noteId: "n0" } });
    expect(list()).toBeNull();
  });

  it(`${name}: the search finds a page by the title of a note that links to it, and says which`, async () => {
    await draw();
    await search(placeholder, "harbor");
    expect(titles()).toEqual(["Opening times"]);
    expect(notes()).toEqual(["Harbor walk"]);
    await search(placeholder, "ferry");
    expect(titles()).toEqual(["Ferry map"]);
    expect(notes()).toEqual([""]);
  });

  it(`${name}: in a private tab or the Agent's, and with the switch off, there is no count and no such search`, async () => {
    for (const viewer of [{ private: true }, { agent: true }, undefined]) {
      if (!viewer) pageLinksIndex.value = null;
      await draw(viewer);
      expect(notes()).toEqual(["", ""]);
      await search(placeholder, "harbor");
      expect(titles()).toEqual([]);
      render(null, root);
    }
  });
}
