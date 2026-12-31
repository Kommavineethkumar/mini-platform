// @vitest-environment happy-dom
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { App } from "../src/App";
import { previewOf } from "../src/core";
import { WORKSPACE } from "../src/policy";

const TEXT = "# Plan\n\nSee [notes](notes.md), [site](https://example.com) and [bad](javascript:alert(1)).\n\n<b>raw</b>\n\n## Next\n\n- [x] one\n";
const file = (path: string, size = 100) => ({ path, name: path, kind: "file", size, mtime: 1, hidden: false, blocked: false });
const h = vi.hoisted(() => ({
  settings: {} as Record<string, unknown>, workspace: "one", listeners: new Map<string, Set<(v: unknown) => void>>(),
  read: vi.fn(), send: vi.fn(async () => ({ ok: true })), entries: [] as unknown[],
}));
vi.mock("../src/api", () => ({ explain: String, api: {
  list: async (path: string) => ({ path, entries: h.entries }),
  read: async (path: string) => ({ path, preview: previewOf(path, path.endsWith(".md") ? TEXT : "", path === "big.jpg" ? BIG.size : 100), revision: "r" }),
  recent: async () => ({ items: [] }), bookmarks: async () => ({ bookmarks: [] }),
} }));
vi.mock("@mini/sdk", () => ({ mini: {
  get settings() { return h.settings; }, get context() { return { workspace: h.workspace }; }, view: { params: {}, slot: "full-page" },
  on: (name: string, fn: (v: unknown) => void) => { const set = h.listeners.get(name) ?? new Set(); set.add(fn); h.listeners.set(name, set); return () => { set.delete(fn); }; },
  handle: () => () => {}, ui: { setTitle: () => {}, toast: () => {}, toastError: () => {} }, intents: { send: h.send },
  fs: { watch: async () => () => {}, read: h.read },
} }));
if (!globalThis.ResizeObserver) globalThis.ResizeObserver = class { observe() {} disconnect() {} unobserve() {} } as unknown as typeof ResizeObserver;

const flip = (on: boolean) => act(async () => { h.settings = { labsPreviews: on }; for (const fn of h.listeners.get("settings") ?? []) fn(h.settings); });
const BIG = { size: 11 * 1024 * 1024 };
let root: HTMLDivElement;
const made: string[] = [], revoked: string[] = [];
beforeEach(() => {
  BIG.size = 11 * 1024 * 1024; h.settings = {}; h.workspace = "one"; h.entries = [file("plan.md"), file("a.png"), file("b.svg"), file("big.jpg", 11 * 1024 * 1024)];
  h.read.mockReset(); h.read.mockResolvedValue(btoa("bytes")); h.send.mockClear(); made.length = revoked.length = 0;
  URL.createObjectURL = () => { const u = `blob:${made.length}`; made.push(u); return u; };
  URL.revokeObjectURL = (u) => { revoked.push(u); };
  vi.stubGlobal("IntersectionObserver", undefined);
  root = document.createElement("div"); document.body.append(root);
});
afterEach(() => { act(() => render(null, root)); root.remove(); h.listeners.clear(); });
const mount = async () => { await act(async () => { render(<App />, root); }); await vi.waitFor(() => expect(root.querySelector(".text-preview")).toBeTruthy()); };
const press = (el: Element | null | undefined) => act(async () => { (el as HTMLElement).click(); });
const row = (name: string) => [...root.querySelectorAll(".file-row")].find((r) => r.textContent?.includes(name));
const button = (name: string, within: ParentNode = root) => [...within.querySelectorAll("button")].find((b) => b.textContent === name || b.getAttribute("aria-label") === name);

it("shows a picture and a Markdown page with no switch on, and keeps the grid for its lab", async () => {
  await mount();
  expect(root.querySelector(".pv-page h1")?.textContent).toBe("Plan");
  expect(button("Pictures")).toBeUndefined();
  await press(row("a.png"));
  await vi.waitFor(() => expect(root.querySelector(".pv-stage img")?.getAttribute("alt")).toBe("a.png"));

  await flip(true);
  await press(button("Pictures"));
  expect(root.querySelector('ul[aria-label="Pictures"]')).toBeTruthy();
  await flip(false);
  expect(root.querySelector(".pv-grid")).toBeNull();
  expect(root.querySelector(".pv-stage img")).toBeTruthy();
  expect(button("All")?.getAttribute("aria-pressed")).toBe("true");
  expect(row("plan.md")).toBeTruthy();
  act(() => render(null, root));
  expect(new Set(revoked)).toEqual(new Set(made));
});

