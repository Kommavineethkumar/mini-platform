// @vitest-environment happy-dom
// Round two hundred and eighty-one: a Replay rewind's "Show over the code" draws the lines a rewind would bring back with a
// card or routing number masked in place, as the review panel right above it shows the same lines (round two hundred and
// seventy-eight). The file's own lines, struck through, stay as written; the review, its diff, the text and the disk are
// untouched.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import { EditorView } from "@codemirror/view";
import { App } from "../src/App";
import { GHOST_REDRAW_MS, ghostDraw, marksShown, type GhostMarks } from "../src/rewindGhost";
import { digitsMasked } from "../src/stainNumber";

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

// The file as it is now: the agent changed the card line. A rewind would take that line away and bring back the card and
// the routing number it replaced, with a date, a version and a phone number that are no card or routing number.
const NOW = "# Ferry payment\ncard: 4000 0566 5566 5556\npaid on 10/12/2026\n";
const BACK = [
  "card: 4242.4242.4242.4242",
  '"routing": "021000021"',
  "date: 2026-12-10, version 1.2.3.4, phone +44 20 7946 0958",
];
const DIFF = [
  "--- a/pay.md", "+++ b/pay.md", "@@ -1,3 +1,5 @@",
  " # Ferry payment", "-card: 4000 0566 5566 5556", ...BACK.map((l) => `+${l}`), " paid on 10/12/2026", "",
].join("\n");
const SHOWN = ["card: ••••.••••.••••.4242", '"routing": "••••••021"', "date: 2026-12-10, version 1.2.3.4, phone +44 20 7946 0958"];
const rewind = () => ({ id: "rewind:c1:abc", runId: "run-1", path: "pay.md", diff: DIFF, kind: "rewind", where: "after turn 2", project: "proj-a", workspace: "ws-a" });

/** What the numbers that come back would show of their digits if any were left unmasked. */
const FULL = ["4242.4242", "42424242", "021000021"];
const unmasked = (text: string): string[] => FULL.filter((f) => text.includes(f));

describe("marksShown", () => {
  it("masks each line that comes back in place, keeping its length, and leaves the marks given as they are", () => {
    const marks: GhostMarks = { gone: [2], back: [{ after: 2, lines: [...BACK] }, { after: 0, lines: ["plain words", ""] }] };
    const before = structuredClone(marks);
    const shown = marksShown(marks);
    expect(shown.gone).toEqual([2]);
    expect(shown.back).toEqual([{ after: 2, lines: SHOWN }, { after: 0, lines: ["plain words", ""] }]);
    expect(shown.back[0]?.lines.map((l) => l.length)).toEqual(BACK.map((l) => l.length));
    expect(shown.back[0]?.lines).toEqual(BACK.map(digitsMasked));
    expect(marks).toEqual(before);
  });

  it("is what ghostDraw worked out, masked: the diff's own lines are the ones drawn", () => {
    const d = ghostDraw(NOW, DIFF);
    if (!d.ok) throw new Error(d.reason);
    expect(d.marks.back).toEqual([{ after: 2, lines: BACK }]);
    expect(marksShown(d.marks).back).toEqual([{ after: 2, lines: SHOWN }]);
  });
});

let root: HTMLDivElement;
let disk: Record<string, string>;
const flush = async () => { for (let i = 0; i < 4; i++) await act(async () => { await new Promise((r) => setTimeout(r, 10)); }); };
const open = async (review: unknown) => { await act(async () => { await handlers.get("editor.open.v1")?.({ review }); }); await flush(); };
const button = (label: string) => [...root.querySelectorAll<HTMLButtonElement>("section.review button")].find((b) => b.textContent?.trim() === label);
const press = async (label: string) => { const b = button(label); expect(b, label).toBeTruthy(); await act(async () => { b?.click(); }); await flush(); };
/** On a busy machine the drawing can take longer than one flush; wait for it (up to about 3 s) rather than fail. */
const drawnSoon = async () => { for (let i = 0; i < 75 && root.querySelectorAll(".cm-rewind-back-line").length === 0; i++) await flush(); };
const gone = () => [...root.querySelectorAll(".cm-line.cm-rewind-gone")].map((l) => l.textContent);
const back = () => [...root.querySelectorAll(".cm-rewind-back-line")].map((l) => l.textContent);
const view = () => EditorView.findFromDOM(root.querySelector(".cm-editor") as HTMLElement) as EditorView;

/** Text, titles and accessible names of the drawn lines that come back, as a person or a screen reader meets them. */
function drawn(): string {
  const out: string[] = [];
  for (const box of root.querySelectorAll(".cm-rewind-back")) {
    out.push(box.textContent ?? "");
    for (const n of [box, ...box.querySelectorAll("*")]) for (const a of ["aria-label", "title"]) { const v = n.getAttribute(a); if (v) out.push(v); }
  }
  return out.join("\n");
}

describe("Show over the code", () => {
  beforeEach(async () => {
    localStorage.clear(); vi.clearAllMocks(); handlers.clear();
    disk = { "pay.md": NOW };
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

  it("draws the lines that come back with a card or routing number masked, as the panel above shows them", async () => {
    const review = rewind();
    const given = structuredClone(review);
    await open(review);
    await press("Show over the code");
    await drawnSoon();
    expect(back()).toEqual(SHOWN);
    expect(unmasked(drawn())).toEqual([]);
    expect(root.querySelector(".cm-rewind-back")?.getAttribute("aria-label")).toBe("Comes back with a rewind: 3 lines");
    // The review panel right above masks the same lines the same way (round two hundred and seventy-eight).
    const panel = [...root.querySelectorAll("section.review .diff .dr.add .tx")].map((n) => n.textContent);
    expect(panel).toEqual(SHOWN);
    // The struck-through line is the file's own text here, and stays as written; so does the text, the disk and the review.
    expect(gone()).toEqual(["card: 4000 0566 5566 5556"]);
    expect(view().state.doc.toString()).toBe(NOW);
    expect(mocks.write).not.toHaveBeenCalled();
    expect(review).toEqual(given);
  });

  it("draws them masked again after an edit moves them", async () => {
    await open(rewind());
    await press("Show over the code");
    await drawnSoon();
    await act(async () => { view().dispatch({ changes: { from: 0, insert: "<!-- note -->\n" } }); });
    await act(async () => { await new Promise((r) => setTimeout(r, GHOST_REDRAW_MS + 50)); });
    await flush();
    expect(root.querySelector(".review-ghost-note")?.textContent).toMatch(/drawn where they are now\.$/);
    expect(back()).toEqual(SHOWN);
    expect(unmasked(drawn())).toEqual([]);
    expect(view().state.doc.toString()).toBe(`<!-- note -->\n${NOW}`);
    expect(mocks.write).not.toHaveBeenCalled();
  });

  it("draws lines with no card or routing number as written", async () => {
    disk["pay.md"] = "a\nb\nc\n";
    await open({ ...rewind(), diff: ["--- a/pay.md", "+++ b/pay.md", "@@ -1,3 +1,3 @@", " a", "-b", "+order 123456789 on 2026-12-10", " c", ""].join("\n") });
    await press("Show over the code");
    await drawnSoon();
    expect(back()).toEqual(["order 123456789 on 2026-12-10"]);
    expect(gone()).toEqual(["b"]);
  });
});
