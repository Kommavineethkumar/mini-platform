import { describe, expect, it } from "vitest";
import { foundIn } from "../src/find/found";

const at = (text: string, query: string) => { const f = foundIn(text, query), m = f.matches[f.at]; return m ? text.slice(m.from).split("\n")[0] : null; };

describe("where a note opened from a search opens", () => {
  it("marks every place a word stands, whatever its case, once", () => {
    const text = "Notes on tea\nTEA and notebooks";
    expect(foundIn(text, "tea").matches.map((m) => text.slice(m.from, m.to))).toEqual(["tea", "TEA"]);
    expect(foundIn(text, "note notes note").matches.map((m) => text.slice(m.from, m.to))).toEqual(["Notes", "note"]);
  });

  it("opens at the words as they were typed when they stand together", () => {
    expect(at("The plan\nboat and hire\nask for boat hire in May\nboat hire", "boat hire")).toBe("boat hire in May");
  });

  it("else where they stand closest to each other, however the lines break", () => {
    expect(at("The price\nis fine and so was the crew\nask for the price of the boat", "the boat price")).toBe("price of the boat");
    expect(at("The boiler hums and hums and hums. Call Piet about the boiler", "piet boiler")).toBe("Piet about the boiler");
    expect(at("a tea\nb\nanother tea", "tea")).toBe("tea");
  });

  it("has nowhere to open when nothing is found, and takes signs as they are", () => {
    expect(foundIn("tea", "coffee")).toEqual({ matches: [], at: -1 });
    expect(foundIn("tea", "  ")).toEqual({ matches: [], at: -1 });
    expect(at("costs (about) 5", "(about)")).toBe("(about) 5");
  });
});