it("edits the text itself, and says plainly why a broken picture is not shown", async () => {
  await mount();
  await press(button("Edit"));
  expect(root.querySelector("textarea")?.value).toBe(TEXT);
  expect(root.querySelector(".pv")).toBeNull();
  await press(button("Cancel"));
  await press(row("b.svg"));
  await vi.waitFor(() => expect(root.querySelector(".pv-stage img")).toBeTruthy());
  // An SVG is only ever a picture: a blob in an <img>, where nothing in it can run.
  expect(root.querySelector<HTMLImageElement>(".pv-stage img")?.src).toMatch(/^blob:/);
  expect(root.querySelector(".pv-stage :is(svg, object, iframe)")).toBeNull();
  await act(() => { root.querySelector(".pv-stage img")?.dispatchEvent(new Event("error")); });
  expect(root.querySelector(".pv")?.textContent).toContain("This picture can't be shown");
  expect(root.querySelector(".pv")?.textContent).toContain("The file may be damaged");
});

it("lays Markdown out from plain elements, and opens links the way other apps do", async () => {
  await mount();
  const page = root.querySelector(".pv-page");
  expect(page?.querySelector("h1")?.textContent).toBe("Plan");
  expect(page?.querySelector("b")).toBeNull();
  expect(page?.textContent).toContain("<b>raw</b>");
  expect(page?.querySelectorAll("a")).toHaveLength(1);
  // This read came without the mark of what it read, so nothing may be written over it.
  expect(page?.querySelector<HTMLInputElement>('input[type="checkbox"]')?.disabled).toBe(true);
  await press(page?.querySelector("a"));
  expect(h.send).toHaveBeenCalledWith({ intent: "open.url", data: { url: "https://example.com" } });
  await act(() => { button("Next", root.querySelector(".pv-outline") as Element)?.click(); });
  expect(document.activeElement?.textContent).toBe("Next");
  await press(button("Text"));
  expect(root.querySelector("pre.markdown")?.textContent).toBe(TEXT);
  await press(button("Page"));
  await press(button("notes", root.querySelector(".pv-page") as Element));
  await vi.waitFor(() => expect(root.querySelector(".preview-title h2")?.textContent).toBe("notes.md"));
});

it("reads a picture once, drops a late answer, and does not read one that is too large or in another workspace", async () => {
  await mount();
  let late: (v: string) => void = () => {};
  h.read.mockImplementationOnce(() => new Promise((ok) => { late = ok; }));
  await press(row("a.png"));
  await vi.waitFor(() => expect(h.read).toHaveBeenCalledWith(`${WORKSPACE}/a.png`, { encoding: "base64" }));
  await press(row("b.svg"));
  await vi.waitFor(() => expect(root.querySelector(".pv-stage img")?.getAttribute("alt")).toBe("b.svg"));
  await act(async () => { late(btoa("old")); });
  expect(made).toHaveLength(1);

  BIG.size = 81 * 1024 * 1024;
  await press(row("big.jpg"));
  await vi.waitFor(() => expect(root.textContent).toContain("It is 81.0 MB, and Files can show pictures up to 80 MB."));
  expect(h.read).toHaveBeenCalledTimes(2);
  h.read.mockImplementationOnce(async () => { h.workspace = "two"; return btoa("other"); });
  await press(row("a.png"));
  await vi.waitFor(() => expect(root.textContent).toContain("The workspace changed. Pick the picture again."));
});

it("reads a camera's photo over 10 MB in pieces, and says so when it changed on the way", async () => {
  await mount();
  const sizes: number[] = [], blob = vi.spyOn(globalThis, "Blob").mockImplementation(((parts: Uint8Array[]) => { sizes.push(parts[0].length); return {}; }) as never);
  const piece = (size: number) => async (_: string, o: { offset: number; length: number }) => ({ data: btoa("x".repeat(Math.min(o.length, size - o.offset))), size, eof: o.offset + o.length >= size });
  h.read.mockImplementation(piece(BIG.size));
  await press(row("big.jpg"));
  await vi.waitFor(() => expect(root.querySelector(".pv-stage img")?.getAttribute("alt")).toBe("big.jpg"));
  expect(sizes).toEqual([BIG.size]);
  expect(h.read.mock.calls.map(([, o]) => o.offset)).toEqual([0, 8 * 1024 * 1024]);
  await press(row("a.png"));
  h.read.mockReset(); h.read.mockImplementationOnce(piece(BIG.size)).mockImplementation(piece(BIG.size - 5));
  await press(row("big.jpg"));
  await vi.waitFor(() => expect(root.textContent).toContain("It changed while Files was reading it."));
  expect(button("Try again")).toBeDefined();
  blob.mockRestore();
});

