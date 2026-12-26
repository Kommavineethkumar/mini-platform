// @vitest-environment happy-dom
// "Show me that note" (notes.show.v1): what is asked of the view, which note a title means, and when the view starts it.
import { render } from "preact";
import { act } from "preact/test-utils";
import { describe, expect, it, vi } from "vitest";
import { FRESH_MS, askedToShow, noteCalled, showParams, wayOf, type Shown } from "../src/show/model";
import { useShow, type ShowOptions } from "../src/show/useShow";

describe("what is asked", () => {
  it("a way that is known, page unless one is given", () => {
    expect([wayOf(undefined), wayOf("aloud")]).toEqual(["page", "aloud"]);
    expect(() => wayOf("video")).toThrow(/one of page, slides, writing, aloud/);
  });
  it("reads back from the view's params while it is new, and only then", () => {
    expect(askedToShow(showParams("n_1", "slides", 1000), 1200)).toEqual({ id: "n_1", way: "slides" });
    expect(askedToShow(showParams("n_1", "slides", 1000), 1001 + FRESH_MS)).toBeNull();
    expect(askedToShow(showParams("n_1", "page", 1000), 1200)).toBeNull();
    expect(askedToShow({ noteId: "n_1", show: "slides" }, 1200)).toBeNull();
    expect(askedToShow({ noteId: "n_1", show: "delete", at: 1200 }, 1200)).toBeNull();
  });
  it("a title means the one note of that name", () => {
    const notes = [{ id: "a", title: "Plan" }, { id: "b", title: "Plan B" }, { id: "c", title: "Shop" }, { id: "d", title: "shop " }];
    expect(noteCalled(" plan", notes).id).toBe("a");
    expect(() => noteCalled("Shop", notes)).toThrow(/2 notes are called.*c, d/);
    expect(() => noteCalled("Trip", notes)).toThrow(/no note called/);
  });
});

describe("the view", () => {
  const host = document.createElement("div");
  const ways = () => ({ calm: { on: false, start: vi.fn(), leave: vi.fn() }, present: { start: vi.fn(), close: vi.fn() }, aloud: { start: vi.fn() } });
  const Probe = (o: ShowOptions) => { useShow(o); return null; };
  const draw = (o: ShowOptions) => act(async () => { render(<Probe {...o} />, host); });
  it("starts it once, when the note is there and can be shown that way", async () => {
    const asked: Shown = { id: "n_1", way: "slides" }, w = ways();
    await draw({ asked, noteId: null, ...w });
    await draw({ asked, noteId: "n_2", ...w });
    await draw({ asked, noteId: "n_1", ...w, present: { close: w.present.close } });
    expect(w.present.start).not.toHaveBeenCalled();
    await draw({ asked, noteId: "n_1", ...w });
    await draw({ asked, noteId: "n_1", ...w });
    expect(w.present.start).toHaveBeenCalledTimes(1);
    // The same again is a new ask.
    await draw({ asked: { ...asked }, noteId: "n_1", ...w });
    expect(w.present.start).toHaveBeenCalledTimes(2);
  });
  it("the writing mode makes room for slides, and slides for the writing mode", async () => {
    const w = ways();
    await draw({ asked: { id: "n_1", way: "slides" }, noteId: "n_1", ...w, calm: { ...w.calm, on: true } });
    expect([w.calm.leave.mock.calls.length, w.present.start.mock.calls.length]).toEqual([1, 0]);
    await draw({ asked: { id: "n_1", way: "writing" }, noteId: "n_1", ...w });
    expect([w.present.close.mock.calls.length, w.calm.start.mock.calls.length]).toEqual([1, 1]);
  });
  it("what could not be done for so long is let go", async () => {
    const w = ways(), asked: Shown = { id: "n_1", way: "aloud" }, clock = vi.spyOn(Date, "now").mockReturnValue(1000);
    await draw({ asked, noteId: null, ...w });
    clock.mockReturnValue(2000 + FRESH_MS);
    await draw({ asked, noteId: "n_1", ...w });
    clock.mockRestore();
    await draw({ asked, noteId: "n_1", ...w });
    expect(w.aloud.start).not.toHaveBeenCalled();
  });
});
