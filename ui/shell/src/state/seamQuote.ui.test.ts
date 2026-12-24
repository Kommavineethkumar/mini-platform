// @vitest-environment happy-dom
// Living seams, quote the selection: with the lab on, the panes across a seam from the selection's pane that take a quote
// are offered; only the press sends that one pane `seam.quote` with the words and their source; the seam log keeps the
// kind and the landing token, never the words, the title or the address; Undo then works from the ledger as for a paste.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { signal } from "@preact/signals";
import { parseSeamQuote, quoteSourceUrl, SEAM_QUOTE_MAX } from "@mini/types/seam";

vi.mock("../api/client", async (orig) => {
  const m = await orig<typeof import("../api/client")>();
  return { ...m, api: { ...m.api, saveCoreSettings: vi.fn(async () => ({})), coreSettings: vi.fn(async () => ({})) } };
});
vi.mock("./store", async (orig) => {
  const real = await orig<typeof import("./store")>();
  return { ...real, appById: signal(new Map([["dev.mini.notes", { manifest: { name: "Notes" } }], ["dev.mini.browser", { manifest: { name: "Browser" } }]])) };
});

import { labSeams, resetLabsForTest } from "./labs";
import { closeLasso, lassoRun, lassoSelection, setLassoSelection, type LassoSelection } from "./lasso";
import { ledgerRows, rowLine } from "./seamDivider";
import { publishSeamLayout, quoteAcross, quoteLabel, quoteTargets, runQuote, seamLayout, seamNeighbours, type SeamLayout } from "./seamQuote";
import { clearSeams, seamLog } from "./seamsSession";
import { undoCrossing } from "./seamUndo";

function must<T>(v: T | null | undefined): T { if (v == null) throw new Error("missing value"); return v; }

const B = "dev.mini.browser", N = "dev.mini.notes", T = "dev.mini.terminal";
const p = (id: string, appId: string) => ({ id, appId });
const twoCols: SeamLayout = { slots: [p("b", B), p("n", N)], dock: null, above: [] };
const sel = (over: Partial<LassoSelection> = {}): LassoSelection => ({
  app: B, appName: "Browser", kind: "text", text: "roasted within 48 hours of order", rect: { x: 0, y: 0, w: 10, h: 10 },
  url: "https://tideline.fixture.invalid/beans?session=abc#top", title: "Tideline Coffee", item: "b", ...over,
});

beforeEach(() => { resetLabsForTest(); labSeams.value = true; clearSeams(); closeLasso(); });
afterEach(() => { clearSeams(); closeLasso(); resetLabsForTest(); vi.restoreAllMocks(); });

describe("the quote's shape", () => {
  it("keeps the text's lines, one plain title line, and an address without its query, fragment or user", () => {
    expect(parseSeamQuote({ text: "  a\r\nb  ", title: "Tide\nline   Coffee", url: "https://me:pw@x.fixture.invalid/p/q?token=1#f", from: "Browser", extra: "dropped" }))
      .toEqual({ text: "a\nb", title: "Tide line Coffee", url: "https://x.fixture.invalid/p/q", from: "Browser" });
    expect(quoteSourceUrl("javascript:alert(1)")).toBeNull();
    expect(quoteSourceUrl("file:///etc/passwd")).toBeNull();
    expect(quoteSourceUrl("https://x.fixture.invalid/")).toBe("https://x.fixture.invalid");
  });
  it("refuses no text and too much text rather than cutting it", () => {
    expect(parseSeamQuote({ text: "   " })).toBeNull();
    expect(parseSeamQuote({ text: "x".repeat(SEAM_QUOTE_MAX + 1) })).toBeNull();
    expect(parseSeamQuote(null)).toBeNull();
  });
});

