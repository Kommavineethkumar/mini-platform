// @vitest-environment happy-dom
// Everyday file comforts through the app: a picture is drawn, a large text is read only, a file says how its lines end and can be
// put right, and the file tree keeps step with the file in front.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import { undo } from "@codemirror/commands";
import { EditorView } from "@codemirror/view";
import { App } from "../src/App";
import { WORKSPACE } from "../src/paths";
import { endingOf, endingWords } from "../src/show/endings";
import { longestLine, MAX_READ_BYTES, readInParts, tooLargeNote } from "../src/show/large";

const mocks = vi.hoisted(() => ({
  stat: vi.fn(), read: vi.fn(), list: vi.fn(), write: vi.fn(), fetchBlobRange: vi.fn(), toast: vi.fn(), settings: {} as Record<string, unknown>,
  heard: new Map<string, Set<(v: unknown) => void>>(), context: { workspace: "ws-s" },
}));
vi.mock("../src/lang", () => ({ loadLang: async () => null }));
vi.mock("@mini/sdk", () => ({ mini: {
  fs: mocks, context: mocks.context, handle: () => () => {}, view: {}, ui: { setTitle: () => {}, toast: mocks.toast, toastError: mocks.toast }, intents: { send: async () => ({ ok: true }) },
  get settings() { return mocks.settings; },
  on: (name: string, fn: (v: unknown) => void) => { const set = mocks.heard.get(name) ?? new Set(); mocks.heard.set(name, set.add(fn)); return () => { set.delete(fn); }; },
  kv: { get: async () => null, set: async () => {}, delete: async () => {}, list: async () => [] }, capabilities: async () => ({}), actions: { list: async () => [] }, call: async () => ({}),
} }));

const slow = { timeout: 5000 };
let FILES: Record<string, string> = {}, SIZES: Record<string, number> = {};
let root: HTMLDivElement;
const $ = (sel: string) => document.querySelector<HTMLElement>(sel);
const settle = () => act(async () => { await new Promise((r) => { setTimeout(r, 40); }); });
const open = async (path: string) => {
  await vi.waitFor(() => expect($(`.trow[title="${path}"]`)).not.toBeNull(), slow);
  await act(async () => { $(`.trow[title="${path}"]`)?.click(); });
  await settle();
};
const front = () => $('.tabs [data-on="true"]')?.title;
const editor = () => { const el = $(".cm-host .cm-editor"), v = el && EditorView.findFromDOM(el); if (!v) throw new Error("no editor"); return v; };
const press = async (words: string) => { const b = [...document.querySelectorAll<HTMLElement>("button")].find((x) => x.textContent?.startsWith(words)); expect(b, words).toBeTruthy(); await act(async () => { b?.click(); }); await settle(); };
const kindMenu = async () => { await act(async () => { $(".status .sb.lang")?.click(); }); await settle(); };

