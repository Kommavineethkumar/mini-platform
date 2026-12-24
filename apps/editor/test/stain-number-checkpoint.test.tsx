// @vitest-environment happy-dom
// Round two hundred and eighty-seven: the Diff view's "Last checkpoint" draws the lines a write through Files brought into
// the file (its added lines) with a card or routing number masked in place, as the Agent's request card and the review panel
// show the same write. What the file held before (removed lines), the unchanged lines and "Unsaved changes" (the saved file
// and the person's own edits) stay as written, as the Edit view shows the file. Nothing is written, and the calls to Files are
// the same two reads as before.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import { EditorView } from "@codemirror/view";
import { App } from "../src/App";
import { checkpointShown, diffStats, parseUnified, type DiffRow } from "../src/diff";
import { digitsMasked } from "../src/stainNumber";

const mocks = vi.hoisted(() => ({ call: vi.fn(), write: vi.fn(), cap: vi.fn(), stat: vi.fn(), read: vi.fn(), list: vi.fn() }));
vi.mock("../src/lang", () => ({ loadLang: async () => null }));
vi.mock("@mini/sdk", () => ({ mini: {
  fs: mocks, cap: mocks.cap, call: mocks.call, context: { workspace: "ws-a" }, view: {}, ui: { setTitle: () => {}, toast: () => {} }, handle: () => () => {},
  on: () => () => {},
} }));

// happy-dom fires "selectionchange" synchronously while CodeMirror writes the DOM selection (see reopen.test.tsx).
const dispatchEvent = document.dispatchEvent.bind(document);
document.dispatchEvent = (e: Event) => (e.type === "selectionchange" ? true : dispatchEvent(e));

// The person's file before a write through Files named their own card; the write replaced it with a card and a routing number
// from elsewhere, next to a date, a version and an order number that are no card or routing number.
const OWN = "my own card 5555 5555 5555 4444";
const CAME = ["card: 4242.4242.4242.4242", '"routing": "021000021"', "paid 2026-12-10, version 1.2.3.4, order 12345678"];
const KEPT = "note: 4000 0566 5566 5556 stays";
const DISK = ["# Ferry payment", KEPT, ...CAME, ""].join("\n");
const DIFF = ["--- a/pay.md", "+++ b/pay.md", "@@ -1,3 +1,5 @@", " # Ferry payment", ` ${KEPT}`, `-${OWN}`, ...CAME.map((l) => `+${l}`), ""].join("\n");
const SHOWN = ["card: ••••.••••.••••.4242", '"routing": "••••••021"', "paid 2026-12-10, version 1.2.3.4, order 12345678"];
const FULL = ["4242.4242", "021000021"];

describe("checkpointShown", () => {
  it("masks each added line in place, keeping its length, and leaves removed, unchanged and gap rows as given", () => {
    const rows: DiffRow[] = [...parseUnified(DIFF).rows, { kind: "gap", count: 3 }];
    const before = structuredClone(rows);
    const shown = checkpointShown(rows);
    expect(rows).toEqual(before);
    expect(shown.filter((r) => r.kind === "add").map((r) => ("text" in r ? r.text : ""))).toEqual(SHOWN);
    shown.forEach((r, i) => {
      const given = rows[i];
      if (!given) throw new Error("row missing");
      if (r.kind === "add" && given.kind === "add") {
        expect(r.text).toBe(digitsMasked(given.text));
        expect(r.text.length).toBe(given.text.length);
        expect(r.b).toBe(given.b);
      } else expect(r).toEqual(given);
    });
    expect(shown.find((r) => r.kind === "del")).toEqual({ kind: "del", a: 3, text: OWN });
    expect(shown.find((r) => r.kind === "ctx" && r.text === KEPT)).toBeTruthy();
    expect(diffStats(shown)).toEqual(diffStats(rows));
  });

  it("leaves a diff with no number as it was", () => {
    const rows = parseUnified(["--- a/x", "+++ b/x", "@@ -1 +1 @@", "-old words", "+new words, 2026-12-10", ""].join("\n")).rows;
    expect(checkpointShown(rows)).toEqual(rows);
  });
});

