// @vitest-environment happy-dom
// Markdown Preview through the app: the renderer is a chunk of its own (see LazyMarkdown in App.tsx), so this covers what
// the unit tests of ../src/markdown cannot: that the pane still fills, follows the buffer and hands links to the host.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import { undo } from "@codemirror/commands";
import { EditorView } from "@codemirror/view";
import { App } from "../src/App";

const mocks = vi.hoisted(() => ({ write: vi.fn(), stat: vi.fn(), read: vi.fn(), list: vi.fn(), send: vi.fn(), toast: vi.fn() }));
vi.mock("../src/lang", () => ({ loadLang: async () => null }));
vi.mock("@mini/sdk", () => ({ mini: { fs: mocks, intents: { send: mocks.send }, context: { workspace: "ws-preview" }, on: () => () => {}, handle: () => () => {}, view: {}, ui: { setTitle: () => {}, toast: mocks.toast } } }));

let root: HTMLDivElement;
const click = async (el: HTMLElement | null | undefined) => {
  if (!el) throw new Error("Expected a clickable Editor control.");
  await act(async () => { el.click(); });
};
const open = async (name: string) => {
  const row = () => root.querySelector<HTMLElement>(`.trow[title="${name}"]`);
  await vi.waitFor(() => expect(row()).not.toBeNull());
  await click(row());
  await vi.waitFor(() => expect(root.querySelector(`.tabs [data-on="true"][title="${name}"]`)).not.toBeNull());
};
const modeTab = (label: string) => [...root.querySelectorAll<HTMLElement>('[aria-label="View"] [role="tab"]')].find((b) => b.textContent === label);
const editor = () => { const el = root.querySelector<HTMLElement>(".cm-editor"); const v = el && EditorView.findFromDOM(el); if (!v) throw new Error("no editor is mounted"); return v; };

beforeEach(async () => {
  localStorage.clear(); // a draft another test left
  mocks.toast.mockReset();
  mocks.list.mockResolvedValue([{ name: "notes.md", kind: "file" }, { name: "page.mdx", kind: "file" }, { name: "plain.txt", kind: "file" }]);
  mocks.stat.mockResolvedValue({ kind: "file", size: 1, mtime: 1 });
  mocks.read.mockResolvedValue("# Notes\n\nSome **bold** text and [a link](https://example.com/docs).\n");
  mocks.send.mockReset().mockResolvedValue({ ok: true });
  root = document.createElement("div"); document.body.appendChild(root);
  await act(async () => { render(<App />, root); });
});
afterEach(() => { act(() => render(null, root)); root.remove(); });

it("renders a Markdown file in Preview and sends its links to the host", async () => {
  await open("notes.md");
  await click(modeTab("Preview"));
  const pane = root.querySelector<HTMLElement>('[aria-label="Preview of notes.md"]');
  expect(pane?.tabIndex).toBe(0);
  await vi.waitFor(() => expect(pane?.querySelector(".md h1")?.textContent).toBe("Notes"));
  expect(pane?.querySelector(".md strong")?.textContent).toBe("bold");
  await click(pane?.querySelector<HTMLElement>(".md a"));
  expect(mocks.send).toHaveBeenCalledWith({ intent: "open.url", data: { url: "https://example.com/docs" } });
});

it("shows the edited buffer, and Edit brings the same editor back", async () => {
  await open("notes.md");
  const view = editor();
  await act(async () => { view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: "## Changed\n" } }); });
  await click(modeTab("Preview"));
  await vi.waitFor(() => expect(root.querySelector(".md h2")?.textContent).toBe("Changed"));
  expect(root.querySelector(".md h1")).toBeNull();
  await click(modeTab("Edit"));
  expect(root.querySelector(".md")).toBeNull();
  expect(editor()).toBe(view);
  expect(view.state.doc.toString()).toBe("## Changed\n");
});

