// @vitest-environment happy-dom
// The formatting bar over a Markdown file, and a pasted picture: kept beside the file and linked, or the text left as it was.
import { undo } from "@codemirror/commands";
import { EditorView } from "@codemirror/view";
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { App } from "../src/App";

const m = vi.hoisted(() => ({ write: vi.fn(), stat: vi.fn(), read: vi.fn(), list: vi.fn(), cap: vi.fn(), toast: vi.fn(), wrong: vi.fn(), update: vi.fn(async () => {}) }));
vi.mock("../src/lang", () => ({ loadLang: async () => null }));
vi.mock("@mini/sdk", () => ({ mini: {
  settings: {}, fs: m, cap: m.cap, context: { workspace: "ws-a" }, view: { params: {} }, handle: () => () => {}, updateSettings: m.update,
  ui: { setTitle: () => {}, toast: m.toast, toastError: m.wrong }, on: () => () => {},
} }));
// happy-dom fires "selectionchange" synchronously while CodeMirror writes the DOM selection (see reopen.test.tsx).
const dispatchEvent = document.dispatchEvent.bind(document);
document.dispatchEvent = (e: Event) => (e.type === "selectionchange" ? true : dispatchEvent(e));

let root: HTMLDivElement;
const disk: Record<string, string> = { "trip.md": "See \n\n| a | b |\n|---|---|\n| 1 | 2 |\n", "code.ts": "const a = 1\n" };
const leaf = (p: string) => p.split("/").pop() ?? "";
const flush = async () => { for (let i = 0; i < 6; i++) await act(async () => { await new Promise((r) => setTimeout(r, 10)); }); };
const view = (): EditorView => { const v = EditorView.findFromDOM(root.querySelector<HTMLElement>(".cm-editor") as HTMLElement); if (!v) throw new Error("the editor is not on screen"); return v; };
const text = () => view().state.doc.toString();
const open = async (name: string) => { await act(async () => { root.querySelector<HTMLElement>(`.trow[title="${name}"]`)?.click(); }); await vi.waitFor(() => { expect(text()).toBe(disk[name]); }); await flush(); };
const to = async (pos: number) => { await act(async () => { view().dispatch({ selection: { anchor: pos } }); }); await flush(); };
const names = () => [...root.querySelectorAll(".md-bar button")].map((b) => b.getAttribute("aria-label") ?? b.textContent);
const paste = async (file: File) => {
  const e = new Event("paste", { bubbles: true, cancelable: true });
  Object.assign(e, { clipboardData: { files: [file], getData: () => "" } });
  await act(async () => { view().contentDOM.dispatchEvent(e); }); await flush();
};

beforeEach(async () => {
  localStorage.clear(); for (const f of Object.values(m)) f.mockClear();
  m.list.mockImplementation(async (p: string) => (leaf(p) === "images" ? [{ name: "trip-1.png", kind: "file" }] : [...Object.keys(disk).map((name) => ({ name, kind: "file" })), { name: "images", kind: "dir" }]));
  m.stat.mockImplementation(async (p: string) => ({ kind: "file", size: disk[leaf(p)]?.length ?? 0, mtime: 1 }));
  m.read.mockImplementation(async (p: string) => disk[leaf(p)] ?? "");
  m.cap.mockImplementation(async () => ({}));
  root = document.body.appendChild(document.createElement("div"));
  await act(async () => { render(<App />, root); }); await flush();
});
afterEach(() => { act(() => render(null, root)); root.remove(); });

it("is there for a Markdown file alone, says what the line is, and turns to the table the caret is in", async () => {
  await open("trip.md");
  await vi.waitFor(() => { expect(names()).toEqual(["Style of the line: Text", "List", "Numbered list", "Tasks", "Link to a file", "Insert"]); });
  await act(async () => { root.querySelector<HTMLElement>('.md-bar button[aria-label="Tasks"]')?.click(); }); await flush();
  expect(text().split("\n")[0]).toBe("- [ ] See ");
  expect(root.querySelector('.md-bar button[aria-label="Tasks"]')?.getAttribute("aria-pressed")).toBe("true");
  await to(text().indexOf("| 1") + 2);
  expect(names()).toEqual(["Table, 2 columns and 1 row", "Row", "Column", "Align the column left", "Align the column to the centre", "Align the column right", "Insert"]);
  await act(async () => { root.querySelector<HTMLElement>('.md-bar button[aria-label="Align the column right"]')?.click(); }); await flush();
  expect(text()).toContain("|   a | b   |\n| --: | --- |\n|   1 | 2   |");
  await open("code.ts");
  expect(names()).toEqual([]);
});

it("keeps a pasted picture beside the file, and one Undo takes back the link alone", async () => {
  await open("trip.md");
  await to(4);
  await paste(new File(["abc"], "image.png", { type: "image/png" }));
  await vi.waitFor(() => { expect(text().split("\n")[0]).toBe("See ![trip 2](images/trip-2.png)"); });
  expect(m.cap).toHaveBeenCalledWith("host.fs", "create", { path: ["$", "{workspace}/images/trip-2.png"].join(""), content: btoa("abc"), encoding: "base64", createDirs: true });
  expect(m.toast).toHaveBeenLastCalledWith("Picture saved as images/trip-2.png");
  await act(async () => { undo(view()); });
  expect(text()).toBe(disk["trip.md"]);
  expect(m.toast).toHaveBeenLastCalledWith("The link is taken back. The picture is still at images/trip-2.png");
});

it("leaves the text as it was when the picture could not be kept, and says why", async () => {
  await open("trip.md");
  m.cap.mockImplementation(async (_cap: string, op: string) => { if (op === "create") throw Object.assign(new Error("no"), { code: "network_error" }); return {}; });
  await paste(new File(["abc"], "image.png", { type: "image/png" }));
  await vi.waitFor(() => { expect(m.wrong).toHaveBeenLastCalledWith("The picture was not added. Can't reach Mini right now. Is it still running?"); });
  expect(text()).toBe(disk["trip.md"]);
  expect(root.querySelector(".cm-picture-saving")).toBeNull();
});
