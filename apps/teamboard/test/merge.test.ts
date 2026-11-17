import { expect, it } from "vitest";
import { mergeFields, mergeText } from "../../../sdk/js/src/collab";
it("merges independent field changes and disjoint line edits", () => {
  expect(
    mergeFields(
      { title: "old", notes: "one\ntwo\nthree" },
      { title: "new", notes: "one\ntwo\nthree" },
      { title: "old", notes: "ONE\ntwo\nthree" },
    ),
  ).toEqual({ ok: true, value: { title: "new", notes: "ONE\ntwo\nthree" } });
  expect(
    mergeText("one\ntwo\nthree", "ONE\ntwo\nthree", "one\ntwo\nTHREE"),
  ).toBe("ONE\ntwo\nTHREE");
  expect(mergeText("one\ntwo", "new\none\ntwo", "one\nTWO")).toBe(
    "new\none\nTWO",
  );
});
it("never overwrites overlapping changes silently", () => {
  expect(mergeText("one", "mine", "theirs")).toBeNull();
  expect(
    mergeFields({ title: "old" }, { title: "mine" }, { title: "theirs" }),
  ).toEqual({ ok: false, fields: ["title"] });
});
