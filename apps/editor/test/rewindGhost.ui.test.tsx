// @vitest-environment happy-dom
// Replay's rewind drawn over the code (agent.html#replay: the world panel "can sit next to the real app and ghost the
// changes onto it"). A rewind review from the Agent's Replay gets "Show over the code": on the press only, the Editor opens
// the file and draws, over its real text, the lines a rewind would remove (struck through) and bring back (between the
// lines, as text). Nothing is written; an edit, Hide, Close or a newer review takes it away; text that is not what the
// rewind was worked out from is refused with a sentence.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import { EditorView } from "@codemirror/view";
import { App } from "../src/App";

const mocks = vi.hoisted(() => ({ write: vi.fn(), stat: vi.fn(), read: vi.fn(), list: vi.fn() }));
const handlers = vi.hoisted(() => new Map<string, (input: unknown) => Promise<unknown>>());
const cap = vi.hoisted(() => vi.fn(async () => ({})));
vi.mock("../src/lang", () => ({ loadLang: async () => null }));
vi.mock("@mini/sdk", () => ({ mini: {
  settings: {}, fs: mocks, cap, context: { workspace: "ws-a", project: "proj-a" }, view: {},
  kv: { get: async () => undefined, set: async () => {}, delete: async () => {} },
  handle: (name: string, fn: (input: unknown) => Promise<unknown>) => { handlers.set(name, fn); return () => { handlers.delete(name); }; },
  ui: { setTitle: () => {}, toast: () => {} },
  on: () => () => {},
} }));

// happy-dom fires "selectionchange" synchronously while CodeMirror writes the DOM selection (see reopen.test.tsx).
const dispatchEvent = document.dispatchEvent.bind(document);
document.dispatchEvent = (e: Event) => (e.type === "selectionchange" ? true : dispatchEvent(e));

const NOW = "// util\nexport function total(items) {\n  let sum = 0;\n  for (const n of items) sum += n;\n  return sum;\n}\n";
// The Agent's diff from the file now to how it was then: line 4 goes, two lines come back after it.
const DIFF = [
  "--- a/util.ts", "+++ b/util.ts", "@@ -1,6 +1,7 @@",
  " // util", " export function total(items) {", "   let sum = 0;", "-  for (const n of items) sum += n;", "+  for (const n of items) {", "+    sum += n; }", "   return sum;", " }",
].join("\n");
const rewind = (over: Record<string, unknown> = {}) => ({ id: "rewind:c1:abc", runId: "run-1", path: "util.ts", diff: DIFF, kind: "rewind", where: "after turn 2", project: "proj-a", workspace: "ws-a", ...over });

let root: HTMLDivElement;
let disk: Record<string, string>;
const flush = async () => { for (let i = 0; i < 4; i++) await act(async () => { await new Promise((r) => setTimeout(r, 10)); }); };
const open = async (review: unknown) => { await act(async () => { await handlers.get("editor.open.v1")?.({ review }); }); await flush(); };
const button = (label: string) => [...root.querySelectorAll<HTMLButtonElement>("section.review button")].find((b) => b.textContent?.trim() === label);
const press = async (label: string) => { const b = button(label); expect(b, label).toBeTruthy(); await act(async () => { b?.click(); }); await flush(); };
const note = () => root.querySelector(".review-ghost-note")?.textContent ?? "";
const gone = () => [...root.querySelectorAll(".cm-line.cm-rewind-gone")].map((l) => l.textContent);
const back = () => [...root.querySelectorAll(".cm-rewind-back-line")].map((l) => l.textContent);
const view = () => EditorView.findFromDOM(root.querySelector(".cm-editor") as HTMLElement) as EditorView;

beforeEach(async () => {
  localStorage.clear(); vi.clearAllMocks(); handlers.clear();
  disk = { "util.ts": NOW, "b.txt": "b\n" };
  mocks.list.mockImplementation(async () => Object.keys(disk).map((name) => ({ name, kind: "file" })));
  mocks.stat.mockImplementation(async (p: string) => {
    const f = disk[p.split("/").pop() ?? ""];
    if (f === undefined) throw Object.assign(new Error("not found"), { code: "not_found" });
    return { kind: "file", size: f.length, mtime: 1 };
  });
  mocks.read.mockImplementation(async (p: string) => disk[p.split("/").pop() ?? ""] ?? "");
  root = document.createElement("div"); document.body.appendChild(root);
  await act(async () => { render(<App />, root); }); await flush();
});
afterEach(() => { act(() => render(null, root)); root.remove(); });

it("draws a rewind over the real code only on the press, and writes nothing", async () => {
  await open(rewind());
  await vi.waitFor(() => expect(root.querySelector(".cm-editor")).toBeTruthy());
  expect(gone()).toEqual([]);
  expect(button("Show over the code")?.getAttribute("aria-pressed")).toBe("false");
  await press("Show over the code");
  expect(gone()).toEqual(["  for (const n of items) sum += n;"]);
  expect(back()).toEqual(["  for (const n of items) {", "    sum += n; }"]);
  expect(root.querySelector(".cm-rewind-back")?.getAttribute("aria-label")).toBe("Comes back with a rewind: 2 lines");
  expect(note()).toMatch(/^Drawn over the code: 1 line a rewind would remove is struck through, and 2 lines it would bring back are shown in between/);
  expect(button("Hide from the code")?.getAttribute("aria-pressed")).toBe("true");
  // Only shown: the text and the disk stay as they are.
  expect(view().state.doc.toString()).toBe(NOW);
  expect(mocks.write).not.toHaveBeenCalled();
  expect(cap).not.toHaveBeenCalledWith(expect.anything(), expect.stringMatching(/write/), expect.anything());

  await press("Hide from the code");
  expect(gone()).toEqual([]);
  expect(back()).toEqual([]);
  expect(button("Show over the code")).toBeTruthy();
});

it("an edit takes it away and says why", async () => {
  await open(rewind());
  await press("Show over the code");
  expect(gone()).toHaveLength(1);
  await act(async () => { view().dispatch({ changes: { from: 0, insert: "x" } }); });
  await flush();
  expect(gone()).toEqual([]);
  expect(back()).toEqual([]);
  expect(note()).toBe("Hidden because the file changed here.");
  expect(button("Show over the code")).toBeTruthy();
});

it("refuses text that is not what the rewind was worked out from", async () => {
  disk["util.ts"] = NOW.replace("let sum = 0;", "let sum = 1;");
  await open(rewind());
  await press("Show over the code");
  expect(gone()).toEqual([]);
  expect(note()).toMatch(/^Line 3 here is not the line this rewind was worked out from, so it can't be drawn over the code\./);
});

it("Close and a newer review take it away", async () => {
  await open(rewind());
  await press("Show over the code");
  expect(gone()).toHaveLength(1);
  await open(rewind({ id: "rewind:c1:def" }));
  expect(gone()).toEqual([]);
  expect(note()).toBe("");
  await press("Show over the code");
  expect(gone()).toHaveLength(1);
  await press("Close");
  expect(gone()).toEqual([]);
  expect(back()).toEqual([]);
});

it("is offered only for a rewind, not for a change waiting for approval", async () => {
  await open(rewind({ kind: undefined, id: "step-1" }));
  expect(root.querySelector("section.review")).toBeTruthy();
  expect(button("Show over the code")).toBeUndefined();
});
