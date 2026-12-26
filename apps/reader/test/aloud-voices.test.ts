import { describe, expect, it } from "vitest";
import { engineOf, isLocal, speechHere } from "../src/aloud/engine";
import { pickVoice, rankVoices, readingLanguage } from "../src/aloud/voices";
import { FakeSynth, LOCAL, ONLINE, voice } from "./aloud-kit";

describe("only a voice on this device", () => {
  it("is one the engine plainly says is local", () => {
    expect(isLocal(LOCAL)).toBe(true);
    for (const v of [ONLINE, voice("x", "en", undefined, { localService: undefined }), voice("x", "en", true, { localService: "true" as never }), voice("x", "en", true, { localService: 1 as never }), null, undefined]) expect(isLocal(v)).toBe(false);
  });
  it("is ever listed or picked, even when an online one is the default, fits better or was asked for", () => {
    const french = voice("Amélie", "fr-FR");
    expect(rankVoices([ONLINE, french, LOCAL], "en-US", "en-US")).toEqual([LOCAL, french]);
    expect(pickVoice([ONLINE, LOCAL], "en-US", "en-US", ONLINE.voiceURI)).toBe(LOCAL);
    expect(pickVoice([ONLINE], "en-US", "en-US", ONLINE.voiceURI)).toBeNull();
  });
  it("is not one that shares its name or its voiceURI with an online one, as an engine may look a voice up by either", () => {
    const sameName = voice("samantha ", "en-GB", false, { voiceURI: "cloud:1" }), sameUri = voice("Cloud", "en-US", false, { voiceURI: LOCAL.voiceURI }), gb = voice("Daniel", "en-GB");
    for (const twin of [sameName, sameUri]) {
      expect(rankVoices([LOCAL, twin, gb], "en", "en-US")).toEqual([gb]);
      expect(pickVoice([twin, LOCAL], "en", "en-US", LOCAL.voiceURI)).toBeNull();
      expect(speechHere(new FakeSynth([LOCAL, twin]).engine())).toBe("no");
    }
  });
  it("decides whether this window can read at all", () => {
    expect(speechHere(null)).toBe("no");
    expect(speechHere(new FakeSynth([]).engine())).toBe("unknown");
    expect(speechHere(new FakeSynth([ONLINE]).engine())).toBe("no");
    expect(speechHere(new FakeSynth([ONLINE, LOCAL]).engine())).toBe("yes");
    expect(engineOf({})).toBeNull();
    expect(engineOf({ speechSynthesis: new FakeSynth([]) })).toBeNull();
    expect(engineOf(undefined)).toBeNull();
  });
});

describe("which one reads", () => {
  it("is of the document's language, the person's own kind of it when there is a choice, and not a joke voice", () => {
    const gb = voice("Daniel", "en-GB"), albert = voice("Albert", "en-US"), fr = voice("Thomas", "fr_FR");
    expect(pickVoice([albert, fr, gb, LOCAL], "en", "en-GB")).toBe(gb);
    expect(pickVoice([albert, fr, gb, LOCAL], "en-US", "en-GB")).toBe(LOCAL);
    expect(pickVoice([albert, fr], "en-US", "en-US")).toBe(albert);
    expect(pickVoice([LOCAL, fr], "fr-CA", "en-US")).toBe(fr);
    expect(pickVoice([gb, LOCAL], "en-GB", "en-US", LOCAL.voiceURI)).toBe(LOCAL);
  });
  it("falls back within the script, and is none when no voice can say the letters", () => {
    expect(pickVoice([LOCAL], "sv", "en-US")).toBe(LOCAL);
    expect(pickVoice([LOCAL], "ja", "en-US")).toBeNull();
    expect(pickVoice([LOCAL, voice("Milena", "ru-RU")], "uk", "en-US")?.name).toBe("Milena");
  });
});

describe("the language of the words", () => {
  it("is the PDF's own, unless its letters say otherwise", () => {
    expect(readingLanguage("de-DE", "Der Vertrag beginnt im Mai", "en-US")).toBe("de-DE");
    expect(readingLanguage("en-US", "Договор начинается в мае", "en-US")).toBe("ru");
    expect(readingLanguage("en-US", "Договір", "uk-UA")).toBe("uk-UA");
    expect(readingLanguage(undefined, "契約は五月に始まる", "en-US")).toBe("ja");
    expect(readingLanguage(undefined, "合同从五月开始生效", "en-US")).toBe("zh");
  });
  it("is the person's when the PDF names none, or names nonsense", () => {
    for (const named of [undefined, null, "", 7, "x\"; alert(1)", "english please"]) expect(readingLanguage(named, "The fee is due in May.", "en-IN")).toBe("en-IN");
    expect(readingLanguage("fr", "12 34", "en-US")).toBe("fr");
    expect(readingLanguage(undefined, "", "")).toBe("en");
  });
});
