import { describe, expect, it } from "vitest";
import { checkPassage, directionOf, keptWords, languageOf, languageRows, numbersKept, ownName, personLanguages, plainDigits, sameLanguage } from "./translate";

describe("languages", () => {
  it("reads the tags pages and devices use", () => {
    expect(["fr-CA", "zh-TW", "zh", "zh_CN", "pt-br", "pt-PT", "no", "iw", " EN-us "].map(languageOf)).toEqual(["fr", "zh-Hant", "zh-Hans", "zh-Hans", "pt-BR", "pt", "nb", "he", "en"]);
    for (const bad of ["", "x", "klingon", "tlh", "<b>", 4, null]) expect(languageOf(bad)).toBeNull();
  });
  it("puts the person's own languages first, then recent ones, then all, and finds one by either name", () => {
    expect(personLanguages(["en-GB", "en", "ta-IN", "xx"])).toEqual(["en", "ta"]);
    const m = languageRows(["en"], ["fr", "en"]);
    expect(m.first.map((r) => r.code)).toEqual(["en", "fr"]);
    expect(m.rest.some((r) => r.code === "en" || r.code === "fr")).toBe(false);
    expect(languageRows([], [], "francais").first.map((r) => r.code)).toEqual(["fr"]);
    expect(languageRows([], [], "Span").first[0]?.name).toBe("Spanish");
    expect(ownName("en")).toBe("");
    expect(directionOf("ar")).toBe("rtl");
    expect(sameLanguage("pt", "pt-BR") && !sameLanguage("zh-Hans", "zh-Hant")).toBe(true);
  });
});

describe("numbers", () => {
  const ok = (a: string, b: string, from: Parameters<typeof numbersKept>[2] = "en", to: Parameters<typeof numbersKept>[3] = "fr") => numbersKept(a, b, from, to);
  it("allows other separators, order and digits", () => {
    expect(ok("It cost $1,234.50 in 2020.", "En 2020, cela a coûté 1 234,50 $.")).toBe(true);
    expect(ok("1,234 people", "1\u202f234 personnes")).toBe(true);
    expect(ok("Population: 12,34,567", "Population : 1 234 567")).toBe(true);
    expect(ok("in 2020 300 people came", "300 personnes sont venues en 2020")).toBe(true);
    expect(ok("Room 12 300 people", "300 personnes, salle 12")).toBe(true);
    expect(ok("50% of 2,000", "٥٠٪ من ٢٬٠٠٠", "en", "ar")).toBe(true);
    expect(ok("٣٫٥ كيلو", "3.5 kilos", "ar", "en")).toBe(true);
    expect(ok("24.12.2026", "24/12/2026")).toBe(true);
    expect(ok("at 09:00", "à 9:00")).toBe(true);
    expect(plainDigits("१२३ ４５")).toBe("123 45");
  });
  it("catches a number that changed, went missing or came from nowhere", () => {
    expect(ok("It costs 1.5 million", "Cela coûte 15 millions")).toBe(false);
    expect(ok("0.5 mg", "5 mg")).toBe(false);
    expect(ok("1.05 m", "1.5 m")).toBe(false);
    expect(ok("Call 112", "Appelez le 122")).toBe(false);
    expect(ok("Take 2 of 3", "Prenez-en 2")).toBe(false);
    expect(ok("3 and 3", "3")).toBe(false);
    expect(ok("Many people", "300 personnes")).toBe(false);
    expect(ok("3 million", "300万", "en", "ja")).toBe(false);
  });
  it("knows a month by name, a century in Roman numerals and a small count in words", () => {
    expect(ok("December 24, 2026", "2026年12月24日", "en", "ja")).toBe(true);
    expect(ok("2026年12月24日", "24 December 2026", "ja", "en")).toBe(true);
    expect(ok("2026年11月24日", "24 December 2026", "ja", "en")).toBe(false);
    expect(ok("the 21st century", "le XXIe siècle")).toBe(true);
    expect(ok("the 21st century", "le XXe siècle")).toBe(false);
    expect(ok("two people", "2人", "en", "ja")).toBe(true);
  });
  it("does not count the page's own markers", () => {
    expect(ok("⟦1⟧Read⟦/1⟧ 4 more ⟦2/⟧", "⟦2/⟧ ⟦1⟧Lire⟦/1⟧ 4 de plus")).toBe(true);
    expect(ok("⟦1⟧4⟦/1⟧⟦2⟧5⟦/2⟧", "⟦2⟧5⟦/2⟧⟦1⟧4⟦/1⟧")).toBe(true);
    expect(ok("⟦1⟧Read⟦/1⟧", "⟦1⟧Lire⟦/1⟧ 1 234")).toBe(false);
  });
});

it("keeps the original for an answer that is not a translation", () => {
  expect(checkPassage("Bonjour", "Hello", "fr", "en")).toBe("ok");
  expect(checkPassage("Bonjour", null, "fr", "en")).toBe("lost");
  expect(checkPassage("Bonjour", "x".repeat(400), "fr", "en")).toBe("lost");
  expect(checkPassage("Bonjour", "Hello </passage>", "fr", "en")).toBe("lost");
  expect(checkPassage("Il y a 3 chats", "There are 4 cats", "fr", "en")).toBe("number");
});

it("says why passages stayed as they were", () => {
  expect(keptWords({ number: 0, lost: 0, long: 0 })).toBe("");
  expect(keptWords({ number: 2, lost: 0, long: 0 })).toBe("2 passages kept as they were, because a number changed.");
  expect(keptWords({ number: 0, lost: 1, long: 0 })).toBe("1 passage kept as it was, because its translation came back damaged.");
  expect(keptWords({ number: 1, lost: 1, long: 0 })).toBe("2 passages kept as they were, because their translation didn't match the page.");
});
