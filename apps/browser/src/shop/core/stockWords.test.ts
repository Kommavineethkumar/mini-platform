import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { STOCK_LINES } from "../../test-support/stockLines";
import { pricesIn } from "./money";
import { aboutStock, seenStock } from "./stock";

const said = (line: string): string => {
  const s = seenStock([line]);
  if (s.buy) return "buy";
  if (!s.said) return "none";
  return s.said.state === "out" && !s.said.quote ? "ask" : `${s.said.state}${s.said.left ? ` ${s.said.left}` : ""}`;
};

describe("what a line says of the stock", () => {
  it.each(Object.entries(STOCK_LINES))("%s", (_, samples) => {
    for (const s of samples) { const [want = "", line = ""] = s.split(" | "); expect(said(line), line).toBe(want); }
  });
  it("keeps the page's own line as the quote, digits and all", () => { expect(seenStock(["केवल ३ पीस बचे हैं"]).said).toEqual({ state: "low", left: 3, quote: "केवल ३ पीस बचे हैं" }); });
  it("is not taken in by days, hours or another shop", () => {
    for (const line of ["केवल 2 दिन बाकी", "ऑफर 3 घंटे बाकी", "মাত্র ২ দিন বাকি", "இன்னும் 2 நாட்கள் மட்டுமே", "दिल्ली स्टोर में उपलब्ध नहीं", "Nur noch 3 Tage", "Restam apenas 2 dias"]) expect(said(line), line).toBe("none");
  });
  it("leaves a page alone that has words in both ways", () => { expect(seenStock(["स्टॉक में है", "स्टॉक में नहीं है"]).said?.state).toBe("unknown"); });
  it("knows which lines are about stock", () => { expect([aboutStock("கார்ட்டில் சேர்க்கவும்"), aboutStock("உங்கள் கணக்கு")]).toEqual([true, false]); });
});

describe("amounts in shops of India and its neighbours", () => {
  const IN = { lang: "hi", currency: "INR" }, kinds = (line: string, page: object = IN) => pricesIn(line, page).map((m) => `${m.kind} ${m.n} ${m.u}${m.per ? `/${m.per}` : ""}`);
  it.each([
    ["कीमत: ₹1,299", ["now 1299 INR"]], ["₹१,२९९", ["plain 1299 INR"]], ["1,299 रुपये", ["plain 1299 INR"]], ["रु. 1,299", ["plain 1299 INR"]], ["2.5 लाख रुपये", ["plain 250000 INR"]], ["₹2.5 लाख", ["plain 250000 INR"]],
    ["एमआरपी ₹2,999 ₹1,599", ["was 2999 INR", "plain 1599 INR"]], ["पुरानी कीमत ₹2,999 अब ₹1,599", ["was 2999 INR", "now 1599 INR"]], ["आप बचाएंगे ₹700 (35%)", ["save 700 INR"]], ["₹200 की छूट", ["save 200 INR"]],
    ["₹499 प्रति माह", ["plain 499 INR/month"]], ["₹40 प्रति किलो", ["unit 40 INR"]], ["₹499 से शुरू", ["from 499 INR"]], ["डिलीवरी ₹40", ["ship 40 INR"]], ["ईएमआई ₹97 से शुरू", ["part 97 INR"]],
    ["1,299 रुपये 2 साल की वारंटी", ["plain 1299 INR"]], ["எம்.ஆர்.பி. ₹2,999", ["was 2999 INR"]], ["₹499 முதல்", ["from 499 INR"]], ["மாதத்திற்கு ₹299", ["plain 299 INR/month"]], ["ధర రూ. 1,299", ["now 1299 INR"]],
    ["કિંમત રૂ. 1,299", ["now 1299 INR"]], ["ಬೆಲೆ ₹1,299", ["now 1299 INR"]], ["വില ₹1,299", ["now 1299 INR"]], ["ਕੀਮਤ ₹1,299", ["now 1299 INR"]],
  ])("%s", (line, want) => expect(kinds(line)).toEqual(want));
  it("takes taka and rupees for the page's own country's", () => {
    expect(kinds("দাম ১,২৯৯ টাকা", { currency: "BDT" })).toEqual(["now 1299 BDT"]);
    expect(kinds("দাম ১,২৯৯ টাকা", { currency: "INR" })).toEqual(["now 1299 INR"]);
    expect(kinds("قیمت ۲٬۴۵۰ روپے", { currency: "PKR" })).toEqual(["now 2450 PKR"]);
    expect(kinds("১,২৯৯ টাকা", { site: "x.example" })).toEqual(["plain 1299 taka x.example"]);
  });
});

it("has no word that mixes two scripts", () => {
  const block = (c: string): number => Math.floor(((c.codePointAt(0) ?? 0) - 0x900) / 0x80), odd: string[] = [];
  for (const file of ["shop/core/stockWords.ts", "shop/core/moneyWords.ts", "watch/core/askLanguages.ts", "watch/core/ask.ts", "watch/core/health.ts", "core/timeWords.ts", "core/watchOfferPage.ts"]) for (const [w] of readFileSync(join(__dirname, "../..", file), "utf8").matchAll(/[\u0900-\u0963\u0966-\u0d7f]+/g)) if (new Set([...w].map(block)).size > 1) odd.push(`${file}: ${w}`);
  expect(odd).toEqual([]);
});