it("offers the grid only in a folder with pictures, and says which cannot be shown", async () => {
  h.settings = { labsPreviews: true };
  await mount();
  await press(button("Pictures"));
  const tiles = () => [...root.querySelectorAll(".pv-tile")];
  await vi.waitFor(() => expect(root.querySelectorAll(".pv-thumb img")).toHaveLength(2));
  expect(tiles().map((t) => t.getAttribute("aria-label"))).toEqual(["a.png", "b.svg", "big.jpg. Too large to show"]);
  expect(tiles().map((t) => t.getAttribute("tabindex"))).toEqual(["0", "-1", "-1"]);
  expect(h.read.mock.calls.some(([p]) => String(p).includes("big.jpg"))).toBe(false);
  await act(() => { root.querySelector(".pv-thumb img")?.dispatchEvent(new Event("error")); });
  expect(tiles()[0].getAttribute("aria-label")).toBe("a.png. Can't be shown");
  await press(tiles()[1]);
  await vi.waitFor(() => expect(root.querySelector(".preview-title h2")?.textContent).toBe("b.svg"));
  expect(root.querySelector(".pv-grid")).toBeTruthy();
  // The filter box points at the list of rows only while it is there.
  const box = () => root.querySelector('[role="combobox"]');
  expect([box()?.getAttribute("aria-expanded"), box()?.hasAttribute("aria-controls"), box()?.hasAttribute("aria-activedescendant")]).toEqual(["false", false, false]);
  await press(button("All"));
  expect(root.querySelector(`[id="${box()?.getAttribute("aria-controls")}"]`)?.getAttribute("role")).toBe("listbox");
  act(() => render(null, root));
  h.entries = [file("plan.md")];
  await mount();
  expect(button("Pictures")).toBeUndefined();
});

it("opens a very long page as text, and lays it out on a press", async () => {
  const { PageView } = await import("../src/previews/PageView");
  const text = `# Long\n\n${"Words and more words. ".repeat(10_000)}\n`;
  await act(() => render(<PageView path="long.md" text={text} size={text.length} openFile={() => {}} />, root));
  expect(root.querySelector("pre.markdown")).toBeTruthy();
  await press(button("Page"));
  expect(root.querySelector(".pv-page h1")?.textContent).toBe("Long");
  await act(() => render(<PageView key="next" path="short.md" text="# Short" size={7} openFile={() => {}} />, root));
  expect(root.querySelector(".pv-page h1")?.textContent).toBe("Short");
});

it("puts a shell block's commands at a prompt in the page's folder, one at a time, and leaves other code as it was", async () => {
  const sent: unknown[] = [];
  const { PageView } = await import("../src/previews/PageView");
  h.send.mockImplementation((async (x: unknown) => { sent.push(x); return { ok: true }; }) as never);
  const text = "```bash\nnpm ci\nnpm test\n```\n\n```ts\nconst a = 1;\n```\n";
  await act(() => render(<PageView path="apps/cart/README.md" text={text} size={9} openFile={() => {}} />, root));
  expect(root.querySelectorAll(".mk-shell")).toHaveLength(1);
  await press([...root.querySelectorAll(".mk-shell button")].find((b) => b.getAttribute("aria-label")?.startsWith("Put the first of 2 commands in Terminal")));
  await vi.waitFor(() => expect(root.querySelector(".mk-shell-next")?.textContent).toContain("npm test"));
  await press(root.querySelector(".mk-shell-next"));
  const steps = expect.any(String), cwd = `${WORKSPACE}/apps/cart`;
  expect(sent).toEqual([{ intent: "open.terminal", data: { cwd, command: "npm ci", steps } }, { intent: "open.terminal", data: { cwd, command: "npm test", steps } }]);
  // A copy from elsewhere has no folder here to run anything in.
  await act(() => render(<PageView path="" text={text} size={9} />, root));
  expect(root.querySelector(".mk-shell")).toBeNull();
});
