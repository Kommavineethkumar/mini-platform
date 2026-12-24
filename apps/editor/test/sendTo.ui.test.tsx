// @vitest-environment happy-dom
// "Send to…" in the Editor (src/sendTo.ts and the More menu): the selection, else the file as it is here now.
import { render } from "preact";
import { act } from "preact/test-utils";
import { EditorView } from "@codemirror/view";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { App } from "../src/App";
import { fileRequest } from "../src/sendTo";

/** How the line read, as a mark: it finds the line again when it moved (src/lineTask.ts). */
const HASH = expect.stringMatching(/^[0-9a-z]+$/);

const mocks = vi.hoisted(() => ({ write: vi.fn(), stat: vi.fn(), read: vi.fn(), list: vi.fn() }));
const send = vi.hoisted(() => vi.fn());
const toastError = vi.hoisted(() => vi.fn());
const handled = vi.hoisted(() => new Map<string, () => unknown>());
vi.mock("../src/lang", () => ({ loadLang: async () => null }));
vi.mock("@mini/sdk", () => ({ mini: {
  settings: {}, fs: mocks, kv: { get: async () => undefined, set: async () => {}, delete: async () => {} }, cap: async () => { throw new Error("no"); }, context: { workspace: "ws-a" }, view: { params: {} }, handle: (name: string, fn: () => unknown) => { handled.set(name, fn); return () => {}; },
  intents: { send }, ui: { setTitle: () => {}, toast: () => {}, toastError }, sidebar: { set: async () => 0, on: () => () => {} }, on: () => () => {},
} }));
const dispatchEvent = document.dispatchEvent.bind(document);
document.dispatchEvent = (e: Event) => (e.type === "selectionchange" ? true : dispatchEvent(e));

describe("fileRequest", () => {
  const f = { path: "src/a.ts", name: "a.ts", ext: "ts" };
  it("sends a selection as a block with its lines, and the way back to the first", () => {
    expect(fileRequest(f, "whole file", { path: f.path, startLine: 3, endLine: 5, code: "let a;" })).toEqual({ intent: "share.text", choose: true, data: {
      text: "```ts\nlet a;\n```", title: "a.ts, lines 3–5", back: { view: "main", params: { path: "src/a.ts", line: 3 } },
    } });
  });
  it("sends a whole note as written; a draft that is no file has no way back", () => {
    expect(fileRequest({ path: "n.md", name: "n.md", ext: "md" }, "# N\n- [ ] a", null, 2)?.data).toEqual({ text: "# N\n- [ ] a", title: "n.md", back: { view: "main", params: { path: "n.md", line: 2 } } });
    expect(fileRequest({ path: "draft:1", name: "Clip", ext: "", draft: true }, "hello", null)?.data).toEqual({ text: "hello", title: "Clip" });
    expect(fileRequest(f, " \n", null)).toBeNull();
  });
});

