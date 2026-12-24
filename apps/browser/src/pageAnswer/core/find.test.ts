import { describe, expect, it } from "vitest";
import { readHtml } from "../../watch/core/page";
import type { Reading } from "../../watch/core/types";
import { findPlain, valueKey, valuesOn } from "./find";
import { wantOf } from "./want";

const page = (lines: string[], over: Partial<Reading> = {}): Reading => ({ url: "https://shop.example/a", title: "A", lines, extra: [], data: [], password: false, via: "fetch", ...over });
const got = (ask: string, lines: string[], over?: Partial<Reading>) => { const a = findPlain(ask, page(lines, over)); return a && (a.says === "found" ? a.parts.map((p) => p.text).join(" | ") : a.says); };

describe("what is asked for", () => {
  it.each([
    ["the price", { shape: "money", words: [] }],
    ["What's the price of the family ticket?", { shape: "money", words: ["family", "ticket"] }],
    ["How much is a day pass?", { shape: "money", words: ["day", "pass"] }],
    ["opening hours on Saturday", { shape: "when", words: ["saturday"] }],
    ["phone number", { shape: "phone", words: [] }],
    ["how many seats are left", { shape: "count", words: ["seats", "left"] }],
    ["when is the submission deadline?", { shape: "when", words: ["submission", "deadline"] }],
    ["delivery status", { shape: "words", words: ["delivery", "status"] }],
    ["the line with “Total”", { shape: "words", words: [], quoted: "Total" }],
    ["the price next to “Adult”", { shape: "money", words: [], quoted: "Adult" }],
    ["Preis", { shape: "money", words: [] }],
  ])("%s", (ask, want) => { expect(wantOf(ask)).toEqual(want); });

  it.each(["the cheapest ticket", "latest version", "the first three headlines", "why is it closed", "is the pool open on Sunday", "which train is faster", "all prices", "price without tax", "the average price", "a short summary", "", "how do I return it"])("leaves to a reader: %s", (ask) => { expect(wantOf(ask)).toBeNull(); });
});

describe("values as pages write them", () => {
  it.each([
    ["money", "Now only $1,299.00 today", ["$1,299.00"]], ["money", "129,90 € inkl. MwSt.", ["129,90 €"]], ["money", "was £40 now £25", ["£40", "£25"]], ["money", "1 299 kr", ["1 299 kr"]], ["money", "Rs. 1,29,999", ["Rs. 1,29,999"]], ["money", "Room 12, floor 3", []],
    ["when", "Saturday 10:00 – 16:00", ["10:00 – 16:00"]], ["when", "Mon to Fri 9am to 5.30pm", ["9am to 5.30pm"]], ["when", "Sunday: closed", ["closed"]], ["when", "Friday 3 March 2027, 19:30", ["3 March 2027, 19:30"]],
    ["phone", "Call 020 7946 0999", ["020 7946 0999"]], ["phone", "Season 2026 – 2027", []], ["phone", "Date 2026-12-24", []],
    ["email", "Write to desk@hall.example.", ["desk@hall.example"]], ["percent", "3.75% APR", ["3.75%"]], ["count", "42 seats left", ["42"]], ["count", "4K screen, 50%", []],
  ] as const)("%s in %s", (shape, line, want) => { expect(valuesOn(line, shape).map((v) => v.text)).toEqual(want); });
  it("one value written two ways is one value", () => {
    for (const [a, b] of [["$129", "$129.00"], ["10:00-16:00", "10:00 – 16:00"], ["129 €", "129€"], ["Closed.", "closed"]] as const) expect(valueKey(a)).toBe(valueKey(b));
    expect(valueKey("$129")).not.toBe(valueKey("$1290"));
  });
});

