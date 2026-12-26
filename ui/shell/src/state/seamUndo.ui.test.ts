// @vitest-environment happy-dom
// Living seams, Undo one item: an app may name where a paste or drop landed (a token, ids only); the seam keeps that
// token, and only Undo sends `seam.undo { landing }` back, to the pane it went into and no other. The answer marks the
// crossing as taken back out, or says why not.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { parseAppMessage } from "./bridgeMsg";
import { labSeams, resetLabsForTest } from "./labs";
import { makeSeam } from "./seams";
import { recordAppCrossing, recordAppLift } from "./seamsCrossed";
import { clearSeams, markSeamUndone, recordSeam, seamLog } from "./seamsSession";
import { undoCrossing } from "./seamUndo";

const B = "dev.mini.browser", N = "dev.mini.notes";
const browser = { app: B, item: "b1" }, notes = { app: N, item: "n1" };

describe("seam.crossed with a landing", () => {
  const win = {};
  const ok = (data: unknown) => parseAppMessage({ data, source: win, origin: "null" }, win, "http://127.0.0.1:7410");
  it("keeps a landing token of ids only, and drops one that could carry words, an address or a path", () => {
    expect(ok({ mini: 1, type: "seam.crossed", kind: "link", landing: "n12" })).toEqual({ type: "seam.crossed", kind: "link", via: "paste", landing: "n12" });
    for (const landing of ["two words", "https://fixture.invalid", "a/b", "me@fixture.invalid", "", "x".repeat(65), 12, { id: 1 }]) {
      expect(ok({ mini: 1, type: "seam.crossed", kind: "text", via: "drop", landing })).toEqual({ type: "seam.crossed", kind: "text", via: "drop" });
    }
  });
  it("is kept on the log only for a paste or drop into a known pane", () => {
    expect(makeSeam({ from: browser, to: notes, kind: "paste", content: "link", landing: "n1" }, 1)?.landing).toBe("n1");
    expect(makeSeam({ from: browser, to: { app: N }, kind: "paste", content: "link", landing: "n1" }, 1)?.landing).toBeUndefined();
    expect(makeSeam({ from: browser, to: notes, kind: "share", content: "link", landing: "n1" }, 1)?.landing).toBeUndefined();
    expect(makeSeam({ from: browser, to: notes, kind: "paste", content: "link", landing: "no way" }, 1)?.landing).toBeUndefined();
  });
});

describe("undoCrossing", () => {
  beforeEach(() => { resetLabsForTest(); labSeams.value = true; clearSeams(); });
  afterEach(() => { clearSeams(); resetLabsForTest(); vi.restoreAllMocks(); });

  it("records the landing an app reports with its crossing", () => {
    expect(recordAppLift(browser, { via: "copy", ended: false }, {}, 1000)).toBe(true);
    expect(recordAppCrossing(notes, { kind: "link", via: "paste", landing: "n3" }, 2000)).toBe(true);
    expect(seamLog.value[0]).toMatchObject({ from: browser, to: notes, kind: "paste", content: "link", landing: "n3" });
  });

  it("asks only the pane it went into, with the token only, and marks the crossing taken back out", async () => {
    recordSeam({ from: browser, to: notes, kind: "paste", content: "link", landing: "n3" }, 1000);
    const call = vi.fn(async () => ({ output: { ok: true } }));
    expect(await undoCrossing({ target: "n1", landing: "n3" }, "Notes", { call })).toEqual({ ok: true });
    expect(call).toHaveBeenCalledTimes(1);
    expect(call).toHaveBeenCalledWith("n1", "seam.undo", { landing: "n3" });
    expect(seamLog.value[0]?.undone).toBe(true);
    expect(markSeamUndone("n1", "n3")).toBe(false); // once only
  });

  it("says the app's reason when it could not, and leaves the crossing as it was", async () => {
    recordSeam({ from: browser, to: notes, kind: "drop", content: "text", landing: "n4" }, 1000);
    const call = vi.fn(async () => ({ output: { ok: false, reason: "It was changed since, so Notes left it as it is." } }));
    expect(await undoCrossing({ target: "n1", landing: "n4" }, "Notes", { call })).toEqual({ ok: false, note: "It was changed since, so Notes left it as it is." });
    expect(seamLog.value[0]?.undone).toBeUndefined();
  });

  it("says when the app cannot take things back, did not answer, or the pane is gone", async () => {
    const no = (error: { code: string; message: string }) => ({ call: async () => ({ error }) });
    expect(await undoCrossing({ target: "n1", landing: "n1" }, "Notes", no({ code: "not_found", message: "" }))).toEqual({ ok: false, note: "Notes in this pane can't take it back." });
    expect(await undoCrossing({ target: "n1", landing: "n1" }, "Notes", no({ code: "timeout", message: "" }))).toEqual({ ok: false, note: "Notes did not answer in time." });
    expect(await undoCrossing({ target: "n1", landing: "n1" }, "Notes", no({ code: "gone", message: "" }))).toEqual({ ok: false, note: "Notes is no longer open in that pane." });
  });

  it("sends nothing with the lab off, and only one undo at a time for a crossing", async () => {
    let release: (v: { output: { ok: boolean } }) => void = () => {};
    const call = vi.fn(() => new Promise<{ output: { ok: boolean } }>((r) => { release = r; }));
    const first = undoCrossing({ target: "n1", landing: "n5" }, "Notes", { call });
    expect(await undoCrossing({ target: "n1", landing: "n5" }, "Notes", { call })).toEqual({ ok: false, note: "Still waiting for Notes." });
    release({ output: { ok: true } });
    await first;
    expect(call).toHaveBeenCalledTimes(1);
    labSeams.value = false;
    expect(await undoCrossing({ target: "n1", landing: "n5" }, "Notes", { call })).toEqual({ ok: false, note: "“Remember what moved between panes” is off." });
    expect(call).toHaveBeenCalledTimes(1);
  });
});
