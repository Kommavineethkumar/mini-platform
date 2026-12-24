import { describe, expect, it } from "vitest";
import { BUILT_IN } from "../src/book";
import { askedCategories, readSoFar } from "../src/soFar";

const INR = { code: "INR", scale: 2 };
describe("the month so far", () => {
  it("asks about the usual categories that are in use", () => {
    expect(askedCategories(BUILT_IN).map((c) => c.name)).toEqual(["Food", "Transport", "Home", "Bills", "Health", "Fun", "Shopping", "Other"]);
    expect(askedCategories(BUILT_IN.map((c) => (c.id === "fun" ? { ...c, hidden: true } : c))).map((c) => c.id)).not.toContain("fun");
    expect(askedCategories([{ id: "x1", name: "Dogs" }])).toHaveLength(1);
  });
  it("adds up what was typed and leaves out the empty ones", () => {
    expect(readSoFar({ Food: "₹4,200.50", Home: " ", Fun: "0" }, ["Food", "Home", "Fun"], INR)).toEqual({ entries: [{ category: "Food", amount: 4200.5 }], minor: 420050 });
  });
  it("names the category whose amount is not one", () => {
    expect(readSoFar({ Food: "10", Fun: "lots" }, ["Food", "Fun"], INR)).toMatchObject({ category: "Fun" });
  });
});
