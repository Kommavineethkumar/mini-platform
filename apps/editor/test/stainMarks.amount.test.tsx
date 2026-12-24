// @vitest-environment happy-dom
// Stain, round eighty-five: a mark is found for an amount the Agent kept from a page however the file writes it ("22 €"
// for the Agent's "€22"), and never for another amount or currency. The text is never changed.
import { afterEach, describe, expect, it } from "vitest";
import { render } from "preact";
import { renderMarkdown } from "../src/markdown";
import { amountOf, amountSpans, amountsIn, canonNumber, sameAmount } from "../src/stainAmount";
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

  it("reads a lower-case code or a currency word right after a number (round eighty-nine)", () => {
    for (const v of ["22 eur", "22eur", "22.00 eur", "22 euros", "22 euro", "22 Euros"]) expect(amountOf(v), v).toMatchObject({ num: "22", cur: "EUR" });
    expect(amountOf("1200 usd")).toMatchObject({ num: "1200", cur: "USD" });
    expect(amountOf("10 dollars")).toMatchObject({ num: "10", cur: "$" });
    expect(amountOf("5 pounds")).toMatchObject({ num: "5", cur: "GBP" });
    // Not a date, a version, a time or a phone number; not a word with no number beside it; not a lower-case code before one.
    for (const t of ["on 2026-12-09 eur", "v1.2.3 usd", "1.2.3 usd", "at 10:30 euros", "call 555 123 4567 dollars", "call 555-1234 dollars", "+44 20 7946 0958 pounds", "euros and 22 people", "eur 22", "22 try", "abc22eur", "22EURO"]) {
      expect(amountsIn(t), t).toEqual([]);
    }
    const text = "Refund 22 euros or 22 eur; not 22 gbp, 23 euros or 22 people.";
    const parts = stainParts(text, [AMOUNT]);
    expect(join(parts)).toBe(text);
    expect(marked(parts)).toEqual([
      { text: "22 euros", value: "€22", origin: "fares.example" },
      { text: "22 eur", value: "€22", origin: "fares.example" },
    ]);
    // A dollar word is any dollar, as a bare "$" is; the mark's own value may be written in words too.
    expect(amountSpans("Pay 1,200 dollars or 1200 cad", GROUP.value)).toEqual([[4, 17]]);
    expect(amountSpans("Pay US$5 or €5", "5 dollars")).toEqual([[4, 8]]);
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
    expect(marks[0]?.getAttribute("title")).toBe("From fares.example: the Agent wrote this here from a web page. Press to see what Mini kept from web pages.");
  });
});
