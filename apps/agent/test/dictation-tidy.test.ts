// Dictation that punctuates: spoken marks and capitals on what the device heard (pure), and the words for how listening ended.
import { describe, expect, it } from "vitest";
import { DEFAULT_LOOK } from "../src/core/look";
import { dictationEndNote, dictationOffered, tidyDictation } from "../src/ui/shadesModel";

const tidy = (heard: string, before = "", lang = "en-US") => tidyDictation(heard, before, lang);

describe("tidyDictation: spoken marks", () => {
  it("turns spoken punctuation into marks", () => {
    expect(tidy("Hello comma how are you question mark")).toBe("Hello, how are you?");
    expect(tidy("wow exclamation mark", "x ")).toBe("wow!");
    expect(tidy("wow exclamation point", "x ")).toBe("wow!");
    expect(tidy("that is all full stop")).toBe("That is all.");
    expect(tidy("first line new line second line")).toBe("First line\nSecond line");
    expect(tidy("one new paragraph two")).toBe("One\n\nTwo");
  });

  it("matches whole words in any case, with a plain space after the mark", () => {
    expect(tidy("Hello COMMA  there")).toBe("Hello, there");
    expect(tidy("commas are fine, so is recommending")).toBe("Commas are fine, so is recommending");
    expect(tidy("really? question mark")).toBe("Really?");
  });

  it("keeps the words when they are being talked about", () => {
    expect(tidy("add a comma after the key")).toBe("Add a comma after the key");
    expect(tidy("the question mark is missing")).toBe("The question mark is missing");
    expect(tidy("use a comma-separated list")).toBe("Use a comma-separated list");
    expect(tidy("an extra new line at the end")).toBe("An extra new line at the end");
    expect(tidy("a period of time and a colon and a semicolon")).toBe("A period of time and a colon and a semicolon");
  });

  it("looks at the text already in the box for the word before", () => {
    expect(tidy("comma and more", "Add a")).toBe("comma and more");
    expect(tidy("comma and more", "Fix the bug")).toBe(", and more");
  });

  it("replaces a comma or full stop the device already put before the spoken mark", () => {
    expect(tidy("Hello, question mark")).toBe("Hello?");
    expect(tidy("Done. exclamation mark")).toBe("Done!");
    expect(tidy("Done. new line next")).toBe("Done.\nNext");
  });

  it("leaves no space at the end of the text or after a line break", () => {
    expect(tidy("Hello comma ")).toBe("Hello,");
    expect(tidy("one new line ")).toBe("One\n");
    expect(tidy("one new line two")).not.toMatch(/\n /);
  });
});

describe("tidyDictation: capitals", () => {
  it("capitalises the start when the box is empty or a sentence just ended", () => {
    expect(tidy("hello there", "")).toBe("Hello there");
    expect(tidy("hello there", "Done.")).toBe("Hello there");
    expect(tidy("hello there", "Done? ")).toBe("Hello there");
    expect(tidy("hello there", "Done!\n")).toBe("Hello there");
    expect(tidy("hello there", "Fix the bug")).toBe("hello there");
    expect(tidy("hello there", "Fix the bug,")).toBe("hello there");
  });

  it("capitalises after a sentence end and a line break, and a lone i", () => {
    expect(tidy("it works. now what? ok! fine")).toBe("It works. Now what? Ok! Fine");
    expect(tidy("i think i'm done and i'll go, i've i'd", "Wait")).toBe("I think I'm done and I'll go, I've I'd");
    expect(tidy("see e.g. the list and i.e. this", "Wait")).toBe("see e.g. the list and i.e. this");
    expect(tidy("version 3.5 is out", "Wait")).toBe("version 3.5 is out");
  });

  it("never lowers a letter", () => {
    expect(tidy("Use the iPhone and NASA", "Wait")).toBe("Use the iPhone and NASA");
  });
});

describe("tidyDictation: other languages and repeats", () => {
  it("leaves text that is not English exactly as the device gave it", () => {
    expect(tidy("hola comma que tal", "", "es-ES")).toBe("hola comma que tal");
    expect(tidy("hello comma there", "", "EN-gb")).toBe("Hello, there");
    expect(tidy("hello comma there", "", "")).toBe("hello comma there");
  });

  it("gives the same text when it is tidied again", () => {
    for (const heard of ["Hello comma how are you question mark i think", "one new paragraph two new line three", "add a comma, full stop"]) {
      const once = tidy(heard);
      expect(tidy(once)).toBe(once);
    }
  });

  it("never touches the text before", () => {
    expect(tidy("x", "keep comma as is")).toBe("x");
  });
});

describe("dictationOffered", () => {
  const ctor = class {};
  it("needs the device to have speech recognition and either the Look's choice or the lab", () => {
    expect(dictationOffered({ ...DEFAULT_LOOK, dictation: "on" }, false, ctor)).toBe(true);
    expect(dictationOffered({ ...DEFAULT_LOOK, dictation: "off" }, true, ctor)).toBe(true);
    expect(dictationOffered({ ...DEFAULT_LOOK, dictation: "off" }, false, ctor)).toBe(false);
    expect(dictationOffered({ ...DEFAULT_LOOK, dictation: "on" }, true, null)).toBe(false);
  });
});

describe("dictationEndNote", () => {
  it("says nothing when the person stopped it", () => {
    expect(dictationEndNote(true, true)).toBeUndefined();
    expect(dictationEndNote(false, true)).toBeUndefined();
  });
  it("tells a person who did not stop it what happened and what to do", () => {
    expect(dictationEndNote(true, false)).toBe("Stopped listening. Press the microphone to carry on.");
    expect(dictationEndNote(false, false)).toBe("Nothing heard. Press the microphone to try again.");
  });
});

describe("tidyDictation: review fixes", () => {
  it("does not double a mark the device put right after the spoken one", () => {
    expect(tidyDictation("hello comma, world", "", "en-US")).toBe("Hello, world");
    expect(tidyDictation("is it done question mark? yes", "", "en-US")).toBe("Is it done? Yes");
  });
  it("does not capitalise after a.m., p.m. or a title", () => {
    expect(tidyDictation("see you at 5 p.m. tomorrow", "", "en-US")).toBe("See you at 5 p.m. tomorrow");
    expect(tidyDictation("ask dr. smith about it", "", "en-US")).toBe("Ask dr. smith about it");
  });
});
