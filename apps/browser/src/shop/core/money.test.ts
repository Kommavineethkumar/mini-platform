import { describe, expect, it } from "vitest";
import { amounts, labelOf, pricesIn } from "./money";

const IN = { lang: "en-IN", currency: "INR", site: "shop.example" }, DE = { lang: "de" }, EN = { lang: "en" };
const n = (line: string, page = {}) => amounts(line, page).map((m) => `${m.n} ${m.u}`);
const kinds = (line: string, page: object = IN, above = "") => pricesIn(line, page, above).map((m) => `${m.kind} ${m.n}${m.per ? `/${m.per}` : ""}`);

describe("rupees", () => {
  it.each([
    ["₹943", 943], ["₹1,299.00", 1299], ["₹ 1,29,999", 129999], ["Rs. 1,299", 1299], ["Rs 499/-", 499], ["Rs.499", 499], ["INR 12,49,000.50", 1249000.5], ["₹1.5 lakh", 150000], ["₹12.49 Lakh", 1249000], ["₹2 crore", 20000000], ["Rs. 3.2 Cr", 32000000],
    ["INR ₹2,499", 2499], ["1,299₹", 1299],
  ])("%s", (line, want) => expect(n(line, IN)).toEqual([`${want} INR`]));
  it.each([
    ["₹85 L", 8500000], ["₹85L", 8500000], ["₹85 L onwards", 8500000], ["₹10.5L/year", 1050000], ["₹90K", 90000], ["₹1.25Cr", 12500000],
    ["₹1 crore 20 lakh", 12000000], ["₹1 Cr 5 Lac", 10500000], ["₹1 करोड़ 20 लाख", 12000000], ["₹ 5.49 - 8.99 Lakh*", 549000], ["₹5.49 to 8.99 lakh", 549000], ["₹1.2 - 1.8 Cr", 12000000],
  ])("%s in short or in two parts", (line, want) => expect(n(line, IN)).toEqual([`${want} INR`]));
  it("reads both ends of a span whose word stands behind the second", () => expect(kinds("₹12.5 - ₹18 Lakh")).toEqual(["from 1250000", "from 1800000"]));
  it("does not take a size, litres or a count for lakhs", () => {
    for (const [l, want] of [["₹499 L", 499], ["₹1,299 L XL", 1299], ["₹60 L milk", 60], ["₹5 L cooker", 5], ["₹2,499 5 L cooker", 2499], ["₹999 4K TV", 999], ["₹45 - 2 lakh sold", 45], ["₹85,000 - 1.2 Lakh", 85000], ["₹5 Lakh 50 people", 500000]] as const) expect(n(l, IN), l).toEqual([`${want} INR`]);
    expect(n("$90K", { currency: "USD" })).toEqual(["90 USD"]);
  });
  it("gives no price where the page leaves out what the first number counts", () => expect(n("₹85 - 1.2 Cr", IN)).toEqual([]));
  it("is not a rupee of another country without a word of which", () => {
    expect(n("Rs. 4,500", { site: "shop.example" })).toEqual(["4500 rs shop.example"]);
    expect(n("Rs. 4,500", { currency: "PKR" })).toEqual(["4500 PKR"]);
  });
  it("leaves out what is no amount", () => { for (const l of ["Rs null", "₹", "Model RS 5000", "MRP 2,999", "SKU 12345", "4.5 | 17.7k reviews", "TOP 10 picks", "₹5 million raised"]) expect(n(l, IN)).toEqual([]); });
});

