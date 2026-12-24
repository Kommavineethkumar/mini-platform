import { describe, expect, it } from "vitest";
import type { Field } from "../../state/schema";
import { foldFields } from "./MoreFields";

const f = (key: string, required = false): Field => ({ key, label: key, type: "string", required });
const keys = (xs: Field[]) => xs.map((x) => x.key);

describe("foldFields", () => {
  it("shows what is required and folds the rest", () => {
    const r = foldFields([f("text", true), f("app"), f("expectedWorkspace")]);
    expect(keys(r.shown)).toEqual(["text"]);
    expect(keys(r.more)).toEqual(["app", "expectedWorkspace"]);
  });
  it("never folds a lone optional field, and shows the first two when nothing is required", () => {
    expect(foldFields([f("text", true), f("app")]).more).toEqual([]);
    const r = foldFields([f("a"), f("b"), f("c"), f("d")]);
    expect(keys(r.shown)).toEqual(["a", "b"]);
    expect(keys(r.more)).toEqual(["c", "d"]);
  });
});
