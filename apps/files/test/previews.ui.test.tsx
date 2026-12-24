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
  read: vi.fn(), openView: vi.fn(), send: vi.fn(async () => ({ ok: true })), entries: [] as unknown[],
}));
vi.mock("../src/api", () => ({ explain: String, api: {
  list: async (path: string) => ({ path, entries: h.entries }),
  read: async (path: string) => ({ path, preview: previewOf(path, path.endsWith(".md") ? TEXT : "", path === "big.jpg" ? 11 * 1024 * 1024 : 100), revision: "r" }),
  recent: async () => ({ items: [] }), bookmarks: async () => ({ bookmarks: [] }),
} }));
vi.mock("@mini/sdk", () => ({ mini: {
  get settings() { return h.settings; }, get context() { return { workspace: h.workspace }; }, view: { params: {}, slot: "full-page" },
  on: (name: string, fn: (v: unknown) => void) => { const set = h.listeners.get(name) ?? new Set(); set.add(fn); h.listeners.set(name, set); return () => { set.delete(fn); }; },
  handle: () => () => {}, ui: { setTitle: () => {}, openView: h.openView, toast: () => {}, toastError: () => {} }, intents: { send: h.send },
  fs: { watch: async () => () => {}, read: h.read },
} }));
if (!globalThis.ResizeObserver) globalThis.ResizeObserver = class { observe() {} disconnect() {} unobserve() {} } as unknown as typeof ResizeObserver;

const flip = (on: boolean) => act(async () => { h.settings = { labsPreviews: on }; for (const fn of h.listeners.get("settings") ?? []) fn(h.settings); });
let root: HTMLDivElement;
const made: string[] = [], revoked: string[] = [];
beforeEach(() => {
  h.settings = {}; h.workspace = "one"; h.entries = [file("plan.md"), file("a.png"), file("b.svg"), file("big.jpg", 11 * 1024 * 1024)];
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

it("shows nothing new while it is off, and follows the switch both ways while Files is open", async () => {
  await mount();
  expect(root.querySelector("pre.markdown")?.textContent).toBe(TEXT);
  expect(root.querySelector(".outline button, .pv")).toBeNull();
  expect(button("Pictures")).toBeUndefined();
  await press(row("a.png"));
  expect(root.textContent).toContain("To see pictures here, turn on “See files, not just names” in Labs.");
  await press(button("Open Labs"));
  expect(h.openView).toHaveBeenCalledExactlyOnceWith({ app: "core", view: "settings", params: { section: "labs", row: "lab-filepreviews" } });
  expect(h.read).not.toHaveBeenCalled();

  await flip(true);
  await vi.waitFor(() => expect(root.querySelector(".pv-stage img")).toBeTruthy());
  expect(button("Open Labs")).toBeUndefined();
  await press(button("Pictures"));
  expect(root.querySelector('ul[aria-label="Pictures"]')).toBeTruthy();
  await flip(false);
  expect(root.querySelector(".pv, .pv-grid")).toBeNull();
  expect(button("All")?.getAttribute("aria-pressed")).toBe("true");
  expect(row("plan.md")).toBeTruthy();
  expect(new Set(revoked)).toEqual(new Set(made));
});

it("does not lose an edit when it is switched on", async () => {
  await mount();
  await press(button("Edit"));
  const area = root.querySelector("textarea");
  await act(() => { if (area) { area.value = "mine"; area.dispatchEvent(new Event("input", { bubbles: true })); } });
  await flip(true);
  expect(root.querySelector("textarea")).toBe(area);
  expect(root.querySelector("textarea")?.value).toBe("mine");
});

it("lays Markdown out from plain elements, and opens links the way other apps do", async () => {
  h.settings = { labsPreviews: true };
  await mount();
  const page = root.querySelector(".pv-page");
  expect(page?.querySelector("h1")?.textContent).toBe("Plan");
  expect(page?.querySelector("b")).toBeNull();
  expect(page?.textContent).toContain("<b>raw</b>");
  expect(page?.querySelectorAll("a")).toHaveLength(1);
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
  h.settings = { labsPreviews: true };
  await mount();
  let late: (v: string) => void = () => {};
  h.read.mockImplementationOnce(() => new Promise((ok) => { late = ok; }));
  await press(row("a.png"));
  await vi.waitFor(() => expect(h.read).toHaveBeenCalledWith(`${WORKSPACE}/a.png`, { encoding: "base64" }));
  await press(row("b.svg"));
  await vi.waitFor(() => expect(root.querySelector(".pv-stage img")?.getAttribute("alt")).toBe("b.svg"));
  await act(async () => { late(btoa("old")); });
  expect(made).toHaveLength(1);

  await press(row("big.jpg"));
  await vi.waitFor(() => expect(root.textContent).toContain("It is 11.0 MB, and Files can show pictures up to 10 MB."));
  expect(h.read).toHaveBeenCalledTimes(2);
  h.read.mockImplementationOnce(async () => { h.workspace = "two"; return btoa("other"); });
  await press(row("a.png"));
  await vi.waitFor(() => expect(root.textContent).toContain("The workspace changed. Pick the picture again."));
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