describe("other currencies and their marks", () => {
  it.each([
    ["1.049,00 €", DE, "1049 EUR"], ["€ 1.049,-", DE, "1049 EUR"], ["30,– €", DE, "30 EUR"], ["49.– CHF", DE, "49 CHF"], ["CHF 1'299.00", DE, "1299 CHF"], ["1 299,00 €", { lang: "fr" }, "1299 EUR"], ["12 990 kr", { lang: "sv", currency: "SEK" }, "12990 SEK"], ["2 499,00 zł", { lang: "pl" }, "2499 PLN"],
    ["£24.99", EN, "24.99 GBP"], ["US$130", EN, "130 USD"], ["A$69.99", EN, "69.99 AUD"], ["$69.99", { currency: "AUD" }, "69.99 AUD"], ["¥12,800", { currency: "JPY" }, "12800 JPY"], ["₩1,290,000", { lang: "ko" }, "1290000 KRW"], ["R$ 1.299,90", { lang: "pt-BR" }, "1299.9 BRL"], ["AED 1,199.00", EN, "1199 AED"], ["1.299 TL TRY 1.299", { currency: "TRY", lang: "tr" }, "1299 TRY"],
  ])("%s", (line, page, want) => expect(n(line, page)).toEqual([want]));
  it("reads two amounts run together", () => {
    expect(n("$69.99$69.99", { currency: "AUD" })).toEqual(["69.99 AUD", "69.99 AUD"]);
    expect(n("1.299,00 €1.599,00 €", DE)).toEqual(["1299 EUR", "1599 EUR"]);
    expect(n("€1.299,00€1.599,00", { lang: "nl" })).toEqual(["1299 EUR", "1599 EUR"]);
  });
  it("does not take the size for the price beside it", () => {
    expect(n("Size 42 ₹1,999", IN)).toEqual(["1999 INR"]);
    expect(n("Pack of 2 €19.99", EN)).toEqual(["19.99 EUR"]);
  });
});

describe("what an amount is", () => {
  it.each([
    ["₹1,599 MRP ₹2,999", ["plain 1599", "was 2999"]],
    ["M.R.P.: ₹1,999.00", ["was 1999"]],
    ["Buy at ₹895", ["coupon 895"]],
    ["Regular price ₹88 Sale price ₹35", ["was 88", "now 35"]],
    ["You save ₹700 (35%)", ["save 700"]],
    ["₹200 off with HDFC card", ["save 200"]],
    ["₹200 off ₹1,999", ["save 200", "plain 1999"]],
    ["₹895 with coupon", ["coupon 895"]],
    ["Member price ₹1,199", ["member 1199"]],
    ["₹1,199 for members", ["member 1199"]],
    ["No Cost EMI from ₹167/month", ["part 167/month"]],
    ["₹167 x 6 months", ["part 167"]],
    ["EMI starts at ₹97", ["part 97"]],
    ["Delivery ₹40", ["ship 40"]],
    ["Free delivery on orders over ₹499", ["ship 499"]],
    ["₹12.99 / 100 g", ["unit 12.99"]],
    ["(₹129 per kg)", ["unit 129"]],
    ["₹119/month", ["plain 119/month"]],
    ["₹0 for 1 month, then ₹119/month", ["intro 0", "now 119/month"]],
    ["Starting at ₹2,245", ["from 2245"]],
    ["₹4,999 – ₹7,999", ["from 4999", "from 7999"]],
    ["Used from ₹799", ["used 799"]],
    ["2 Year Protection Plan ₹499", ["extra 499"]],
    ["SUBTOTAL ₹0.00", ["total 0"]],
    ["Was ₹1,999 Now ₹1,299", ["was 1999", "now 1299"]],
  ])("%s", (line, want) => expect(kinds(line)).toEqual(want));
  it.each([
    ["statt 1.599,00 € jetzt nur 1.299,00 €", ["was 1599", "now 1299"]],
    ["UVP 1.599,00 €", ["was 1599"]],
    ["Kostenloser Versand ab 30,– €", ["ship 30"]],
    ["49,99 € mtl.", ["plain 49.99/month"]],
  ])("in German: %s", (line, want) => expect(kinds(line, DE)).toEqual(want));
  it.each([["Prix conseillé 89,90 €", "was 89.9"], ["à partir de 19,90 €", "from 19.9"], ["Livraison 4,90 €", "ship 4.9"]])("in French: %s", (line, want) => expect(kinds(line, { lang: "fr" })).toEqual([want]));
  it("takes a name on the line above, only when it is a name and nothing else", () => {
    expect(kinds("₹2,999", IN, "MRP")).toEqual(["was 2999"]);
    expect(kinds("₹1,299", IN, "Deal price:")).toEqual(["now 1299"]);
    expect(kinds("₹943", IN, "Free delivery by Monday")).toEqual(["plain 943"]);
    expect(labelOf("Members save more every day")).toBeNull();
  });
});
