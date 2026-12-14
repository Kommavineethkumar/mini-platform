// @vitest-environment happy-dom
// Round two hundred and seventy-eight: the Editor's read-only view of a change the Agent proposed (ReviewPanel.tsx) shows a
// card or routing number masked, as the Agent's request card shows the same diff, and the Editor's copy of Stain's rule
// (src/stainNumber.ts) answers as the Agent's does.
import { render, type ComponentType } from "preact";
import { act } from "preact/test-utils";
import { afterEach, describe, expect, it, vi } from "vitest";
import { mini } from "@mini/sdk";
import * as agent from "../../agent/src/core/stain-number";
import { App } from "../src/App";
import { collapse, parseUnified, type DiffRow } from "../src/diff";
import { parseReview, type Review } from "../src/review";
import { reviewShown, rowsShown } from "../src/ReviewPanel";
import * as editor from "../src/stainNumber";

vi.mock("../src/lang", () => ({ loadLang: async () => null }));
vi.mock("../src/lazy", async (original) => {
  const real = await original<typeof import("../src/lazy")>();
  return { ...real, lazyModule: <P extends object>(loader: () => Promise<ComponentType<P>>) => real.lazyModule(loader) };
});
const ctx = vi.hoisted(() => ({ workspace: "ws-a", project: "proj-a" }));
const handlers = new Map<string, (input: unknown) => Promise<unknown>>();
vi.mock("@mini/sdk", () => ({ mini: {
  view: { params: {} }, context: ctx, ui: { setTitle: vi.fn(), toast: vi.fn() },
  fs: { list: vi.fn(async () => []), stat: vi.fn(), write: vi.fn(), read: vi.fn() },
  cap: vi.fn(async () => ({})), on: vi.fn(() => () => {}),
  handle: vi.fn((name: string, fn: (input: unknown) => Promise<unknown>) => { handlers.set(name, fn); return () => handlers.delete(name); }),
} }));

const root = document.createElement("div");
document.body.append(root);
afterEach(async () => { await act(() => render(null, root)); handlers.clear(); vi.clearAllMocks(); });

/** What the cards and the routing number below would show of their digits if any were left unmasked. */
const FULL = ["4242 4242", "4242.4242", "42424242", "4000", "0566", "5566", "021000021", "021-000", "000-021"];
const unmasked = (text: string): string[] => FULL.filter((f) => text.includes(f));

/** Text, titles and accessible names in `el`, as a person or a screen reader meets them. */
function everything(el: Element): string {
  const out = [el.textContent ?? ""];
  for (const n of [el, ...el.querySelectorAll("*")]) {
    for (const a of ["aria-label", "title", "data-mini-region-label"]) {
      const v = n.getAttribute(a);
      if (v) out.push(v);
    }
  }
  return out.join("\n");
}

const PATH = "pay/card 4242 4242 4242 4242.md";
const DIFF = [
  `--- a/${PATH}`,
  `+++ b/${PATH}`,
  "@@ -1,3 +1,5 @@",
  " # Ferry payment",
  "-card: 4000 0566 5566 5556",
  "+card: 4242.4242.4242.4242",
  '+"routing": "021000021"',
  "+date: 2026-12-10, version 1.2.3.4, phone +44 20 7946 0958",
  " paid on 10/12/2026",
  "",
].join("\n");
const REVIEW = {
  id: "step-1", stepId: "step-1", runId: "run-1", path: PATH, diff: DIFF,
  sourceUrl: "https://cards.example/pay?card=4242424242424242",
  excerpt: "Pay with card 4242 4242 4242 4242 exp 12/28\nRouting number 021-000-021 for the deposit",
  project: "proj-a", workspace: "ws-a",
};
const invoke = async (input: unknown) => {
  const open = handlers.get("editor.open.v1");
  if (!open) throw new Error("Missing Editor review handler");
  let out: unknown;
  await act(async () => { out = await open(input); });
  return out as Record<string, unknown>;
};
const panel = () => {
  const p = root.querySelector("section.review");
  if (!p) throw new Error("No review panel");
  return p;
};

