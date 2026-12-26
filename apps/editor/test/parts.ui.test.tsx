// @vitest-environment happy-dom
// "Go to a part of the file" (Labs) through the app: ⌘⇧O and the More menu open the list, moving shows each place, Enter
// stays, Escape goes back, and with the switch off nothing of it is there.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import { EditorView } from "@codemirror/view";
import { App } from "../src/App";

const TEXT = "# Spring fair\n\nHello\n\n## Rooms\n\nTwo halls\n\n## Food and drink\n\n### Coffee\n\nEnd\n";
const mocks = vi.hoisted(() => ({ write: vi.fn(), stat: vi.fn(), read: vi.fn(), list: vi.fn(), listeners: new Set<(s: Record<string, unknown>) => void>(), settings: {} as Record<string, unknown> }));
vi.mock("@mini/sdk", () => ({ mini: {
  fs: mocks, intents: { send: async () => ({ ok: true }) }, context: { workspace: "ws-parts" }, get settings() { return mocks.settings; },
  on: (name: string, fn: (s: Record<string, unknown>) => void) => { if (name !== "settings") return () => {}; mocks.listeners.add(fn); return () => { mocks.listeners.delete(fn); }; },
  handle: () => () => {}, view: {}, ui: { setTitle: () => {}, toast: () => {} },
} }));

const must = <T,>(x: T | null | undefined): T => { if (x == null) throw new Error("expected element is missing"); return x; };
let root: HTMLDivElement;
const open = async (name: string) => {
  await vi.waitFor(() => expect(root.querySelector(`.trow[title="${name}"]`)).not.toBeNull());
  await act(async () => { must(root.querySelector<HTMLElement>(`.trow[title="${name}"]`)).click(); });
  await vi.waitFor(() => expect(root.querySelector(`.tabs .tab[data-on="true"][title="${name}"]`)).not.toBeNull());
};
const flip = async (on: boolean) => { mocks.settings = { labsParts: on }; await act(async () => { for (const fn of [...mocks.listeners]) fn(mocks.settings); }); };
const editor = () => must(EditorView.findFromDOM(must(root.querySelector<HTMLElement>(".cm-editor"))));
const caretLine = () => { const s = editor().state; return s.doc.lineAt(s.selection.main.head).text; };
const panel = () => root.querySelector<HTMLElement>(".qo.parts");
const chord = async () => { const e = new KeyboardEvent("keydown", { key: "O", ctrlKey: true, shiftKey: true, bubbles: true, cancelable: true }); await act(async () => { window.dispatchEvent(e); }); return e.defaultPrevented; };
const list = async () => { await chord(); await vi.waitFor(() => expect(panel()).not.toBeNull()); };
const key = async (k: string) => { await act(async () => { must(panel()?.querySelector("input")).dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true })); }); };
const type = async (text: string) => { const i = must(panel()?.querySelector("input")); await act(async () => { i.value = text; i.dispatchEvent(new Event("input", { bubbles: true })); }); };
const rows = () => [...must(panel()).querySelectorAll(".res")].map((r) => r.querySelector(".n")?.textContent);
const at = () => panel()?.querySelector('[aria-selected="true"] .n')?.textContent;
const menuRow = async () => {
  await act(async () => { must(root.querySelector<HTMLElement>('.phead [aria-label="More"]')).click(); });
  await vi.waitFor(() => expect(document.querySelector('[role="menuitem"]')).not.toBeNull());
  return [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find((b) => b.textContent?.startsWith("Go to a part"));
};

beforeEach(async () => {
  mocks.settings = { labsParts: true }; mocks.listeners.clear();
  mocks.list.mockResolvedValue([{ name: "fair.md", kind: "file" }, { name: "plain.txt", kind: "file" }, { name: "cart.ts", kind: "file" }, { name: "items.csv", kind: "file" }]);
  mocks.stat.mockResolvedValue({ kind: "file", size: 1, mtime: 1 });
  mocks.read.mockImplementation(async (p: string) => (p.endsWith(".csv") ? "Item,,Price\nTea,1,2\n" : p.endsWith(".ts") ? "class Cart {\n  add() {}\n}\nfunction total() {}\n" : TEXT));
  root = document.createElement("div"); document.body.appendChild(root);
  await act(async () => { render(<App />, root); });
});
afterEach(() => { act(() => render(null, root)); root.remove(); localStorage.clear(); });

it("with the switch off the keys do nothing and the menu is as it was", async () => {
  await flip(false); await open("fair.md");
  expect(await chord()).toBe(false);
  expect(panel()).toBeNull();
  expect(await menuRow()).toBeUndefined();
});

it("starts at the part the caret is in, shows each place on the way, and Escape goes back", async () => {
  await open("fair.md");
  const home = TEXT.indexOf("halls");
  // happy-dom says "selectionchange" inside CodeMirror's own update while the text has the focus; a browser says it later.
  await act(async () => { editor().contentDOM.blur(); editor().dispatch({ selection: { anchor: home, head: home + 5 } }); });
  await list();
  expect(rows()).toEqual(["Spring fair", "Rooms", "Food and drink", "Coffee"]);
  expect(at()).toBe("Rooms");
  expect(editor().state.selection.main).toMatchObject({ anchor: home, head: home + 5 });
  await key("ArrowDown"); await key("ArrowDown");
  expect(caretLine()).toBe("### Coffee");
  await key("Escape");
  expect(panel()).toBeNull();
  expect(editor().state.selection.main).toMatchObject({ anchor: home, head: home + 5 });
  expect(editor().state.doc.toString()).toBe(TEXT);
});

it("typing filters with the app's own match, says what a match is under, and Enter stays there", async () => {
  await open("fair.md"); await list();
  await type("cof");
  expect(rows()).toEqual(["Coffee"]);
  expect(panel()?.querySelector(".d")?.textContent).toBe("Food and drink");
  expect(caretLine()).toBe("### Coffee");
  await type("");
  expect(caretLine()).toBe("# Spring fair");
  await type("rooms"); await key("Enter");
  expect(panel()).toBeNull();
  expect(caretLine()).toBe("## Rooms");
  await list(); await type("zzz");
  expect(panel()?.textContent).toContain("No heading matches “zzz”.");
  expect(panel()?.querySelector('[role="status"]')?.textContent).toBe("No heading matches “zzz”."); // read out too
});

it("opens from the More menu, reads code by its syntax, and says so when a file has no parts", async () => {
  await open("cart.ts");
  const row = must(await menuRow());
  await act(async () => { row.click(); });
  await vi.waitFor(() => expect(rows()).toEqual(["Cart", "add", "total"]));
  await open("plain.txt");
  expect(panel()).toBeNull();
  await list();
  expect(panel()?.textContent).toContain("This kind of file has no parts to list.");
});

it("closes when the switch is turned off or another file comes in front, and leaves Preview alone", async () => {
  await open("fair.md"); await list();
  await flip(false);
  expect(panel()).toBeNull();
  await flip(true);
  await act(async () => { must([...root.querySelectorAll<HTMLElement>('[aria-label="View"] [role="tab"]')].find((b) => b.textContent === "Preview")).click(); });
  expect(await chord()).toBe(false);
});

it("tells columns apart by their letter, since they are all on line 1", async () => {
  await open("items.csv"); await list();
  expect([...must(panel()).querySelectorAll(".res .ln")].map((r) => r.textContent)).toEqual(["column A", "column B", "column C"]);
});
