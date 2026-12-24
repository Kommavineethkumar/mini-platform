// What a voice is given: sentences it does not cut off, the language they are in, and a voice of this device for it.
import { describe, expect, it } from "vitest";
import { languageOf, pieces, spoken, voiceFor } from "../src/core/spoken";

describe("pieces", () => {
  it("keeps sentences whole and loses no word", () => {
    const text = "The tide came in. All four of them left! Did they? ".repeat(20).trim(), all = pieces(text);
    expect(all.every((p) => p.length <= 220 && /[.!?]$/.test(p))).toBe(true);
    expect(all.join(" ")).toBe(text);
  });
  it("cuts a sentence that never ends, also without spaces", () => {
    const words = "word, ".repeat(200), none = "雨".repeat(700);
    expect(pieces(words).every((p) => p.length <= 220)).toBe(true);
    expect(pieces(words).join("").match(/word/g)).toHaveLength(200);
    expect(pieces(none).join("")).toBe(none);
    expect(pieces("雨が降る。猫が寝る。")).toEqual(["雨が降る。猫が寝る。"]);
  });
  it("says nothing for what has no letter in it", () => { expect(pieces("... — !")).toEqual([]); expect(pieces("")).toEqual([]); });
  it("does not read an address letter by letter", () => expect(spoken("See https://a.example/x?y=1 and\n go")).toBe("See link and go"));
});
describe("the language", () => {
  it("by its letters", () => {
    expect(["மாலையில் மழை வந்தது.", "雨の日は本棚を片づける。", "今天下雨了。", "비가 온다", "Сегодня дождь", "Сьогодні їхній дощ", "اليوم مطر", "یہ بڑے دن ہیں", "आज बारिश है"].map(languageOf)).toEqual(["ta", "ja", "zh", "ko", "ru", "uk", "ar", "ur", "hi"]);
  });
  it("by its small words, or not at all", () => {
    expect(languageOf("Der Regen kam und die Straße war nass, und das ist nicht schlimm, denn wir sind mit dem Rad von der Arbeit gekommen.")).toBe("de");
    expect(languageOf("The limpet is a cone and it is stuck to the rock with the foot that it has.")).toBe("en");
    expect(languageOf("Limpet cone")).toBeUndefined();
    expect(languageOf("123")).toBeUndefined();
  });
});
describe("the voice", () => {
  const v = (name: string, lang: string, o = {}) => ({ name, lang, default: false, localService: true, ...o });
  it("is one of the language, and never one that sends the words away", () => {
    const all = [v("far", "ta-IN", { localService: false }), v("en", "en-US", { default: true }), v("in", "en_IN")];
    expect(voiceFor(all, "ta", "en-US")).toBeNull();
    expect(voiceFor(all, "en", "en-IN")?.name).toBe("en");
    expect(voiceFor([v("us", "en-US"), v("in", "en_IN")], "en", "en-IN")?.name).toBe("in");
    expect(voiceFor([v("far", "en-US", { localService: false, default: true })], undefined, "en-US")).toBeNull();
  });
  it("without a language is the person's own, else the device's", () => {
    expect(voiceFor([v("de", "de-DE", { default: true }), v("en", "en-GB", { default: true })], undefined, "en-US")?.name).toBe("en");
    expect(voiceFor([v("de", "de-DE")], undefined, "ta-IN")?.name).toBe("de");
  });
});