describe("the Editor's copy of Stain's rule", () => {
  const SAMPLES = [
    "4242 4242 4242 4242", "4242.4242.4242.4242", "4242/4242/4242/4242", "4242_4242_4242_4242", "4242 - 4242 - 4242 - 4242",
    "４２４２４２４２４２４２４２４２", "card: 4242 4242 4242 4242, exp 12/28", "ref 12 4242 4242 4242 4242 12/28", "3782 822463 10005",
    "021000021", "021-000-021", "routing 021.000.021", '"routing": "021000021"', "ABA 021 000 021 and account 123456789",
    "12-34-56", "order 123456789", "2026-12-10", "10/12/2026", "+44 20 7946 0958", "415-555-0132", "192.168.1.1", "1.2.3.4",
    "10.0.19045.4291", "EUR 4242.42", "4242 4242 4242 4241", "4242 -- 4242 -- 4242 -- 4242", "", "plain words",
  ];
  it("finds, kinds and masks as the Agent's rule does", () => {
    for (const s of SAMPLES) {
      expect(editor.numberKind(s), s).toBe(agent.numberKind(s));
      expect(editor.cardNumbersIn(s), s).toEqual(agent.cardNumbersIn(s));
      expect(editor.routingNumbersIn(s), s).toEqual(agent.routingNumbersIn(s));
      expect(editor.numberMasked(s), s).toBe(agent.numberMasked(s));
      expect(editor.numbersMasked(s), s).toBe(agent.numbersMasked(s));
      expect(editor.digitsMasked(s), s).toBe(agent.digitsMasked(s));
    }
  });
});

describe("rowsShown and reviewShown", () => {
  it("hides a card or routing number's digits in place, keeping rows, kinds, line numbers and lengths", () => {
    const rows = collapse(parseUnified(DIFF).rows);
    const before = JSON.stringify(rows);
    const shown = rowsShown(rows);
    expect(JSON.stringify(rows)).toBe(before);
    expect(shown).toHaveLength(rows.length);
    const text = (r: DiffRow | undefined) => (r && r.kind !== "gap" ? r.text : "");
    rows.forEach((r, i) => {
      const s = shown[i];
      expect(s?.kind).toBe(r.kind);
      if (r.kind === "gap" || !s || s.kind === "gap") return;
      expect([s.a, s.b]).toEqual([r.a, r.b]);
      expect(s.text.length).toBe(r.text.length);
    });
    expect(shown.map(text)).toEqual([
      "# Ferry payment",
      "card: •••• •••• •••• 5556",
      "card: ••••.••••.••••.4242",
      '"routing": "••••••021"',
      "date: 2026-12-10, version 1.2.3.4, phone +44 20 7946 0958",
      "paid on 10/12/2026",
    ]);
    expect(unmasked(shown.map(text).join("\n"))).toEqual([]);
  });

  it("leaves a gap row as it is", () => {
    const gap: DiffRow = { kind: "gap", count: 12 };
    expect(rowsShown([gap])[0]).toBe(gap);
  });

  it("masks the path, the point, the source, the excerpt and the project, and keeps the ids and the review as given", () => {
    const parsed = parseReview({ ...REVIEW, kind: "rewind", where: "after “Pay card 4242 4242 4242 4242” in turn 2", project: "Ferry 4242 4242 4242 4242" });
    if (!("review" in parsed)) throw new Error(parsed.error);
    const r: Review = parsed.review;
    const before = JSON.stringify(r);
    const s = reviewShown(r);
    expect(JSON.stringify(r)).toBe(before);
    expect(s.path).toBe("pay/card •••• 4242.md");
    expect(s.where).toBe("after “Pay card •••• 4242” in turn 2");
    expect(s.sourceUrl).toBe("https://cards.example/pay?card=•••• 4242");
    expect(s.excerpt).toBe("Pay with card •••• •••• •••• 4242 exp 12/28\nRouting number •••-•••-021 for the deposit");
    expect(s.project).toBe("Ferry •••• 4242");
    expect(s.workspace).toBe("ws-a");
    expect([s.id, s.runId, s.stepId, s.diff, s.kind]).toEqual([r.id, r.runId, r.stepId, r.diff, r.kind]);
    expect(unmasked(JSON.stringify({ ...s, diff: "" }))).toEqual([]);
  });

  it("shows a review with no number as it was", () => {
    const parsed = parseReview({ id: "s", runId: "r", path: "notes.md", diff: "@@ -1 +1 @@\n-a 2026-12-10\n+b 1.2.3.4\n", excerpt: "order 123456789", sourceUrl: "https://example.com/a/2026/12" });
    if (!("review" in parsed)) throw new Error(parsed.error);
    expect(reviewShown(parsed.review)).toEqual(parsed.review);
    const rows = parseUnified(parsed.review.diff).rows;
    expect(rowsShown(rows)).toEqual(rows);
  });
});

