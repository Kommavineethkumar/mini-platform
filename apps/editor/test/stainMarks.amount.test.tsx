// @vitest-environment happy-dom
// Stain, round eighty-five: a mark is found for an amount the Agent kept from a page however the file writes it ("22 €"
// for the Agent's "€22"), and never for another amount or currency. The text is never changed.
import { afterEach, describe, expect, it } from "vitest";
import { render } from "preact";
import { renderMarkdown } from "../src/markdown";
import { amountOf, amountSpans, canonNumber, sameAmount } from "../src/stainAmount";
import { stainParts, stainsIn, type StainMark } from "../src/stainMarks";

const AMOUNT: StainMark = { value: "€22", origin: "fares.example" };
const GROUP: StainMark = { value: "US$1,200.00", origin: "fares.example" };
const ADDR: StainMark = { value: "pay@harbourferries.example", origin: "harbourferries.example" };
const join = (parts: ReturnType<typeof stainParts>) => parts.map((p) => (typeof p === "string" ? p : p.text)).join("");
const marked = (parts: ReturnType<typeof stainParts>) => parts.filter((p) => typeof p !== "string");

describe("an amount written another way in a file", () => {
  it("reads the Agent's canonical form", () => {
    for (const v of ["€22", "€22.00", "EUR 22", "22 €", "22,00 €", "22 €"]) expect(amountOf(v), v).toMatchObject({ num: "22", cur: "EUR" });
    expect(amountOf("US$1,200.00")).toMatchObject({ num: "1200", cur: "USD" });
    expect(amountOf("1 200,00 €")).toMatchObject({ num: "1200", cur: "EUR" });
    expect(amountOf("22")).toBeUndefined();
    expect(canonNumber("1.200")).toBe("1200");
    expect(canonNumber("1,20")).toBe("1.2");
    expect(sameAmount({ num: "22", cur: "$" }, { num: "22", cur: "CAD" })).toBe(true);
    expect(sameAmount({ num: "22", cur: "USD" }, { num: "22", cur: "CAD" })).toBe(false);
  });

  it("marks each copy of the amount however it is written, and only those", () => {
    const text = "Refund 22 € or EUR 22.00 or 22,00 € (was €22); not €23, £22, €220, 22 or €22.50. Group 1 200 USD, not 1200 CAD.";
    const parts = stainParts(text, [AMOUNT, GROUP]);
    expect(join(parts)).toBe(text);
    expect(marked(parts)).toEqual([
      { text: "22 €", value: "€22", origin: "fares.example" },
      { text: "EUR 22.00", value: "€22", origin: "fares.example" },
      { text: "22,00 €", value: "€22", origin: "fares.example" },
      { text: "€22", value: "€22", origin: "fares.example" },
      // As before, an exact copy is still marked where the text runs on with a dot ("€22.50" holds "€22").
      { text: "€22", value: "€22", origin: "fares.example" },
      { text: "1 200 USD", value: "US$1,200.00", origin: "fares.example" },
    ]);
    expect(stainsIn("Fare: EUR 22", [ADDR, AMOUNT, GROUP])).toEqual([AMOUNT]);
    expect(stainsIn("Fare: EUR 23 and £22", [AMOUNT])).toEqual([]);
  });

  it("a bare $ is any dollar; an address and other values match as written, as before", () => {
    expect(amountSpans("Pay CA$5 or $5 or 5 USD or €5", "$5")).toEqual([[4, 8], [12, 14], [18, 23]]);
    expect(amountSpans("pay@harbourferries.example", ADDR.value)).toEqual([]);
    expect(marked(stainParts("Mail PAY@harbourferries.example", [ADDR]))).toEqual([{ text: "PAY@harbourferries.example", value: ADDR.value, origin: ADDR.origin }]);
  });
});

describe("the Markdown Preview marks a reformatted amount", () => {
  const host = document.createElement("div");
  afterEach(() => { render(null, host); });

  it("in text and in code, with where it came from, the text reading as before", () => {
    const src = "Refund **22,00 €** by Friday.\n\n```\nFARE=EUR 22\n```\n\nNot 23 €.";
    render(<div class="md">{renderMarkdown(src, {})}</div>, host);
    const plain = host.textContent;
    render(<div class="md">{renderMarkdown(src, { stain: [AMOUNT] })}</div>, host);
    expect(host.textContent).toBe(plain);
    const marks = [...host.querySelectorAll(".md-stain")] as HTMLElement[];
    expect(marks.map((m) => m.textContent)).toEqual(["22,00 €", "EUR 22"]);
    expect(marks[0]?.getAttribute("title")).toBe("From fares.example: the Agent wrote this here from a web page. Press to see what Stain kept.");
  });
});
