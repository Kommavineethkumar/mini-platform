// What counts as mentioning a word, in the scripts people read.
import { describe, expect, it } from "vitest";
import { formOf, mentions, needleOf, wordProblem } from "../src/core/wordMatch";

const has = (word: string, text: string): boolean => mentions(formOf(text), needleOf(word));
const each = (word: string, yes: string[], no: string[]) => expect([yes.filter((t) => !has(word, t)), no.filter((t) => has(word, t))], word).toEqual([[], []]);

describe("whole words", () => {
  it("not parts of words, whatever the case, the accents and the punctuation", () => {
    each("art", ["Art", "The ART of it", "(art)", "art, again", "pop-art", "“art”", "art"], ["party", "artist", "start", "art1"]);
    each("cafe", ["Café", "CAFÉ!", "cafe\u0301", "ｃａｆｅ"], ["cafeteria"]);
    each("Müller", ["Muller wins", "MÜLLER"], ["Mullers2", "Mull"]);
    each("strasse", ["Straße"], []);
    each("Kaveri", ["Kaveri's water", "Kaveri\u2019s water", "kaveri", "#Kaveri"], ["Kaverippattinam"]);
  });
  it("a phrase stands together, over any space or dash", () => {
    each("New York", ["in New York today", "new\u00a0york", "New-York", "New  York"], ["New in York", "newyork", "New Yorker"]);
    each("covid 19", ["COVID-19"], ["covid 1", "covid 190"]);
  });
  it("a simple plural, and no word that only looks like one", () => {
    each("election", ["Elections in May"], ["electionsx", "elect"]);
    each("city", ["Cities"], ["cite"]);
    each("match", ["Matches"], ["matched"]);
    each("new", [], ["news"]);
    each("news", [], ["new"]);
    each("custom", [], ["customs"]);
    each("glass", [], ["glasss", "glasses2"]);
    each("elections", ["elections"], ["election"]);
  });
  it("names made of a letter and a sign", () => {
    each("C++", ["Learning C++ slowly", "c++."], ["C", "C#", "vitamin C"]);
    each("C#", ["Why C# is", "C#"], ["C++", "C"]);
  });
  it("nothing in a word acts as a pattern", () => {
    each("a.c", ["a.c"], ["abc", "ac"]);
    expect([has(".*", "anything"), has("(x+x+)+y", "xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx"), has("[a-z]", "b")]).toEqual([false, false, false]);
  });
  it("Cyrillic, Greek and Arabic", () => {
    each("ёлка", ["Елка", "Ёлка!"], ["елками"]);
    each("Αθήνα", ["ΑΘΗΝΑ", "Αθηνα"], ["Αθηναίος"]);
    each("كتاب", ["هذا كتاب جديد"], ["كتابة"]);
  });
});

describe("Tamil and Hindi", () => {
  it("vowel signs are part of the word, not accents", () => {
    each("काम", ["यह काम है"], ["कम है", "कामना"]);
    each("மழை", ["இன்று மழை பெய்தது"], ["மழலை", "மாலை"]);
    each("क़लम", ["\u0915\u093c\u0932\u092e"], []);
  });
  it("a Tamil word is found with its case endings", () => {
    each("காவேரி", ["காவேரி", "காவேரியில் வெள்ளம்", "காவேரியின் கரை", "காவேரிக்கு", "காவேரியைப் பார்", "காவேரியும்"], ["காவேரிப்பாக்கம்", "காவேரியம்மன்"]);
    each("தமிழ்", ["தமிழ்", "தமிழில்", "தமிழின்", "தமிழை"], ["தமிழகம்", "தமிழ்நாடு"]);
    each("மரம்", ["மரம்", "மரத்தில்", "மரங்கள்", "மரத்தை"], ["மரபு", "மரணம்"]);
    each("படம்", ["படங்களின்"], ["படகு"]);
  });
});

describe("scripts without spaces", () => {
  it("Chinese: anywhere in the text, but not over a stop", () => {
    each("足球", ["昨晚的足球比赛", "足球"], ["足，球", "足下的球"]);
    each("北京", ["我在北京工作", "北京2026年"], ["北方的京城"]);
  });
  it("Japanese: a katakana word is a whole word", () => {
    each("パン", ["パンを焼く", "朝のパン", "パン・ケーキ", "ﾊﾟﾝ屋"], ["パンダが来た", "ジャパン", "パンケーキ"]);
    each("サッカー", ["サッカーの試合"], ["サッカーボール"]);
    each("東京", ["東京で雪", "新東京駅", "東京 五輪"], ["東の京"]);
    each("東京五輪", ["東京五輪", "東京 五輪", "東京・五輪"], ["東京、五輪"]);
    each("寿司", ["寿司屋"], ["司"]);
  });
  it("words of two scripts, and Latin words inside running text", () => {
    each("iPhone", ["新型iPhoneを発売"], ["iPhones2"]);
    each("iPhone発売", ["iPhone発売中"], ["iPhone の発売"]);
  });
  it("Thai: not in the middle of a syllable", () => {
    each("กา", ["มีกาตัวหนึ่ง"], ["เกาะ", "ก่า"]);
    each("แมว", ["แมวดำ", "รักแมวมาก"], ["แม่"]);
  });
  it("Korean with its particles", () => each("서울", ["서울", "서울에서", "서울의"], ["서울역"]));
});

it("says what cannot be a word", () => {
  expect([wordProblem("tide"), wordProblem("AI"), wordProblem("京都"), wordProblem("C#")]).toEqual([null, null, null, null]);
  expect(wordProblem("...")).toMatch(/letters or numbers/);
  expect(wordProblem("a")).toMatch(/at least two/);
  expect(wordProblem("水")).toMatch(/at least two/);
  expect(wordProblem("x".repeat(61))).toMatch(/at most 60/);
});
it("a long hostile text takes no time to speak of", () => {
  const from = performance.now();
  for (const t of ["a".repeat(200_000), "ab ".repeat(70_000), "パ".repeat(100_000), "a'".repeat(100_000), "é".repeat(100_000), "東 ".repeat(60_000)]) for (const w of ["ab ab ab c", "パパパン", "aaaaaab", "東東東五"]) has(w, t);
  expect(performance.now() - from).toBeLessThan(6000);
});
