// Two windows' changes to one saved list, laid together (state/twoWindows.ts).
import { describe, expect, it } from "vitest";
import { mergeList, mergeParts } from "./twoWindows";

interface Row { id: string; name: string; at?: number }
const row = (id: string, name = id, at?: number): Row => ({ id, name, ...(at === undefined ? {} : { at }) });
const merge = (was: Row[], mine: Row[], theirs: Row[]) => mergeList(was, mine, theirs, (r) => r.id);

describe("one list, two windows", () => {
  const was = [row("a"), row("b"), row("c")];
  it("keeps what each of them added, changed and took out", () => {
    expect(merge(was, [row("new here"), row("a", "A"), row("c")], [row("a"), row("b"), row("c", "C"), row("new there")]))
      .toEqual([row("new here"), row("a", "A"), row("c", "C"), row("new there")]);
  });
  it("is the other window's list when nothing changed here, and this one's when nothing changed there", () => {
    expect(merge(was, was, [row("c"), row("a")])).toEqual([row("c"), row("a")]);
    expect(merge(was, [row("b", "B"), row("d")], was)).toEqual([row("b", "B"), row("d")]);
  });
  it("lays two changes of one thing together part by part; the same part is this window's", () => {
    expect(mergeParts(row("a", "a", 1), row("a", "here", 1), row("a", "a", 2))).toEqual(row("a", "here", 2));
    expect(mergeParts(row("a", "a", 1), row("a", "here", 1), row("a", "there", 2))).toEqual(row("a", "here", 2));
    expect(mergeParts(row("a", "a", 1), row("a", "a"), row("a", "there", 1))).toEqual(row("a", "there")); // `at` was taken off here
  });
});
