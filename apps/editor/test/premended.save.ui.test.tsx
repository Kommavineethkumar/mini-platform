// @vitest-environment happy-dom
// Pre-mended in Editor (settings.html#premended, STA-17): with the shell's word that the lab is on, a save that failed is the
// three-part card in place of "Could not save a.txt: <raw words>"; its one button runs only on a press. With the lab off the
// line is today's. The real App against a mocked host, the same harness as save.test.tsx.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import { EditorView } from "@codemirror/view";

const mocks = vi.hoisted(() => ({ write: vi.fn(), stat: vi.fn(), read: vi.fn(), list: vi.fn(), cap: vi.fn() }));
// The workspace's kv keeps what is written to it: the Editor keeps its copy of unsaved edits there (hostDrafts.ts).
const kept = vi.hoisted(() => new Map<string, unknown>());
const kv = vi.hoisted(() => ({ get: vi.fn(), set: vi.fn(), delete: vi.fn() }));
vi.mock("@mini/sdk", () => ({ mini: { fs: mocks, cap: mocks.cap, kv, context: { workspace: "ws-pm" }, on: () => () => {}, handle: () => () => {}, view: {}, ui: { setTitle: () => {}, toast: () => {} } } }));

let App: typeof import("../src/App").App;
let premended: typeof import("../src/premended");
let root: HTMLDivElement;
const flush = async () => { await act(async () => { await new Promise((r) => setTimeout(r, 10)); }); };
const host = (code: string, message: string) => Object.assign(new Error(message), { code });
const button = (name: string, within: ParentNode = document) => [...within.querySelectorAll("button")].find((b) => b.textContent === name);
const card = () => root.querySelector<HTMLElement>(".ed-save-fail");
const must = <T,>(v: T | null | undefined, what = "value"): T => { if (v == null) throw new Error(`missing ${what}`); return v; };
const fact = (n: 1 | 2 | 3) => card()?.querySelector(`.mini-fail-fact[data-step="${n}"] dd`)?.textContent;

async function editA(): Promise<EditorView> {
  await act(async () => { must(root.querySelector<HTMLElement>('.trow[title="a.txt"]'), "a.txt row").click(); }); await flush();
  const view = await vi.waitFor(() => {
    const el = root.querySelector<HTMLElement>(".cm-editor");
    if (!el) throw new Error("the editor is not showing yet");
    return EditorView.findFromDOM(el) as EditorView;
  });
  act(() => { view.dispatch({ changes: { from: 1, insert: " edited" } }); }); await flush();
  return view;
}
const pressSave = async () => { await act(async () => { must(button("Save", root), "Save").click(); }); await flush(); };

beforeEach(async () => {
  localStorage.clear();
  vi.resetModules();
  ({ App } = await import("../src/App"));
  premended = await import("../src/premended");
  mocks.list.mockResolvedValue([{ name: "a.txt", kind: "file" }]);
  mocks.stat.mockResolvedValue({ kind: "file", size: 1, mtime: 1 });
  mocks.read.mockResolvedValue("a");
  kept.clear();
  kv.get.mockReset().mockImplementation(async (key: string) => kept.get(key));
  kv.set.mockReset().mockImplementation(async (key: string, value: unknown) => { kept.set(key, value); });
  kv.delete.mockReset().mockImplementation(async (key: string) => { kept.delete(key); });
  mocks.write.mockReset(); mocks.cap.mockReset();
  root = document.createElement("div"); document.body.appendChild(root);
  await act(async () => { render(<App />, root); }); await flush();
});
afterEach(() => { act(() => render(null, root)); root.remove(); act(() => premended.setPremended(false)); });

it("with the lab off, a failed save keeps today's one line", async () => {
  await editA();
  mocks.write.mockRejectedValueOnce(host("internal", "file: No space left on device (os error 28)"));
  await pressSave();
  expect(root.textContent).toContain("Could not save a.txt: file: No space left on device (os error 28)");
  expect(card()).toBeNull();
});