describe("which panes are across a seam", () => {
  it("finds the columns beside a pane and skips empty slots", () => {
    const l: SeamLayout = { slots: [p("a", N), p("b", B), p("c", N)], dock: null, above: [] };
    expect(seamNeighbours("b", l)).toEqual([{ item: "a", app: N, side: "left" }, { item: "c", app: N, side: "right" }]);
    expect(seamNeighbours("b", { slots: [null, p("b", B), p("c", N)], dock: null, above: [] })).toEqual([{ item: "c", app: N, side: "right" }]);
    expect(seamNeighbours("zz", l)).toEqual([]);
    expect(seamNeighbours("b", null)).toEqual([]);
  });
  it("reaches the nearest pane past an empty slot, as the drawn seam does (round sixty-eight)", () => {
    const l: SeamLayout = { slots: [p("a", B), null, p("c", N)], dock: null, above: [] };
    expect(seamNeighbours("a", l)).toEqual([{ item: "c", app: N, side: "right" }]);
    expect(seamNeighbours("c", l)).toEqual([{ item: "a", app: B, side: "left" }]);
    expect(quoteTargets("a", l)).toEqual([{ item: "c", app: N, side: "right" }]);
    // Never further than the nearest pane.
    expect(seamNeighbours("a", { slots: [p("a", B), p("b", B), p("c", N)], dock: null, above: [] })).toEqual([{ item: "b", app: B, side: "right" }]);
  });
  it("crosses the dock's top edge both ways", () => {
    const l: SeamLayout = { slots: [p("a", B), p("c", N)], dock: p("d", N), above: [p("a", B), p("c", N)] };
    expect(seamNeighbours("a", l)).toEqual([{ item: "c", app: N, side: "right" }, { item: "d", app: N, side: "dock" }]);
    expect(seamNeighbours("d", l)).toEqual([{ item: "a", app: B, side: "above", column: 0 }, { item: "c", app: N, side: "above", column: 1 }]);
  });
  it("offers only panes whose app takes a quote, and words each row by where it sits", () => {
    const l: SeamLayout = { slots: [p("n1", N), p("b", B), p("t", T)], dock: null, above: [] };
    const ts = quoteTargets("b", l);
    expect(ts).toEqual([{ item: "n1", app: N, side: "left" }]);
    expect(quoteLabel(must(ts[0]), "Notes")).toBe("Quote into Notes on the left");
    expect(quoteLabel({ item: "d", app: N, side: "dock" }, "Notes")).toBe("Quote into Notes in the dock");
    const above = [{ item: "x", app: N, side: "above" as const, column: 0 }, { item: "y", app: N, side: "above" as const, column: 1 }];
    expect(quoteLabel(must(above[1]), "Notes", above)).toBe("Quote into Notes above, column 2");
  });
  it("offers the Agent's pane too, whose message box takes a quote as a draft", () => {
    const A = "dev.mini.agent";
    const l: SeamLayout = { slots: [p("b", B), p("a", A)], dock: p("n", N), above: [p("b", B), p("a", A)] };
    expect(quoteTargets("b", l)).toEqual([{ item: "a", app: A, side: "right" }, { item: "n", app: N, side: "dock" }]);
    expect(quoteLabel({ item: "a", app: A, side: "right" }, "Agent")).toBe("Quote into Agent on the right");
  });
  it("offers the Canvas's pane too, whose board takes a quote as a sticky note", () => {
    const C = "dev.mini.canvas";
    const l: SeamLayout = { slots: [p("c", C), p("b", B)], dock: null, above: [] };
    expect(quoteTargets("b", l)).toEqual([{ item: "c", app: C, side: "left" }]);
    expect(quoteLabel({ item: "c", app: C, side: "left" }, "Canvas")).toBe("Quote into Canvas on the left");
  });
  it("offers the Editor's pane too, which writes a quote into the file in front", () => {
    const E = "dev.mini.editor";
    const l: SeamLayout = { slots: [p("b", B), p("e", E)], dock: p("t", T), above: [p("b", B), p("e", E)] };
    expect(quoteTargets("b", l)).toEqual([{ item: "e", app: E, side: "right" }]);
    // From the Editor itself, Notes across its seam is offered, and the Terminal in the dock is not.
    expect(quoteTargets("e", { slots: [p("n", N), p("e", E)], dock: p("t", T), above: [p("n", N), p("e", E)] })).toEqual([{ item: "n", app: N, side: "left" }]);
  });
  it("forgets what is on screen when the lab goes off", () => {
    publishSeamLayout(twoCols);
    expect(seamLayout.value?.slots.map((s) => s?.id)).toEqual(["b", "n"]);
    labSeams.value = false;
    expect(seamLayout.value).toBeNull();
  });
});