let root: HTMLDivElement;
const flush = async () => { for (let i = 0; i < 4; i++) await act(async () => { await new Promise((r) => setTimeout(r, 10)); }); };
const click = async (el: HTMLElement | null | undefined) => { expect(el).toBeTruthy(); await act(async () => { el?.click(); }); await flush(); };
const row = () => [...document.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')].find((b) => b.querySelector(".t")?.textContent?.startsWith("Send to…"));
const more = () => click(root.querySelector<HTMLElement>('.phead button[aria-label="More"]'));
beforeEach(async () => {
  localStorage.clear(); vi.clearAllMocks();
  send.mockResolvedValue({ ok: true, handler: "x" });
  const disk: Record<string, string> = { "util.ts": "export const one = 1;\nexport const two = 2;\n", "logo.png": "\u0000\u0001", "plan.md": "# Plan\n\n- [ ] Ask **Priya**\n- [ ] Pay\n" };
  const of = (p: string) => disk[p.split("/").pop() ?? ""] ?? "";
  mocks.list.mockImplementation(async () => Object.keys(disk).map((name) => ({ name, kind: "file" })));
  mocks.stat.mockImplementation(async (p: string) => ({ kind: "file", size: of(p).length, mtime: 1 }));
  mocks.read.mockImplementation(async (p: string) => of(p));
  root = document.createElement("div"); document.body.appendChild(root);
  await act(async () => { render(<App />, root); }); await flush();
});
afterEach(() => { act(() => render(null, root)); root.remove(); });
const openUtil = async () => {
  await click(root.querySelector<HTMLElement>('.trow[title="util.ts"]'));
  await vi.waitFor(() => expect(root.querySelector(".cm-editor")).toBeTruthy());
  return EditorView.findFromDOM(root.querySelector(".cm-editor") as HTMLElement) as EditorView;
};

it("has no row while no text file is open", async () => {
  await more();
  expect(document.querySelectorAll('[role="menuitem"]').length).toBeGreaterThan(0);
  expect(row()).toBeUndefined();
});

it("sends the file with what was typed, then only the selection, from the More menu, after the other places to go", async () => {
  const v = await openUtil();
  await act(async () => { v.dispatch({ changes: { from: 0, insert: "// new\n" } }); });
  await more();
  expect(row()?.previousElementSibling?.textContent).toBe("Open a terminal here");
  await click(row());
  expect(send).toHaveBeenCalledExactlyOnceWith({ intent: "share.text", choose: true, data: {
    text: "```ts\n// new\nexport const one = 1;\nexport const two = 2;\n```", title: "util.ts", back: { view: "main", params: { path: "util.ts", line: 1, hash: HASH } } } });
  await act(async () => { const l = v.state.doc.line(3); v.dispatch({ selection: { anchor: l.from, head: l.to } }); });
  await more();
  expect(row()?.textContent).toContain("Only the text you selected");
  await click(row());
  expect(send.mock.calls[1]?.[0].data).toEqual({ text: "```ts\nexport const two = 2;\n```", title: "util.ts, line 3", back: { view: "main", params: { path: "util.ts", line: 3, hash: HASH } } });
  expect(mocks.write).not.toHaveBeenCalled();
});

it("gives the keyboard back to the text when the person cancels, and says so when it fails", async () => {
  const v = await openUtil();
  const focus = vi.spyOn(v, "focus");
  send.mockResolvedValueOnce({ ok: false, handler: null, status: "cancelled" });
  await more();
  await click(row());
  expect(focus).toHaveBeenCalled();
  expect(toastError).not.toHaveBeenCalled();
  send.mockRejectedValueOnce(new Error("bridge"));
  await more();
  await click(row());
  expect(toastError).toHaveBeenCalledWith("Could not send this. Try again.");
});

it("gives the shell's card the lines selected in the code, and words picked in Preview as the file has them", async () => {
  const words = async () => handled.get("selection.words")?.();
  const v = await openUtil();
  expect(await words()).toBeNull();
  await act(async () => { const l = v.state.doc.line(2); v.dispatch({ selection: { anchor: l.from, head: l.to } }); });
  const select = (el: Node) => { const r = document.createRange(); r.selectNodeContents(el); document.getSelection()?.removeAllRanges(); document.getSelection()?.addRange(r); };
  select(v.contentDOM.querySelectorAll(".cm-line")[1] as Node);
  expect(await words()).toEqual({ text: "```ts\nexport const two = 2;\n```", title: "util.ts, line 2", back: { view: "main", params: { path: "util.ts", line: 2, hash: HASH } } });
  select(root.querySelector(".phead") as Node); // not the file's words
  expect(await words()).toBeNull();
  await click(root.querySelector<HTMLElement>('.trow[title="plan.md"]'));
  await click([...root.querySelectorAll<HTMLElement>(".phead button")].find((b) => b.textContent === "Preview"));
  await vi.waitFor(() => expect(root.querySelector("[data-preview] li")).toBeTruthy());
  select(root.querySelector("[data-preview] li") as Node);
  expect(await words()).toMatchObject({ text: "- [ ] Ask **Priya**", title: "plan.md" });
  document.getSelection()?.removeAllRanges();
});

const taskRow = () => [...document.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')].find((b) => b.querySelector(".t")?.textContent === "Add to a task…");
const foldRow = () => [...document.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')].find((b) => /^More/.test(b.querySelector(".t")?.textContent ?? ""));

it("adds the file to a task by its place and name, never what is in it, from behind More", async () => {
  await more();
  expect(taskRow()).toBeUndefined();
  await more();
  await openUtil();
  await more();
  expect(taskRow()).toBeUndefined();
  await click(foldRow());
  await click(taskRow());
  expect(send).toHaveBeenCalledExactlyOnceWith({ intent: "task.link", data: { title: "util.ts", back: { view: "main", params: { path: "util.ts" } } } });
  send.mockRejectedValueOnce(new Error("bridge"));
  await more();
  await click(foldRow());
  await click(taskRow());
  expect(toastError).toHaveBeenLastCalledWith("The Editor could not hand this file over. Try again.");
});
