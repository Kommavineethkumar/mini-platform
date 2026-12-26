// @vitest-environment happy-dom
// The Editor on Windows: a file with CRLF line endings keeps them when it is saved, names Windows refuses are answered before
// the disk is asked, and a middle click closes a tab there as everywhere.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import { EditorView } from "@codemirror/view";
import { WORKSPACE } from "../src/paths";

const mocks = vi.hoisted(() => ({ write: vi.fn(), stat: vi.fn(), read: vi.fn(), list: vi.fn(), cap: vi.fn() }));
const view = vi.hoisted(() => ({ params: undefined as unknown }));
const kv = vi.hoisted(() => ({ get: vi.fn(), set: vi.fn(), delete: vi.fn() }));
vi.mock("@mini/sdk", () => ({ mini: { fs: mocks, cap: mocks.cap, kv, context: { workspace: "ws-win" }, on: () => () => {}, handle: () => () => {}, view, ui: { setTitle: () => {}, toast: () => {} } } }));

vi.setConfig({ testTimeout: 30_000 }); // the first import of the whole app is slow on a busy computer
let root: HTMLDivElement;
const on = (platform: string) => Object.defineProperty(navigator, "platform", { value: platform, configurable: true });
const flush = async () => { await act(async () => { await new Promise((r) => setTimeout(r, 10)); }); };
const open = async (platform: string) => {
  on(platform);
  localStorage.clear();
  vi.resetModules();
  const { App } = await import("../src/App");
  mocks.list.mockResolvedValue([{ name: "desktop.ini", kind: "file" }, { name: "a.txt", kind: "file" }]);
  mocks.stat.mockResolvedValue({ kind: "file", size: 9, mtime: 1 });
  mocks.read.mockResolvedValue("one\r\ntwo\r\n");
  root = document.createElement("div"); document.body.appendChild(root);
  await act(async () => { render(<App />, root); }); await flush();
  await act(async () => { root.querySelector<HTMLElement>('.trow[title="a.txt"]')!.click(); });
  return vi.waitFor(() => {
    const el = root.querySelector<HTMLElement>(".cm-editor");
    if (!el) throw new Error("the editor is not showing yet");
    return EditorView.findFromDOM(el) as EditorView;
  });
};
const save = async (view: EditorView) => {
  await act(() => { view.dispatch({ changes: { from: 0, to: 3, insert: "ONE" } }); });
  await act(async () => { window.dispatchEvent(new KeyboardEvent("keydown", { key: "s", ctrlKey: true, metaKey: navigator.platform !== "Win32", bubbles: true, cancelable: true })); });
  await vi.waitFor(() => expect(mocks.write).toHaveBeenCalledOnce());
  return mocks.write.mock.calls[0][1];
};
beforeEach(() => { kv.get.mockReset().mockResolvedValue(undefined); mocks.write.mockReset().mockResolvedValue({}); mocks.cap.mockReset().mockResolvedValue({}); });
afterEach(() => { act(() => render(null, root)); root.remove(); on(""); });

it("keeps a file's Windows line endings when it is saved on Windows", async () => {
  const view = await open("Win32");
  expect([...root.querySelectorAll(".trow")].map((r) => r.getAttribute("title"))).toEqual(["a.txt"]); // Explorer hides desktop.ini
  expect(root.querySelector('.status [title*="line endings"]')?.getAttribute("title")).toContain("UTF-8, Windows (CRLF) line endings");
  expect(await save(view)).toBe("ONE\r\ntwo\r\n");
});

it("closes a tab with a middle click, as Mini's Browser does", async () => {
  for (const [platform, left] of [["MacIntel", 0], ["Linux x86_64", 0], ["Win32", 0]] as const) {
    await open(platform);
    const tab = root.querySelector<HTMLElement>('.tabs li.tab:not([aria-hidden])')!;
    await act(async () => { tab.dispatchEvent(new MouseEvent("auxclick", { bubbles: true, cancelable: true, button: 1 })); });
    await flush();
    expect(root.querySelectorAll('.tabs li.tab:not([aria-hidden])').length, platform).toBe(left);
    if (platform !== "Win32") { act(() => render(null, root)); root.remove(); }
  }
});

it("answers a name Windows refuses in words, without asking the disk", async () => {
  await open("Win32");
  await act(async () => { root.querySelector<HTMLElement>('[aria-label="New file"]')!.click(); });
  const dialog = () => document.querySelector('[role="dialog"]')!;
  await act(() => {
    const field = dialog().querySelector<HTMLInputElement>('input[placeholder="notes.md or plans/launch.md"]')!;
    field.value = "plan 10:30.md";
    field.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await act(async () => { [...dialog().querySelectorAll("button")].find((b) => b.textContent === "Create")!.click(); });
  expect(dialog().textContent).toContain("Windows does not allow : in a name. Try a dash instead.");
  expect(mocks.cap).not.toHaveBeenCalled();
});

it("opens a file handed over by its full Windows path, as Terminal's links and the Agent's changes do", async () => {
  on("Win32");
  localStorage.clear();
  vi.resetModules();
  const { App } = await import("../src/App");
  view.params = { path: "c:\\Users\\Pat\\mini\\src\\a.txt", line: 2 };
  mocks.list.mockResolvedValue([{ name: "src", kind: "dir" }]);
  mocks.stat.mockImplementation(async (p: string) => (p === WORKSPACE ? { exists: true, name: "Mini", kind: "dir", size: 0, mtime: 1 } : { exists: true, kind: "file", size: 9, mtime: 1 }));
  mocks.read.mockResolvedValue("one\r\ntwo\r\n");
  root = document.createElement("div"); document.body.appendChild(root);
  try {
    await act(async () => { render(<App />, root); }); await flush();
    await vi.waitFor(() => expect(root.querySelector('.tabs li.tab:not([aria-hidden])')?.getAttribute("title")).toBe("src/a.txt"));
    expect(root.textContent).not.toContain("not a drive path");
  } finally { view.params = undefined; mocks.stat.mockReset(); }
});
