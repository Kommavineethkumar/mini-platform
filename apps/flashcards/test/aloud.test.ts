// Which voice reads a side of a card, and what it says.
import { expect, it } from "vitest";
import { forEar, languageOf, languagesOf, sentences, voiceFor } from "../src/aloud";
import { turnedOver } from "../src/picks";
import { readMarks } from "../src/practiceMarks";

const v = (lang: string, localService = true, isDefault = false) => ({ lang, localService, default: isDefault });
const all = [v("en-US", true, true), v("en-GB"), v("es-ES"), v("ja-JP"), v("ru_RU"), v("ta-IN", false)];
const lang = (text: string, own = "en-GB", chosen?: string, voices = all) => voiceFor(voices, text, own, chosen)?.lang;

it("goes by the letters, else by the person's own language", () => {
  expect([lang("hello"), lang("el niño"), lang("кот"), lang("ねこ"), lang("hello", "es-MX")]).toEqual(["en-GB", "es-ES", "ru_RU", "ja-JP", "es-ES"]);
  expect(languageOf("das Brot")).toBeNull();
  // A guess without a voice is only a guess. Another writing without one is silent.
  expect([lang("Straße"), lang("கோழி"), lang("한국어"), lang("?!")]).toEqual(["en-GB", undefined, undefined, undefined]);
});
it("goes by the language chosen for the side, unless it is written in other letters", () => {
  expect([lang("casa", "en-GB", "es"), lang("cat", "en-GB", "ru"), lang("кот", "en-GB", "es"), lang("日本", "en-GB", "ja")]).toEqual(["es-ES", "ru_RU", "ru_RU", "ja-JP"]);
  expect(lang("casa", "en-GB", "it")).toBeUndefined();
});
it("uses no voice that sends the words away, and is nothing without one", () => {
  expect(lang("hello", "en", undefined, [v("en-US", false)])).toBeUndefined(); expect(lang("hello", "en", undefined, [])).toBeUndefined();
  expect(languagesOf(all, "en")).toEqual([{ value: "en", label: "English" }, { value: "ja", label: "Japanese" }, { value: "ru", label: "Russian" }, { value: "es", label: "Spanish" }]);
});
it("makes a pause of a gap, and goes sentence by sentence", () => {
  expect(sentences(forEar("The capital of [...] is [city]\nBig. 1.2 million!"))).toEqual(["The capital of  ,  is city", "Big.", "1.2 million!"]);
});
it("knows the card that was turned over, whose front is in the language of the backs", () => {
  const cards = [{ id: "1-1", front: "casa", back: "house" }, { id: "1-2", front: "house", back: "casa" }, { id: "1-3", front: "sol", back: "sun" }];
  expect(cards.map((c) => turnedOver(c, cards))).toEqual([false, true, false]);
});
it("keeps what was chosen beside the marks of a deck, and nothing malformed", () => {
  const kept = { decks: { d: { best: { 6: 1000 }, voices: { front: "es", back: "<b>" } }, e: { voices: 3 } }, aloud: true };
  expect(readMarks(kept)).toEqual({ decks: { d: { best: { 6: 1000 }, voices: { front: "es" } }, e: {} }, aloud: true });
  expect(readMarks({ decks: {}, aloud: "yes" })).toEqual({ decks: {} });
});
