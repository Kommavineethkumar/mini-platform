import { describe, expect, it } from "vitest";
import { passagesSince, takeBack } from "../src/past/model";

describe("the passages that changed since a version", () => {
  const then = "a\nb\nc\nd\ne\nf\ng", now = "a\nb\nx\nd\ne\nf\ng\nh";
  it("draws each with a line around it, and counts the rest", () => {
    const { passages, rest } = passagesSince(then, now);
    expect(passages.map((p) => [p.does, p.skipped, p.rows.map((r) => `${r.kind[0]}${r.text}`).join(" ")])).toEqual([["swap", 1, "sb rc ax sd"], ["out", 2, "sg ah"]]);
    expect(rest).toBe(0);
  });
  it("takes one back and leaves the others", () => {
    const [first, second] = passagesSince(then, now).passages;
    expect(first && takeBack(now, first.back)).toBe("a\nb\nc\nd\ne\nf\ng\nh");
    expect(second && takeBack(now, second.back)).toBe("a\nb\nx\nd\ne\nf\ng");
  });
  it("taking every passage back is the version", () => {
    let text = now;
    for (let p = passagesSince(then, text).passages[0]; p; p = passagesSince(then, text).passages[0]) text = takeBack(text, p.back);
    expect(text).toBe(then);
  });
  it("finds none in the same text", () => { expect(passagesSince(now, now)).toEqual({ passages: [], rest: 8 }); });
});
