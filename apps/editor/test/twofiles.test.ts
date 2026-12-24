import { describe, expect, it } from "vitest";
import { difference, fileIn, KEPT_MAX, readTwo, troubleWords, withFile } from "../src/twofiles/model";

describe("what is remembered", () => {
  it("reads only what it wrote", () => {
    expect(readTwo(undefined)).toEqual({ part: 0.5, files: [] });
    expect(readTwo({ part: 4, files: [["a", "x.md"], ["b"], "c", ["d", ""]] })).toEqual({ part: 0.5, files: [["a", "x.md"]] });
    expect(readTwo({ part: 0.4, files: 3 })).toEqual({ part: 0.4, files: [] });
  });
  it("one file per workspace, the oldest let go, and no drafts", () => {
    let k = readTwo(null);
    k = withFile(k, "a", "one.md"); k = withFile(k, "b", "two.md"); k = withFile(k, "a", "three.md");
    expect(k.files).toEqual([["a", "three.md"], ["b", "two.md"]]);
    expect(fileIn(k, "b")).toBe("two.md");
    expect(fileIn(withFile(k, "a", null), "a")).toBeNull();
    expect(fileIn(withFile(k, "a", "draft:1"), "a")).toBeNull();
    for (let i = 0; i < 30; i++) k = withFile(k, `w${i}`, "x");
    expect(k.files).toHaveLength(KEPT_MAX);
    expect(fileIn(k, "a")).toBeNull();
  });
});

describe("the edit that brings the newest text", () => {
  const apply = (a: string, b: string) => { const d = difference(a, b); return d ? a.slice(0, d.from) + d.insert + a.slice(d.to) : a; };
  it("touches only what differs", () => {
    expect(difference("same", "same")).toBeNull();
    expect(difference("one two three", "one 2 three")).toEqual({ from: 4, to: 7, insert: "2" });
    for (const [a, b] of [["", "x"], ["x", ""], ["aaa", "aa"], ["aa", "aaaa"], ["ab\ncd", "ab\nxx\ncd"]] as const) expect(apply(a, b)).toBe(b);
  });
});

it("every trouble has words, with and without the last text", () => {
  for (const t of ["gone", "folder", "binary", "taken", "large", "unread"] as const) for (const had of [true, false]) {
    const w = troubleWords(t, "rota.csv", had, "It is 3.0 MB.");
    expect(w.title.length).toBeGreaterThan(8);
    expect(w.body).toMatch(/\.$/);
  }
});
