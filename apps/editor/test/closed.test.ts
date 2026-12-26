import { describe, expect, it } from "vitest";
import { ClosedFiles, MAX_CLOSED, putAt } from "../src/closed";

const file = (path: string, edits?: { text: string; base?: string }) => ({ path, name: path, lang: null, index: 0, ...(edits ? { edits } : {}) });

describe("closed files", () => {
  it("gives back the newest that is not open again, and one that is open only when it had edits", () => {
    const c = new ClosedFiles();
    c.add(file("a.txt")); c.add(file("b.txt", { text: "mine", base: "b" })); c.add(file("c.txt"));
    expect(c.last([])?.path).toBe("c.txt");
    expect(c.last(["c.txt"])?.path).toBe("b.txt");
    expect(c.last(["c.txt", "b.txt"])?.path).toBe("b.txt");
    const b = c.last(["c.txt"]);
    expect(c.take(b?.id ?? 0)).toBe(b);
    expect(c.take(b?.id ?? 0)).toBeUndefined();
    expect(c.last(["c.txt"])?.path).toBe("a.txt");
    c.clear();
    expect(c.last([])).toBeUndefined();
  });
  it("lists a file closed twice once, but keeps the edits given up the first time", () => {
    const c = new ClosedFiles();
    c.add(file("a.txt")); c.add(file("b.txt")); c.add(file("a.txt"));
    expect([c.last([])?.path, c.last(["a.txt"])?.path, c.last(["a.txt", "b.txt"])?.path]).toEqual(["a.txt", "b.txt", undefined]);
    const kept = c.add(file("a.txt", { text: "mine" }));
    c.add(file("a.txt"));
    expect(c.get(kept.id)?.edits?.text).toBe("mine");
  });
  it("remembers the last ten", () => {
    const c = new ClosedFiles();
    const first = c.add(file("0.txt"));
    for (let i = 1; i <= MAX_CLOSED; i++) c.add(file(`${i}.txt`));
    expect(c.get(first.id)).toBeUndefined();
    expect(c.get(first.id + 1)?.path).toBe("1.txt");
  });
  it("puts a tab back where it was, or at the end of a shorter row", () => {
    expect(putAt(["b", "c", "a"], 2, 0)).toEqual(["a", "b", "c"]);
    expect(putAt(["b", "a"], 1, 5)).toEqual(["b", "a"]);
  });
});
