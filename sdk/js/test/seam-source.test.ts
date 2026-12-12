// @vitest-environment happy-dom
// Living seams, a living source: an app may name what a copy or drag lifts with a token (`mini.seam.source`), sent on
// `seam.lifted` (ids only), and later say that it changed (`mini.seam.changed`, the token only). Nothing about what.
import { afterEach, describe, expect, it, vi } from "vitest";
import { parseSeamChanged, parseSeamLifted } from "@mini/types/seam";
import { installSeamLift, makeSeam } from "../src/seam";

describe("the source token", () => {
  let stop: () => void = () => {};
  afterEach(() => { stop(); vi.useRealTimers(); });

  it("rides on a copy and a drag start, read when they happen, says which (cut too), and never on the drag's end", () => {
    vi.useFakeTimers();
    const posts: Record<string, unknown>[] = [];
    document.body.innerHTML = '<textarea id="ta">hello there</textarea><div id="drag" draggable="true"></div>';
    const s = makeSeam(() => {}, () => 0, () => document);
    const asked: string[] = [];
    let n = 0;
    s.source((how) => { asked.push(how); return how === "cut" ? null : `s${++n}`; });
    stop = installSeamLift({ post: (_t, p) => { if (p) posts.push(p); } }, document, () => s.placeNow(), (how) => s.sourceNow(how));
    const ta = document.getElementById("ta") as HTMLTextAreaElement;
    ta.focus(); ta.setSelectionRange(0, 5);
    ta.dispatchEvent(new Event("copy", { bubbles: true, cancelable: true }));
    ta.dispatchEvent(new Event("cut", { bubbles: true, cancelable: true }));
    vi.runAllTimers();
    const d = document.getElementById("drag") as HTMLElement;
    d.dispatchEvent(new Event("dragstart", { bubbles: true, cancelable: true }));
    vi.runAllTimers();
    d.dispatchEvent(new Event("dragend", { bubbles: true }));
    expect(asked).toEqual(["copy", "cut", "drag"]);
    expect(posts).toEqual([{ via: "copy", source: "s1" }, { via: "copy" }, { via: "drag", source: "s2" }, { via: "drag", ended: true }]);
  });

  it("is not asked for a copy with nothing selected, and sends no token that could carry words", () => {
    const s = makeSeam(() => {}, () => 0, () => document);
    let token: unknown = "two words";
    const off = s.source(() => token as string);
    expect(s.sourceNow("copy")).toBeUndefined();
    token = "a/b"; expect(s.sourceNow("copy")).toBeUndefined();
    token = "s_1"; expect(s.sourceNow("copy")).toBe("s_1");
    s.source(() => { throw new Error("app bug"); });
    expect(s.sourceNow("drag")).toBeUndefined();
    off(); // an older stop does not take away the newer one
    s.source(() => "s9");
    expect(s.sourceNow("copy")).toBe("s9");
  });

  it("changed sends the token only, and nothing for one that is not a token", () => {
    const sent: Record<string, unknown>[] = [];
    const s = makeSeam(() => {}, () => 0, () => document, (p) => sent.push(p));
    expect(s.changed("s1")).toBe(true);
    expect(s.changed("the new words")).toBe(false);
    expect(sent).toEqual([{ source: "s1" }]);
  });

  it("the shell's parsers keep the token only", () => {
    expect(parseSeamLifted({ via: "copy", source: "s1", text: "x" })).toEqual({ via: "copy", ended: false, source: "s1" });
    expect(parseSeamLifted({ via: "copy", source: "has space" })).toEqual({ via: "copy", ended: false });
    expect(parseSeamChanged({ source: "s1", text: "x" })).toEqual({ source: "s1" });
    expect(parseSeamChanged({ source: "x".repeat(65) })).toBeNull();
  });
});
