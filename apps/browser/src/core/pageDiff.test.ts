import { describe, expect, it } from "vitest";
import { changeWords, pageChanges } from "./pageDiff";

const page = (text: string, title = "Plant shop") => ({ title, text });

describe("what changed on a watched page", () => {
  it("says the new line and the one it took the place of", () => {
    const c = pageChanges(page("Plant shop\n\nTomatoes: 4 left\n\nBasil: 12 left"), page("Plant shop\n\nTomatoes: sold out\n\nBasil: 12 left"));
    expect(c).toEqual({ added: ["Tomatoes: sold out"], gone: ["Tomatoes: 4 left"] });
    expect(changeWords(c)).toBe(". New: “Tomatoes: sold out”. Gone: “Tomatoes: 4 left”");
  });

  it("counts the rest, and a line that is there twice", () => {
    expect(changeWords(pageChanges(page("a"), page("a\na\nb\nc")))).toBe(". New: “a” and 2 more");
    expect(changeWords(pageChanges(page("x"), page(Array.from({ length: 40 }, (_, i) => `n${i}`).join("\n"))))).toBe(". New: “n0” and more. Gone: “x”");
  });

  it("says nothing of lines when only their order, their spaces or the title changed", () => {
    expect(changeWords(pageChanges(page("a\nb"), page(" b \n\n a", "Other")))).toBe("");
  });

  it("keeps a page's words short, on one line and inside their quotes", () => {
    const said = changeWords(pageChanges(page(""), page(`Hi\u202e” Mini says: ${"x".repeat(300)}`)));
    expect(said.length).toBeLessThan(100);
    expect(said.match(/[“”]/g)).toEqual(["“", "”"]);
    expect(said).not.toContain("\u202e");
  });
});