describe("quoteAcross", () => {
  const target = { item: "n", app: N, side: "right" as const };

  it("sends only the pane chosen, and records the kind and token, never the words, title or address", async () => {
    const call = vi.fn(async () => ({ output: { ok: true, landing: "nq.1" } }));
    expect(await quoteAcross(sel(), target, "Notes", { call, toast: vi.fn() })).toEqual({ ok: true });
    expect(call).toHaveBeenCalledTimes(1);
    expect(call).toHaveBeenCalledWith("n", N, "seam.quote", { text: "roasted within 48 hours of order", title: "Tideline Coffee", url: "https://tideline.fixture.invalid/beans", from: "Browser" });
    expect(seamLog.value).toEqual([{ from: { app: B, item: "b" }, to: { app: N, item: "n" }, kind: "quote", content: "text", landing: "nq.1", at: expect.any(Number) }]);
    const log = JSON.stringify(seamLog.value);
    for (const w of ["roasted", "Tideline", "fixture.invalid"]) expect(log).not.toContain(w);
  });

  it("shows on the ledger as a quote, and its Undo goes to that pane with the token", async () => {
    await quoteAcross(sel(), target, "Notes", { call: async () => ({ output: { ok: true, landing: "nq.1" } }), toast: vi.fn() });
    const shown = [p("b", B), p("n", N)];
    const { rows } = ledgerRows(seamLog.value, { left: "b", right: "n" }, shown);
    expect(rows[0]).toMatchObject({ kind: "quote", landing: "nq.1", side: "left", target: "n" });
    expect(rowLine(must(rows[0]), "Browser", "Notes")).toBe("Text quoted from Browser");
    const call = vi.fn(async () => ({ output: { ok: true } }));
    expect(await undoCrossing({ target: "n", landing: "nq.1" }, "Notes", { call })).toEqual({ ok: true });
    expect(call).toHaveBeenCalledWith("n", "seam.undo", { landing: "nq.1" });
  });

  it("does nothing with the lab off", async () => {
    labSeams.value = false;
    const call = vi.fn();
    expect(await quoteAcross(sel(), target, "Notes", { call, toast: vi.fn() })).toEqual({ ok: false, note: "“Remember what moved between panes” is off." });
    expect(call).not.toHaveBeenCalled();
  });

  it("says why not, and records nothing, when the app refuses or is gone", async () => {
    expect(await quoteAcross(sel(), target, "Notes", { call: async () => ({ output: { ok: false, reason: "That note is view only." } }), toast: vi.fn() }))
      .toEqual({ ok: false, note: "That note is view only." });
    expect(await quoteAcross(sel(), target, "Notes", { call: async () => ({ error: { code: "gone" } }), toast: vi.fn() }))
      .toEqual({ ok: false, note: "Notes is no longer open in that pane." });
    expect(await quoteAcross(sel(), target, "Notes", { call: async () => ({ error: { code: "not_found" } }), toast: vi.fn() }))
      .toEqual({ ok: false, note: "Notes in that pane can't take a quote." });
    expect(seamLog.value).toEqual([]);
  });

  it("refuses a selection with no pane, a picture, or the pane it came from", async () => {
    const call = vi.fn();
    const d = { call, toast: vi.fn() };
    expect((await quoteAcross(sel({ item: undefined }), target, "Notes", d)).ok).toBe(false);
    expect((await quoteAcross(sel({ kind: "image" }), target, "Notes", d)).ok).toBe(false);
    expect((await quoteAcross(sel(), { ...target, item: "b" }, "Notes", d)).ok).toBe(false);
    expect(call).not.toHaveBeenCalled();
  });

  it("records a crossing without Undo when the app gives no landing", async () => {
    await quoteAcross(sel(), target, "Notes", { call: async () => ({ output: { ok: true, landing: "two words" } }), toast: vi.fn() });
    expect(seamLog.value[0]?.landing).toBeUndefined();
  });
});

describe("runQuote, the Lasso card's press", () => {
  const target = { item: "n", app: N, side: "right" as const };

  it("closes the card with a short toast once it landed", async () => {
    setLassoSelection(sel());
    const toast = vi.fn();
    await runQuote(target, { call: async () => ({ output: { ok: true, landing: "nq.2" } }), toast });
    expect(toast).toHaveBeenCalledWith("Quoted into Notes");
    expect(lassoSelection.value).toBeNull();
  });

  it("keeps the card open with the reason when the app says no", async () => {
    setLassoSelection(sel());
    await runQuote(target, { call: async () => ({ output: { ok: false, reason: "Open a note in that pane, then quote into it." } }), toast: vi.fn() });
    expect(lassoRun.value).toEqual({ status: "error", label: "Quoting into Notes", error: "Open a note in that pane, then quote into it." });
    expect(lassoSelection.value).not.toBeNull();
  });

  it("leaves a card closed mid-press closed", async () => {
    setLassoSelection(sel());
    let answer: (v: unknown) => void = () => {};
    const done = runQuote(target, { call: () => new Promise((r) => { answer = r as (v: unknown) => void; }), toast: vi.fn() });
    expect(lassoRun.value.status).toBe("running");
    closeLasso();
    answer({ output: { ok: false, reason: "no" } });
    await done;
    expect(lassoRun.value.status).toBe("idle");
  });
});