it("offers Preview for .mdx and not for other text", async () => {
  await open("page.mdx");
  expect(modeTab("Preview")).toBeTruthy();
  await open("plain.txt");
  expect(modeTab("Edit")).toBeTruthy();
  expect(modeTab("Preview")).toBeUndefined();
});

const pane = () => root.querySelector<HTMLElement>('[role="region"][aria-label^="Preview of"]');

it("ticks a task in the text, one step to undo, and clears it again", async () => {
  mocks.read.mockResolvedValue("# To do\n\n- [ ] Ask Ana\n- [x] Book\n");
  await open("notes.md");
  const view = editor();
  await click(modeTab("Preview"));
  await vi.waitFor(() => expect(pane()?.querySelectorAll("input")).toHaveLength(2));
  const box = () => pane()?.querySelector<HTMLInputElement>('input[aria-label="Ask Ana"]');
  await click(box());
  expect(view.state.doc.line(3).text).toBe("- [x] Ask Ana");
  expect(box()?.checked).toBe(true);
  expect(root.querySelector(".status")?.textContent).toContain("Unsaved");
  await click(pane()?.querySelector<HTMLInputElement>('input[aria-label="Book"]'));
  expect(view.state.doc.line(4).text).toBe("- [ ] Book");
  await click(box());
  expect(view.state.doc.line(3).text).toBe("- [ ] Ask Ana");
  expect(mocks.write).not.toHaveBeenCalled();
  await act(async () => { undo(view); });
  expect(view.state.doc.line(3).text).toBe("- [x] Ask Ana");
});

it("opens the file a link names, at its heading, and stays in Preview", async () => {
  mocks.read.mockImplementation(async (p: string) => (p.endsWith("notes.md") ? "See [the page](./page.mdx#dates) and [out](../x.md).\n" : "# Page\n\n## Dates\n\nMonday\n"));
  await open("notes.md");
  await click(modeTab("Preview"));
  await vi.waitFor(() => expect(pane()?.querySelectorAll(".md a")).toHaveLength(2));
  await click(pane()?.querySelectorAll<HTMLElement>(".md a")[1]);
  expect(mocks.toast).toHaveBeenLastCalledWith("That link goes outside the workspace folder.");
  await click(pane()?.querySelector<HTMLElement>(".md a"));
  await vi.waitFor(() => expect(pane()?.getAttribute("aria-label")).toBe("Preview of page.mdx"));
  await vi.waitFor(() => expect(document.activeElement?.textContent).toBe("Dates"));
  expect(mocks.send).not.toHaveBeenCalled();
});

it("opens a file without a heading at its top, however far down the last one was read", async () => {
  mocks.read.mockImplementation(async (p: string) => (p.endsWith("notes.md") ? "See [the page](page.mdx).\n" : "# Page\n"));
  await open("notes.md");
  await click(modeTab("Preview"));
  await vi.waitFor(() => expect(pane()?.querySelector(".md a")).not.toBeNull());
  const body = pane();
  if (body) body.scrollTop = 400;
  await click(pane()?.querySelector<HTMLElement>(".md a"));
  await vi.waitFor(() => expect(pane()?.getAttribute("aria-label")).toBe("Preview of page.mdx"));
  await vi.waitFor(() => expect(pane()?.scrollTop).toBe(0));
});

it("says so when the heading or the file is not there", async () => {
  mocks.read.mockResolvedValue("See [below](#gone) and [a file](gone.md).\n");
  await open("notes.md");
  await click(modeTab("Preview"));
  await vi.waitFor(() => expect(pane()?.querySelectorAll(".md a")).toHaveLength(2));
  await click(pane()?.querySelector<HTMLElement>(".md a"));
  expect(mocks.toast).toHaveBeenLastCalledWith("That heading is not in this file.");
  mocks.stat.mockResolvedValue({ exists: false });
  await click(pane()?.querySelectorAll<HTMLElement>(".md a")[1]);
  await vi.waitFor(() => expect(root.textContent).toContain("gone.md does not exist."));
  expect(pane()?.getAttribute("aria-label")).toBe("Preview of notes.md");
});