beforeEach(async () => {
  mocks.heard.clear(); mocks.toast.mockClear(); mocks.write.mockReset(); mocks.read.mockReset(); mocks.fetchBlobRange.mockReset();
  vi.spyOn(EditorView.prototype, "focus").mockImplementation(() => {});
  vi.stubGlobal("ResizeObserver", class { observe() {} disconnect() {} unobserve() {} });
  URL.createObjectURL = vi.fn(() => "blob:x"); URL.revokeObjectURL = vi.fn();
  FILES = { "a.txt": "one\ntwo\n", "win.txt": "one\r\ntwo\r\n", "mixed.txt": "one\r\ntwo\nthree\n", "cut.txt": "one\ntwo", "pic.png": "", "logo.svg": '<svg width="10" height="20"/>', "big.log": "x", "huge.log": "x", "deep/er/file.txt": "deep\n", "deep/other.txt": "o\n" };
  SIZES = { "big.log": 3 * 1024 * 1024, "huge.log": MAX_READ_BYTES + 1, "pic.png": 2048 };
  const path = (p: string) => p.replace(WORKSPACE, "").replace(/^\//, "");
  mocks.list.mockImplementation(async (p: string) => { const dir = path(p), seen = new Map<string, string>(); for (const f of Object.keys(FILES)) if (!dir || f.startsWith(`${dir}/`)) { const rest = (dir ? f.slice(dir.length + 1) : f).split("/"); seen.set(rest[0] ?? "", rest.length > 1 ? "dir" : "file"); } return [...seen].map(([name, kind]) => ({ name, kind })); });
  mocks.stat.mockImplementation(async (p: string) => ({ kind: "file", size: SIZES[path(p)] ?? 1, mtime: 1, exists: path(p) in FILES }));
  mocks.read.mockImplementation(async (p: string, o?: { encoding?: string }) => (o?.encoding === "base64" ? btoa("bytes") : FILES[path(p)]));
  mocks.write.mockImplementation(async (p: string, t: string) => { FILES[path(p)] = t; });
  root = document.createElement("div"); document.body.appendChild(root);
  await act(async () => { render(<App />, root); });
});
afterEach(() => { act(() => render(null, root)); root.remove(); document.body.innerHTML = ""; vi.restoreAllMocks(); vi.unstubAllGlobals(); });

it("a picture is drawn, with its kind and size, and is never asked for as text", async () => {
  await open("pic.png");
  await vi.waitFor(() => expect($(".ed-show img")?.getAttribute("alt")).toBe("pic.png"), slow);
  expect($(".pv-line")?.textContent).toContain("PNG · 2.0 KB");
  expect(mocks.read.mock.calls.filter((c) => String(c[0]).endsWith("pic.png")).map((c) => c[1])).toEqual([{ encoding: "base64" }]);
  const img = $(".ed-show img") as HTMLImageElement;
  Object.defineProperty(img, "naturalWidth", { value: 640 }); Object.defineProperty(img, "naturalHeight", { value: 480 });
  await act(async () => { img.dispatchEvent(new Event("load")); });
  expect($(".pv-line")?.textContent).toBe("640 × 480 · PNG · 2.0 KB");
  // Drawn anew by another program while it is open.
  SIZES["pic.png"] = 4096; const stat = mocks.stat.getMockImplementation();
  mocks.stat.mockImplementation(async (p: string) => ({ ...(await stat?.(p)), mtime: 2 }));
  await act(async () => { for (const fn of mocks.heard.get("visibility") ?? []) fn(true); });
  await vi.waitFor(() => expect($(".pv-line")?.textContent).toContain("4.0 KB"), slow);
});

it("an SVG is text, and Preview draws what is typed", async () => {
  await open("logo.svg");
  await vi.waitFor(() => editor(), slow);
  expect(editor().state.doc.toString()).toContain("<svg");
  await act(async () => { editor().dispatch({ changes: { from: 0, insert: "<!-- a -->" } }); });
  await press("Preview");
  await vi.waitFor(() => expect($(".ed-show img")).not.toBeNull(), slow);
  const blob = vi.mocked(URL.createObjectURL).mock.calls.at(-1)?.[0] as Blob;
  expect([blob.type, await blob.text()]).toEqual(["image/svg+xml", '<!-- a --><svg width="10" height="20"/>']);
  await act(async () => { $(".ed-show img")?.dispatchEvent(new Event("error")); });
  expect(root.textContent).toContain("This picture can't be drawn yet");
});

it("a text over the editing limit is shown to read, one over the reading limit is not read at all", async () => {
  mocks.fetchBlobRange.mockImplementation(async () => new Response(new TextEncoder().encode("first line\nsecond\n")));
  await open("big.log");
  await vi.waitFor(() => expect($(".ed-large .cm-content")?.textContent).toContain("first line"), slow);
  expect($(".ed-large-note p")?.textContent).toBe("3.0 MB, too large to edit here. You can read it, find in it and copy from it.");
  expect($(".ed-large .cm-content")?.getAttribute("aria-readonly")).toBe("true");
  expect($(".status .unsaved")).toBeNull();
  mocks.fetchBlobRange.mockImplementation(async () => new Response(new TextEncoder().encode("a newer line\n")));
  await act(async () => { $('button[aria-label="Read big.log again"]')?.click(); });
  await vi.waitFor(() => expect($(".ed-large .cm-content")?.textContent).toContain("a newer line"), slow);
  mocks.fetchBlobRange.mockClear();
  await open("huge.log");
  expect(root.textContent).toContain(tooLargeNote(MAX_READ_BYTES + 1));
  expect(mocks.fetchBlobRange).not.toHaveBeenCalled();
});

it("a large text is put together from its parts, with a letter cut in two between them", async () => {
  const bytes = new TextEncoder().encode("héllo wörld"), cut = 2; // inside the é
  const text = await readInParts(bytes.length, async (start, end) => bytes.slice(start, end + 1).buffer, () => false, cut);
  expect(text).toBe("héllo wörld");
  expect(await readInParts(9, async () => new ArrayBuffer(3), () => true)).toBeNull();
  let asked = 0; // cut short on the disk since it was looked at: what is there is shown, and nobody keeps asking
  expect(await readInParts(900, async () => { asked++; return new TextEncoder().encode("ab").buffer; }, () => false, 9)).toBe("ab");
  expect(asked).toBe(1);
  expect(longestLine("a\nbbb\ncc")).toBe(3);
});

it("mixed line endings are said in the kind menu, and one press saves the file with one kind", async () => {
  await open("a.txt");
  expect($(".status .sb.lang")?.title).toBe("Colours for this file. UTF-8");
  await kindMenu();
  expect($(".lang-file")).toBeNull(); // nothing to say of an ordinary file
  await act(async () => { document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })); }); await settle();
  await open("mixed.txt");
  expect($(".status .sb.lang")?.title).toContain("Mixed line endings: 1 Windows, 2 Unix");
  await kindMenu();
  await press("Windows (CRLF)");
  await vi.waitFor(() => expect(FILES["mixed.txt"]).toBe("one\r\ntwo\r\nthree\r\n"), slow);
  await settle();
  expect($(".status .sb.lang")?.title).toContain("Windows (CRLF) line endings");
  await kindMenu();
  await press("Unix (LF)");
  await vi.waitFor(() => expect(FILES["mixed.txt"]).toBe("one\ntwo\nthree\n"), slow);
  // An ordinary Save afterwards keeps what the file has.
  await act(async () => { editor().dispatch({ changes: { from: 0, insert: "x" } }); });
  await act(async () => { $(".cm-content")?.dispatchEvent(new KeyboardEvent("keydown", { key: "s", ctrlKey: true, bubbles: true, cancelable: true })); });
  await vi.waitFor(() => expect(FILES["mixed.txt"]).toBe("xone\ntwo\nthree\n"), slow);
  expect(endingWords(endingOf("a\rb\r"), false)).toBe("Old Mac (CR) line endings");
  expect([endingWords(endingOf("a\nb"), false), endingWords(endingOf("a\nb"), true), endingWords(endingOf("a"), true)]).toEqual([null, "Unix (LF) line endings", null]);
});

it("a last line with no line break is said, and adding one is an edit with Undo", async () => {
  await open("cut.txt");
  await kindMenu();
  expect($(".lang-file")?.textContent).toContain("The last line has no line break after it");
  await press("Add one");
  expect(editor().state.doc.toString()).toBe("one\ntwo\n");
  expect(FILES["cut.txt"]).toBe("one\ntwo");
  await act(async () => { undo(editor()); });
  expect(editor().state.doc.toString()).toBe("one\ntwo");
});

it("the tree opens the folders of the file that comes to the front, and leaves a closed one alone until then", async () => {
  await open("deep"); await open("deep/er"); await open("deep/er/file.txt"); await open("a.txt");
  await open("deep"); // closed by hand
  expect($('.trow[title="deep/er/file.txt"]')).toBeNull();
  await settle();
  expect($('.trow[title="deep"]')?.getAttribute("aria-expanded")).toBe("false");
  await act(async () => { $('.tab [title="deep/er/file.txt"], .tab[title="deep/er/file.txt"] button.name')?.click(); }); await settle();
  expect(front()).toBe("deep/er/file.txt");
  expect($('.trow[title="deep/er/file.txt"]')?.getAttribute("aria-current")).toBe("true");
});
