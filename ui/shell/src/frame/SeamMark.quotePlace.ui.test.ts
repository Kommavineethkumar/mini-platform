// @vitest-environment happy-dom
// Living seams, round sixty: a quote leads back to where it was selected. The app's selection report carries its seam place
// (ids only); the Lasso keeps it only with the lab on; the quote's crossing records it; and only the person's press of "Go to
// where it came from" hands it back, to the pane it came from alone. Nothing but ids reaches the log.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";

const store = vi.hoisted(() => ({ focusView: vi.fn(), deliverParams: vi.fn(), toast: vi.fn() }));
vi.mock("../state/store", async () => {
  const { signal } = await import("@preact/signals");
  return { ...store, appById: signal(new Map()), activeWorkspaceId: signal(undefined) };
});
vi.mock("./focusReturn", () => ({ focusFrontView: vi.fn() }));
vi.mock("../api/client", async (orig) => {
  const m = await orig<typeof import("../api/client")>();
  return { ...m, api: { ...m.api, saveCoreSettings: vi.fn(async () => ({})), coreSettings: vi.fn(async () => ({})) } };
});

import { SeamMark } from "./SeamMark";
import { parseAppMessage } from "../state/bridgeMsg";
import { labSeams, resetLabsForTest } from "../state/labs";
import type { LassoSelection } from "../state/lasso";
import { dividerSeams } from "../state/seamDivider";
import { quoteAcross, selectionSeamPlace, type SeamQuoteDeps } from "../state/seamQuote";
import { seamPairs } from "../state/seams";
import { clearSeams, seamLog } from "../state/seamsSession";

function must<T>(v: T | null | undefined, what = "value"): T { if (v == null) throw new Error(`missing ${what}`); return v; }

const R = "dev.mini.reader", N = "dev.mini.notes";
const shown = [{ id: "r", appId: R }, { id: "n", appId: N }];
const PDF_PLACE = { docRef: "d_3", page: 12, block: 4 };
const sel = (over: Partial<LassoSelection> = {}): LassoSelection => ({
  app: R, appName: "Reader", kind: "text", text: "the tide fell by a metre", rect: { x: 0, y: 0, w: 10, h: 10 }, title: "Harbour survey", item: "r", ...over,
});
const deps = (): SeamQuoteDeps & { call: ReturnType<typeof vi.fn> } => ({ call: vi.fn(async () => ({ output: { ok: true, landing: "q_1" } })), toast: vi.fn() });

const win = {} as Window;
const msg = (data: Record<string, unknown>) => parseAppMessage({ data: { mini: 1, type: "selection", text: "hi", ...data }, source: win, origin: "null" } as never, win, "http://127.0.0.1:7410");

let root: HTMLElement;
beforeEach(() => {
  resetLabsForTest(); labSeams.value = true; clearSeams();
  root = document.createElement("div"); document.body.append(root);
  store.focusView.mockClear(); store.deliverParams.mockClear();
});
afterEach(() => { act(() => render(null, root)); root.remove(); clearSeams(); resetLabsForTest(); });

describe("the selection report's place", () => {
  it("is kept from the frame's report as ids only, and never for a private or cleared selection", () => {
    expect(msg({ place: PDF_PLACE })).toEqual({ type: "selection", text: "hi", place: PDF_PLACE });
    expect(msg({ place: { q: "meeting notes" } })).toEqual({ type: "selection", text: "hi" });
    expect(msg({ place: { path: "/home/me/survey.pdf" } })).toEqual({ type: "selection", text: "hi" });
    expect(msg({ place: { url: "https://fixture.invalid/x" } })).toEqual({ type: "selection", text: "hi" });
    expect(msg({ place: PDF_PLACE, private: true })).toEqual({ type: "selection", text: "", private: true });
    expect(msg({ text: "", place: PDF_PLACE })).toEqual({ type: "selection", text: "" });
  });
  it("is kept with the Lasso's selection only while the lab is on", () => {
    expect(selectionSeamPlace(PDF_PLACE)).toEqual(PDF_PLACE);
    expect(selectionSeamPlace({ q: "words in it" })).toBeUndefined();
    expect(selectionSeamPlace(undefined)).toBeUndefined();
    labSeams.value = false;
    expect(selectionSeamPlace(PDF_PLACE)).toBeUndefined();
  });
});

describe("a quote's way back", () => {
  it("records where it was selected, and Go to where it came from hands it back to that pane only, on the press", async () => {
    const d = deps();
    expect(await quoteAcross(sel({ place: PDF_PLACE }), { item: "n", app: N, side: "right" }, "Notes", d)).toEqual({ ok: true });
    // The words went to the Notes pane for that press; the log keeps the place's ids and the landing token, never the words.
    // Round seventy-two: the Reader pane is first asked to name the paper and page (`seam.cite`, here with no answer to use).
    expect(d.call.mock.calls.map((c) => c[2])).toEqual(["seam.cite", "seam.quote"]);
    expect(d.call.mock.calls[0]?.[0]).toBe("r");
    expect(d.call.mock.calls[1]?.[0]).toBe("n");
    const s = must(seamLog.value[0], "crossing");
    expect(s).toMatchObject({ kind: "quote", content: "text", place: PDF_PLACE, landing: "q_1" });
    expect(JSON.stringify(seamLog.value)).not.toContain("tide");
    expect(JSON.stringify(seamLog.value)).not.toContain("Harbour");
    expect(store.deliverParams).not.toHaveBeenCalled();

    const [div] = dividerSeams(seamPairs(seamLog.value), shown, shown);
    act(() => render(h(SeamMark, { seam: must(div, "divider seam"), leftName: "Reader", rightName: "Notes", style: {}, shown }), root));
    act(() => must(root.querySelector<HTMLButtonElement>(".seam-badge"), "badge").focus());
    expect(must(root.querySelector(".lg-what"), "row").textContent).toContain("Text quoted from Reader");
    const go = must(root.querySelector<HTMLButtonElement>(".lg-go"), "Go to");
    expect(go.getAttribute("aria-label")).toBe("Go to where it came from: Reader, the place it was taken from");
    expect(store.deliverParams).not.toHaveBeenCalled();
    act(() => go.click());
    expect(store.focusView).toHaveBeenCalledWith("r");
    expect(store.deliverParams).toHaveBeenCalledTimes(1);
    expect(store.deliverParams).toHaveBeenCalledWith("r", PDF_PLACE);
  });

  it("names no place when the app gave none, or gave one that could carry words", async () => {
    await quoteAcross(sel(), { item: "n", app: N, side: "right" }, "Notes", deps());
    expect(must(seamLog.value[0], "crossing").place).toBeUndefined();
    clearSeams();
    // A place that could carry words is dropped at the quote too, whatever the selection held.
    await quoteAcross(sel({ place: { q: "words in it" } as never }), { item: "n", app: N, side: "right" }, "Notes", deps());
    expect(must(seamLog.value[0], "crossing").place).toBeUndefined();
  });

  it("records nothing with the lab off", async () => {
    labSeams.value = false;
    expect(await quoteAcross(sel({ place: PDF_PLACE }), { item: "n", app: N, side: "right" }, "Notes", deps())).toEqual({ ok: false, note: "“Remember what moved between panes” is off." });
    expect(seamLog.value).toEqual([]);
  });
});
