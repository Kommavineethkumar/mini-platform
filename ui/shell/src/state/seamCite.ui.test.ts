// @vitest-environment happy-dom
// Living seams, round seventy-two: a quote names its source in the source app's words. On the press of "Quote into ...",
// and only with the lab on, a selection made in the Reader (with its seam place) first asks that pane, and no other,
// `seam.cite { place }`; its one plain line ("Deep-sea vents, p. 12") becomes the quote's title for that press only.
// The seam log never keeps it. Any other app, a selection with no place, or a pane that refuses or is slow, leaves the
// quote as it was.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { signal } from "@preact/signals";
import { parseSeamCite, SEAM_QUOTE_TITLE_MAX } from "@mini/types/seam";

vi.mock("../api/client", async (orig) => {
  const m = await orig<typeof import("../api/client")>();
  return { ...m, api: { ...m.api, saveCoreSettings: vi.fn(async () => ({})), coreSettings: vi.fn(async () => ({})) } };
});
vi.mock("./store", async (orig) => {
  const real = await orig<typeof import("./store")>();
  return { ...real, appById: signal(new Map([["dev.mini.notes", { manifest: { name: "Notes" } }], ["dev.mini.reader", { manifest: { name: "Reader" } }]])) };
});

import { labSeams, resetLabsForTest } from "./labs";
import { closeLasso, type LassoSelection } from "./lasso";
import { citeOf, quoteAcross, SEAM_CITE_TIMEOUT_MS, type SeamQuoteDeps } from "./seamQuote";
import { clearSeams, seamLog } from "./seamsSession";

const R = "dev.mini.reader", N = "dev.mini.notes", B = "dev.mini.browser";
const target = { item: "n", app: N, side: "right" as const };
const place = { docRef: "d-0123456789abcdef", page: 12 };
const sel = (over: Partial<LassoSelection> = {}): LassoSelection => ({
  app: R, appName: "Reader", kind: "text", text: "Vents release hydrogen at a steady rate.", rect: { x: 0, y: 0, w: 10, h: 10 }, item: "r", place, ...over,
});

type Call = SeamQuoteDeps["call"];
/** A fake bridge: the Reader pane answers `seam.cite` with `cite`, Notes takes the quote with a landing token. */
function bridge(cite: Awaited<ReturnType<Call>> | (() => Promise<Awaited<ReturnType<Call>>>)) {
  return vi.fn<Call>(async (_item, _app, name) => {
    if (name === "seam.cite") return typeof cite === "function" ? cite() : cite;
    return { output: { ok: true, landing: "nq.7" } };
  });
}

beforeEach(() => { resetLabsForTest(); labSeams.value = true; clearSeams(); closeLasso(); });
afterEach(() => { clearSeams(); closeLasso(); resetLabsForTest(); vi.restoreAllMocks(); });

describe("the cite's answer", () => {
  it("keeps one plain line within the title's limit, and nothing from a refusal", () => {
    expect(parseSeamCite({ ok: true, title: " Deep-sea\nvents,​ p. 12 " })).toBe("Deep-sea vents, p. 12");
    expect(parseSeamCite({ ok: true, title: "x".repeat(SEAM_QUOTE_TITLE_MAX + 1) })).toBeNull();
    expect(parseSeamCite({ ok: false, reason: "That PDF is not open in this pane now." })).toBeNull();
    expect(parseSeamCite({ ok: true, title: "   " })).toBeNull();
    expect(parseSeamCite({ ok: true, title: 12 })).toBeNull();
    expect(parseSeamCite(null)).toBeNull();
  });
});