describe("editor.open.v1 with a review that carries a card or routing number", () => {
  it("shows the proposed change masked, with no digit run in any text, title or name, and opens the real file", async () => {
    await act(() => render(<App />, root));
    const out = await invoke({ path: PATH, review: REVIEW });
    expect(out).toMatchObject({ opened: true, path: PATH, review: "shown" });
    const p = panel();
    const all = everything(p);
    expect(unmasked(all)).toEqual([]);
    expect(p.getAttribute("aria-label")).toBe("Proposed change to pay/card •••• 4242.md");
    expect(p.querySelector(".diff")?.getAttribute("aria-label")).toBe("Proposed change to pay/card •••• 4242.md");
    const text = p.textContent ?? "";
    for (const s of ["(+3 −1)", "card: ••••.••••.••••.4242", "card: •••• •••• •••• 5556", '"routing": "••••••021"', "date: 2026-12-10, version 1.2.3.4, phone +44 20 7946 0958", "paid on 10/12/2026",
      "https://cards.example/pay?card=•••• 4242", "Pay with card •••• •••• •••• 4242 exp 12/28", "Routing number •••-•••-021", "run-1", "step-1"]) expect(text).toContain(s);
    // The line numbers are the change's own.
    const numbers = [...p.querySelectorAll(".dr .ln")].map((n) => n.textContent);
    expect(numbers.slice(0, 4)).toEqual(["1", "1", "2", ""]);
    // Open file opens the file by its real path, and the same review sent again is the same review.
    const stats = vi.mocked(mini.fs.stat).mock.calls.length;
    const openFile = [...p.querySelectorAll("button")].find((b) => b.textContent?.trim() === "Open file");
    if (!openFile) throw new Error("No Open file button");
    await act(async () => { openFile.click(); await new Promise((r) => setTimeout(r, 0)); });
    const statted = vi.mocked(mini.fs.stat).mock.calls.slice(stats).map((c) => JSON.stringify(c));
    expect(statted.some((c) => c.includes(PATH))).toBe(true);
    expect(await invoke({ path: PATH, review: REVIEW })).toMatchObject({ path: PATH, review: "duplicate" });
    expect(mini.fs.write).not.toHaveBeenCalled();
  });

  it("masks a Replay rewind's file and point the same way", async () => {
    await act(() => render(<App />, root));
    await invoke({ path: PATH, review: { ...REVIEW, id: "rewind:c1:abc", kind: "rewind", where: "after “Pay card 4242 4242 4242 4242” in turn 2", sourceUrl: undefined, excerpt: undefined } });
    const p = panel();
    expect(unmasked(everything(p))).toEqual([]);
    expect(p.getAttribute("aria-label")).toBe("What a rewind would do to pay/card •••• 4242.md");
    expect(p.textContent).toContain("back to how it was after “Pay card •••• 4242” in turn 2");
  });

  it("shows a review with no card or routing number as written", async () => {
    await act(() => render(<App />, root));
    await invoke({ path: "notes.md", review: { id: "s2", runId: "run-2", path: "notes.md", diff: "--- a/notes.md\n+++ b/notes.md\n@@ -1,1 +1,2 @@\n # Notes\n+order 123456789 on 2026-12-10\n", excerpt: "order 123456789" } });
    const p = panel();
    expect(p.getAttribute("aria-label")).toBe("Proposed change to notes.md");
    expect(p.textContent).toContain("order 123456789 on 2026-12-10");
  });
});