describe("read off the page", () => {
  it("takes the one value beside the words asked for", () => {
    expect(got("the price", ["Kettle", "$39.90", "Free delivery over $50"])).toBe(null); // two sums: which one is not said
    expect(got("the price", ["Kettle", "$39.90", "In stock"])).toBe("$39.90");
    expect(got("the price", ["Kettle", "Price: $39.90", "Price: $39.90 incl. tax"])).toBe("$39.90");
    expect(got("price of the family ticket", ["Adult $12", "Family ticket $30", "Child $6"])).toBe("$30");
    expect(got("opening hours on Saturday", ["Monday 9:00 – 17:00", "Saturday 10:00 – 16:00", "Sunday closed"])).toBe("10:00 – 16:00");
    expect(got("opening hours on Sunday", ["Saturday 10:00 – 16:00", "Sunday", "closed"])).toBe("closed");
    expect(got("how many seats are left", ["Row 4", "Only 42 seats left"])).toBe("42");
    expect(got("delivery status", ["Delivery status: On its way", "Order: 12"])).toBe("On its way");
  });
  it("says what stands over the value, and which line it is on", () => {
    expect(findPlain("the price", page(["Kettle", "Price", "$39.90"]))).toEqual({ says: "found", by: "mini", parts: [{ text: "$39.90", line: "$39.90", label: "Price" }] });
    expect(findPlain("phone number", page(["Hall"], { extra: ["Phone: +44 20 7946 0999"] }))).toMatchObject({ parts: [{ text: "+44 20 7946 0999", line: "Phone: +44 20 7946 0999" }] });
  });
  it("leaves it when the page is not plain about it", () => {
    expect(got("the price", ["Kettle", "Free delivery over $50"])).toBeNull();
    expect(got("price", ["was £40 now £25"])).toBeNull();
    expect(got("opening hours on Saturday", ["Saturday 10:00 – 16:00", "Pool", "Saturday 8:00 – 20:00"])).toBeNull();
    expect(got("opening hours on Saturday", ["Every Saturday in March a guide walks with you through the old town at 10:00"])).toBeNull();
    expect(got("phone number", ["Kettle"])).toBeNull();
    expect(got("the author", ["Author: A", "Author: B"])).toBeNull();
  });
  it("goes by what the page says about itself when several sums stand on it", () => {
    const data = [JSON.stringify({ "@type": "Product", name: "Kettle", offers: { "@type": "Offer", price: "39.90", priceCurrency: "USD" } })];
    const lines = ["Kettle", "$39.90", "You may also like", "Toaster $25.00"];
    expect(got("the price", lines)).toBeNull();
    expect(got("the price", lines, { data })).toBe("$39.90");
    expect(got("the price", lines, { data: [JSON.stringify([{ "@type": "Product", offers: { "@type": "Offer", price: 39.9 } }, { "@type": "Product", offers: { "@type": "Offer", price: 25 } }])] })).toBeNull();
    expect(got("the price", lines, { data: ["{ not json"] })).toBeNull();
    // What it says about itself but does not show is no answer.
    expect(got("the price", ["Kettle", "$45", "Toaster $25"], { data })).toBeNull();
  });
  it("words in quotes are looked for as they stand; when they are not there, the page does not say", () => {
    expect(got("the line with “Total”", ["Subtotal $10", "Total $12"])).toBe("Total $12");
    expect(got("price next to “Adult”", ["Adult $12", "Child $6"])).toBe("$12");
    expect(got("the line with “Total”", ["Subtotal $10"])).toBe("none");
  });
  it("reads a page of HTML: hidden words and scripts are not on it, table cells stay together", () => {
    const r = readHtml(`<title>Baths</title><main><table><tr><th>Day pass</th><td>£8.50</td></tr><tr><th>Month</th><td>£35</td></tr></table><p hidden>Day pass £1</p><script>"Day pass £2"</script></main><footer><p>Saturday</p><p>8am to 6pm</p></footer>`, "https://baths.example/");
    expect(findPlain("How much is a day pass?", r)).toMatchObject({ parts: [{ text: "£8.50", line: "Day pass £8.50" }] });
    expect(findPlain("opening hours on saturday", r)).toMatchObject({ parts: [{ text: "8am to 6pm", label: "Saturday" }] });
  });
});