describe("a quote out of the Reader names the paper and page", () => {
  it("asks the pane it was selected in, then quotes with that line, and the log keeps none of it", async () => {
    const call = bridge({ output: { ok: true, title: "Deep-sea vents, p. 12" } });
    expect(await quoteAcross(sel(), target, "Notes", { call, toast: vi.fn() })).toEqual({ ok: true });
    expect(call).toHaveBeenCalledTimes(2);
    expect(call).toHaveBeenNthCalledWith(1, "r", R, "seam.cite", { place }, SEAM_CITE_TIMEOUT_MS);
    expect(call).toHaveBeenNthCalledWith(2, "n", N, "seam.quote", { text: "Vents release hydrogen at a steady rate.", title: "Deep-sea vents, p. 12", from: "Reader" });
    expect(seamLog.value).toEqual([{ from: { app: R, item: "r" }, to: { app: N, item: "n" }, kind: "quote", content: "text", place, landing: "nq.7", at: expect.any(Number) }]);
    const log = JSON.stringify(seamLog.value);
    for (const w of ["Deep-sea", "p. 12", "hydrogen"]) expect(log).not.toContain(w);
  });

  it("quotes as before when the Reader refuses, fails, is slow or says too much", async () => {
    const answers: (() => Promise<Awaited<ReturnType<Call>>>)[] = [
      async () => ({ output: { ok: false, reason: "That PDF is not open in this pane now." } }),
      async () => ({ error: { code: "timeout", message: "late" } }),
      async () => ({ error: { code: "gone", message: "closed" } }),
      async () => ({ output: { ok: true, title: "y".repeat(SEAM_QUOTE_TITLE_MAX + 5) } }),
      async () => { throw new Error("bridge broke"); },
    ];
    for (const a of answers) {
      clearSeams();
      const call = bridge(a);
      expect(await quoteAcross(sel(), target, "Notes", { call, toast: vi.fn() })).toEqual({ ok: true });
      expect(call).toHaveBeenLastCalledWith("n", N, "seam.quote", { text: "Vents release hydrogen at a steady rate.", from: "Reader" });
      expect(seamLog.value).toHaveLength(1);
    }
  });

  it("asks nothing of an app that does not name its sources, or of a selection with no place", async () => {
    const call = bridge({ output: { ok: true, title: "Should not be used" } });
    await quoteAcross(sel({ app: B, appName: "Browser", title: "Tideline Coffee", place: { tabId: "t1" } }), target, "Notes", { call, toast: vi.fn() });
    await quoteAcross(sel({ place: undefined }), target, "Notes", { call, toast: vi.fn() });
    const names = call.mock.calls.map((c) => c[2]);
    expect(names).toEqual(["seam.quote", "seam.quote"]);
    expect(call.mock.calls[0]?.[3]).toMatchObject({ title: "Tideline Coffee" });
    expect(call.mock.calls[1]?.[3]).not.toHaveProperty("title");
  });

  it("asks nothing and sends nothing with the lab off, and stops if the lab goes off while it waits", async () => {
    labSeams.value = false;
    const call = bridge({ output: { ok: true, title: "Deep-sea vents, p. 12" } });
    expect(await citeOf(sel(), { call })).toBeUndefined();
    expect(await quoteAcross(sel(), target, "Notes", { call, toast: vi.fn() })).toEqual({ ok: false, note: "“Remember what moved between panes” is off." });
    expect(call).not.toHaveBeenCalled();

    labSeams.value = true;
    const slow = bridge(async () => { labSeams.value = false; return { output: { ok: true, title: "Deep-sea vents, p. 12" } }; });
    expect(await quoteAcross(sel(), target, "Notes", { call: slow, toast: vi.fn() })).toEqual({ ok: false, note: "“Remember what moved between panes” is off." });
    expect(slow.mock.calls.map((c) => c[2])).toEqual(["seam.cite"]);
    expect(seamLog.value).toEqual([]);
  });
});

describe("a quote out of Notes or the Editor names the note, or the file and line (round seventy-four)", () => {
  const E = "dev.mini.editor";
  it("asks the Notes pane it was selected in for the note's title, and the log keeps none of it", async () => {
    const notePlace = { noteId: "n_1" };
    const call = bridge({ output: { ok: true, title: "Ring buffers" } });
    const toEditor = { item: "e", app: E, side: "right" as const };
    expect(await quoteAcross(sel({ app: N, appName: "Notes", item: "nl", text: "head chases tail", place: notePlace }), toEditor, "Editor", { call, toast: vi.fn() })).toEqual({ ok: true });
    expect(call).toHaveBeenNthCalledWith(1, "nl", N, "seam.cite", { place: notePlace }, SEAM_CITE_TIMEOUT_MS);
    expect(call).toHaveBeenNthCalledWith(2, "e", E, "seam.quote", { text: "head chases tail", title: "Ring buffers", from: "Notes" });
    expect(JSON.stringify(seamLog.value)).not.toContain("Ring buffers");
  });

  it("asks the Editor pane for the file and line, and quotes as before when it refuses", async () => {
    const filePlace = { fileRef: "f-0123456789ab", line: 42, column: 3 };
    const editorSel = sel({ app: E, appName: "Editor", item: "e", text: "const head = 0;", place: filePlace });
    const call = bridge({ output: { ok: true, title: "seams.ts, line 42" } });
    expect(await quoteAcross(editorSel, target, "Notes", { call, toast: vi.fn() })).toEqual({ ok: true });
    expect(call).toHaveBeenNthCalledWith(1, "e", E, "seam.cite", { place: filePlace }, SEAM_CITE_TIMEOUT_MS);
    expect(call).toHaveBeenNthCalledWith(2, "n", N, "seam.quote", { text: "const head = 0;", title: "seams.ts, line 42", from: "Editor" });
    expect(JSON.stringify(seamLog.value)).not.toContain("seams.ts");

    clearSeams();
    const refused = bridge({ output: { ok: false, reason: "The Editor no longer knows which file that came from." } });
    expect(await quoteAcross(editorSel, target, "Notes", { call: refused, toast: vi.fn() })).toEqual({ ok: true });
    expect(refused).toHaveBeenLastCalledWith("n", N, "seam.quote", { text: "const head = 0;", from: "Editor" });
  });

  it("asks nothing of Notes or the Editor with the lab off", async () => {
    labSeams.value = false;
    const call = bridge({ output: { ok: true, title: "Ring buffers" } });
    expect(await citeOf(sel({ app: N, appName: "Notes", item: "nl", place: { noteId: "n_1" } }), { call })).toBeUndefined();
    expect(await citeOf(sel({ app: E, appName: "Editor", item: "e", place: { fileRef: "f-0123456789ab", line: 1 } }), { call })).toBeUndefined();
    expect(call).not.toHaveBeenCalled();
  });
});