let root: HTMLDivElement;
let disk: Record<string, string>;
const flush = async () => { await act(async () => { await new Promise((r) => setTimeout(r, 10)); }); };
const control = (name: string) => [...root.querySelectorAll("button")].find((b) => b.textContent?.trim() === name);
const press = async (name: string) => { const b = control(name); expect(b, name).toBeTruthy(); await act(async () => { b?.click(); }); await flush(); };
const rowsOf = (kind: "add" | "del" | "ctx") => [...root.querySelectorAll(`.diff .dr.${kind} .tx`)].map((t) => t.textContent ?? "");
const view = () => EditorView.findFromDOM(root.querySelector(".cm-editor") as HTMLElement) as EditorView;

beforeEach(async () => {
  localStorage.clear(); vi.clearAllMocks();
  disk = { "pay.md": DISK };
  mocks.list.mockImplementation(async () => [{ name: "pay.md", kind: "file" }]);
  mocks.stat.mockImplementation(async (p: string) => ({ kind: "file", size: (disk[p.split("/").pop() ?? ""] ?? "").length, mtime: 1 }));
  mocks.read.mockImplementation(async (p: string) => disk[p.split("/").pop() ?? ""] ?? "");
  mocks.call.mockImplementation(async (action: string) => {
    if (action === "files.checkpoint.list.v1") return { checkpoints: [{ id: "cp_a", path: "pay.md", label: "Before write", createdAt: 1 }] };
    if (action === "files.checkpoint.diff.v1") return { diff: DIFF };
    return {};
  });
  root = document.createElement("div"); document.body.appendChild(root);
  await act(async () => { render(<App />, root); });
  await vi.waitFor(() => expect(root.querySelector('.trow[title="pay.md"]')).toBeTruthy(), { timeout: 3000 });
  const row = root.querySelector<HTMLElement>('.trow[title="pay.md"]');
  await act(async () => { row?.click(); });
  await vi.waitFor(() => expect(root.querySelector(".cm-editor")).toBeTruthy(), { timeout: 3000 });
});
afterEach(() => { act(() => render(null, root)); root.remove(); });

describe("the Diff view's Last checkpoint", () => {
  it("draws what came in through Files masked, what the file held and the unchanged lines as written", async () => {
    await press("Changes"); await press("Last checkpoint");
    await vi.waitFor(() => expect(rowsOf("add")).toHaveLength(3), { timeout: 3000 });
    expect(rowsOf("add")).toEqual(SHOWN);
    expect(rowsOf("del")).toEqual([OWN]);
    expect(rowsOf("ctx")).toEqual(["# Ferry payment", KEPT]);
    const added = rowsOf("add").join("\n");
    for (const f of FULL) expect(added).not.toContain(f);
    // The counts are of the change as Files gave it.
    expect(root.querySelector(".pane-bar .num")?.textContent).toBe("+3 −1");
    // Nothing is written; Files is asked the same two reads as before; the file open here is as written.
    expect(mocks.write).not.toHaveBeenCalled();
    expect(mocks.call.mock.calls).toEqual([
      ["files.checkpoint.list.v1", { path: "pay.md", limit: 1 }],
      ["files.checkpoint.diff.v1", { id: "cp_a" }],
    ]);
    await press("Edit");
    await vi.waitFor(() => expect(root.querySelector(".cm-editor")).toBeTruthy(), { timeout: 3000 });
    expect(view().state.doc.toString()).toBe(DISK);
  });

  it("shows unsaved changes, the person's own edits, as written", async () => {
    act(() => { view().dispatch({ changes: { from: view().state.doc.length, insert: "my card 4111 1111 1111 1111" } }); });
    await flush();
    await press("Changes");
    await vi.waitFor(() => expect(rowsOf("add").length).toBeGreaterThan(0), { timeout: 3000 });
    expect(rowsOf("add")).toEqual(["my card 4111 1111 1111 1111"]);
    expect(mocks.write).not.toHaveBeenCalled();
    expect(mocks.call).not.toHaveBeenCalled();
  });
});