it("a full disk: the card says the last saved version is still there when the file is as it was", async () => {
  act(() => premended.setPremended(true));
  await editA();
  mocks.write.mockRejectedValueOnce(host("internal", "file: No space left on device (os error 28)"));
  await pressSave();
  expect(fact(1)).toBe("This computer's disk is full, so a.txt could not be written.");
  expect(fact(2)).toContain("The last saved version of a.txt is still on the disk.");
});

it("a full disk that left the file changed: the card says it may be incomplete, keeps a copy on this device, and tries again only on a press", async () => {
  act(() => premended.setPremended(true));
  const view = await editA();
  mocks.write.mockImplementationOnce(async () => { mocks.read.mockResolvedValueOnce("a e"); throw host("internal", "file: No space left on device (os error 28)"); });
  await pressSave();
  expect(card()?.dataset.failure).toBe("full");
  expect(card()?.textContent).toContain("Editor could not save a.txt");
  expect(fact(1)).toBe("This computer's disk is full, so Mini stopped writing a.txt part way. The file on disk may now be incomplete.");
  expect(fact(2)).toBe("Your edits are still open in this tab, and Editor keeps a copy of them on this device.");
  expect(fact(3)).toBe("Free some space on this disk, then press Try again.");
  expect(root.textContent).not.toContain("Could not save a.txt:"); // the raw line is behind Details, not beside the card
  // The copy it claims is there, with the edits, stamped after the failure (so a half-written file does not hide it).
  const drafts = [...kept].filter(([k]) => k.startsWith("mini.editor.fileDraft.v2:"));
  expect(drafts).toHaveLength(1);
  expect((drafts[0]?.[1] as { text?: string } | undefined)?.text).toBe(view.state.doc.toString());
  // Nothing runs by itself.
  await act(async () => { await new Promise((r) => setTimeout(r, 50)); });
  expect(mocks.write).toHaveBeenCalledTimes(1);
  mocks.write.mockResolvedValueOnce({ ok: true });
  await act(async () => { must(button("Try again", must(card(), "card")), "Try again").click(); }); await flush();
  expect(mocks.write).toHaveBeenCalledTimes(2);
  expect(mocks.write.mock.calls[1][1]).toBe("a edited");
  await vi.waitFor(() => expect(card()).toBeNull());
  expect(root.textContent).not.toContain("Could not save");
});

it("a file the system will not let Mini write: says it was not changed, and Save a copy only opens the copy dialog", async () => {
  act(() => premended.setPremended(true));
  await editA();
  mocks.write.mockRejectedValueOnce(host("forbidden", "file: permission denied by the operating system"));
  await pressSave();
  expect(card()?.dataset.failure).toBe("readonly");
  expect(fact(2)).toContain("a.txt on disk was not changed.");
  expect(button("Try again", must(card(), "card"))).toBeUndefined();
  await act(async () => { must(button("Save a copy", must(card(), "card")), "Save a copy").click(); }); await flush();
  const dialog = document.querySelector('[role="dialog"]');
  expect(dialog?.textContent).toContain("Save a copy");
  expect(dialog?.textContent).not.toContain("permission denied"); // the dialog starts clean
  expect(mocks.cap).not.toHaveBeenCalled(); // nothing is written until the person names the copy and presses Create copy
  expect(mocks.write).toHaveBeenCalledTimes(1);
  expect(card()).toBeNull();
});

it("read-only access for Editor has no button, and the lab turned off brings back today's line", async () => {
  act(() => premended.setPremended(true));
  await editA();
  mocks.write.mockRejectedValueOnce(host("forbidden", "this app only has read access to its folders"));
  await pressSave();
  expect(card()?.dataset.failure).toBe("appReadOnly");
  expect([...must(card(), "card").querySelectorAll("button")].map((b) => b.textContent)).toEqual(["Details"]); // only the host's words
  act(() => premended.setPremended(false)); await flush();
  expect(card()).toBeNull();
  expect(root.textContent).toContain("Could not save a.txt: That path is outside your workspace folder. this app only has read access to its folders");
});
