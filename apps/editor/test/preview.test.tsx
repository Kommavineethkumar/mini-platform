// @vitest-environment happy-dom
// Markdown Preview through the app: the renderer is a chunk of its own (see LazyMarkdown in App.tsx), so this covers what
// the unit tests of ../src/markdown cannot: that the pane still fills, follows the buffer and hands links to the host.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import { EditorView } from "@codemirror/view";
import { App } from "../src/App";

const mocks = vi.hoisted(() => ({ write: vi.fn(), stat: vi.fn(), read: vi.fn(), list: vi.fn(), send: vi.fn() }));
vi.mock("../src/lang", () => ({ loadLang: async () => null }));
vi.mock("@mini/sdk", () => ({ mini: { fs: mocks, intents: { send: mocks.send }, context: { workspace: "ws-preview" }, on: () => () => {}, handle: () => () => {}, view: {}, ui: { setTitle: () => {}, toast: () => {} } } }));

let root: HTMLDivElement;
const click = async (el: HTMLElement | null | undefined) => {
  if (!el) throw new Error("Expected a clickable Editor control.");
  await act(async () => { el.click(); });
};
const open = async (name: string) => {
  const row = () => root.querySelector<HTMLElement>(`.trow[title="${name}"]`);
  await vi.waitFor(() => expect(row()).not.toBeNull());
  await click(row());
  await vi.waitFor(() => expect(root.querySelector(`.tabs [aria-selected="true"][title="${name}"]`)).not.toBeNull());
};
const modeTab = (label: string) => [...root.querySelectorAll<HTMLElement>('[aria-label="View"] [role="tab"]')].find((b) => b.textContent === label);
const editor = () => { const el = root.querySelector<HTMLElement>(".cm-editor"); const v = el && EditorView.findFromDOM(el); if (!v) throw new Error("no editor is mounted"); return v; };

beforeEach(async () => {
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
