// Plain asks about a picked part that are done at once (core/sayHand.ts): what is understood, and what is left to the model.
import { describe, expect, it } from "vitest";
import { contrast, hexRgb } from "../src/core/contrast";
import { type SayPart, sayHand } from "../src/core/sayHand";

const palette = [
  { name: "--accent", label: "Accent", drawn: "rgb(79, 107, 237)" }, { name: "--text", label: "Text", drawn: "rgb(20, 20, 20)" }, { name: "--card", label: "Card", drawn: "rgb(250, 250, 250)" },
  { name: "--page", label: "Page", drawn: "rgb(255, 255, 255)" }, { name: "--sand", label: "Sand", drawn: "rgb(220, 200, 160)" },
];
const heading: SayPart = { kind: "heading", drawn: false, texty: true, inline: false, row: false, look: {}, now: { size: 20, pad: 0, around: 8, corners: 0, color: "rgb(20, 20, 20)", background: "transparent" }, palette, words: "My habits", canPlace: true, before: true, after: true };
const button: SayPart = { ...heading, kind: "button", inline: true, words: "Save", now: { size: 14, pad: 12, around: 0, corners: 8, color: "rgb(255, 255, 255)", background: "rgb(79, 107, 237)" } };
const card: SayPart = { ...heading, kind: "area", texty: false, words: undefined, now: { ...heading.now, pad: 16, corners: 8 } };
const does = (typed: string, p: SayPart = heading) => { const got = sayHand(typed, p); if (!got) return null; const { says: _s, ...rest } = got; return rest; };

describe("what is done at once", () => {
  it("colors: the words of a heading, the fill of a button, and either by name", () => {
    expect(does("make it red")).toEqual({ look: { color: "#d92d20" } });
    expect(does("Please make this heading blue.")).toEqual({ look: { color: "#2f6fdb" } });
    expect(does("red")).toEqual({ look: { color: "#d92d20" } });
    expect(does("make it red", button)).toEqual({ look: { background: "#d92d20" } });
    expect(does("give it a yellow background", button)).toEqual({ look: { background: "#f5cd47" } });
    expect(does("change the background to green", card)).toEqual({ look: { background: "#1f82412e" } });
    expect(does("change the text color to teal")).toEqual({ look: { color: "#0f7f79" } });
    expect(does("change the text to teal")).toEqual({ look: { color: "#0f7f79" } });
    expect(does("red text")).toEqual({ look: { color: "#d92d20" } });
    expect(does("make it #336699")).toEqual({ look: { color: "#336699" } });
  });
  it("the app's own colors come first", () => {
    expect(does("make it the accent color")).toEqual({ look: { color: "var(--accent)" } });
    expect(sayHand("use the sand color", button)).toBeNull();
    expect(does("make it sand color", button)).toEqual({ look: { background: "var(--sand)" } });
    expect(does("make it green", { ...heading, palette: [...palette, { name: "--green", label: "Green", drawn: "rgb(0, 100, 0)" }] })).toEqual({ look: { color: "var(--green)" } });
  });
  it("size, weight, room, corners, side and width", () => {
    expect(does("bigger")).toEqual({ look: { size: 24 } });
    expect(does("make it a bit bigger")).toEqual({ look: { size: 22 } });
    expect(does("make the text much smaller")).toEqual({ look: { size: 13 } });
    expect(does("text size 32")).toEqual({ look: { size: 32 } });
    expect(does("make it bold")).toEqual({ look: { weight: 700 } });
    expect(does("roomier", card)).toEqual({ look: { pad: 24 } });
    expect(does("Give it more space around it.")).toEqual({ look: { around: 20 } });
    expect(does("round the corners", card)).toEqual({ look: { corners: 16 } });
    expect(does("rounder corners", card)).toEqual({ look: { corners: 16 } });
    expect(does("make the corners square", card)).toEqual({ look: { corners: 0 } });
    expect(does("center it")).toEqual({ look: { align: "center" } });
    expect(does("align it to the right")).toEqual({ look: { align: "end" } });
    expect(does("make it full width", button)).toEqual({ look: { width: "full" } });
    expect(does("hide it")).toEqual({ look: { hidden: true } });
    expect(does("show it again", { ...heading, look: { hidden: true } })).toEqual({ look: { hidden: undefined } });
  });
  it("words, in quotes or said plainly", () => {
    expect(does("change it to “Keep it, and go”", button)).toEqual({ words: "Keep it, and go" });
    expect(does('say "Done"', button)).toEqual({ words: "Done" });
    expect(does("it should say 'Add one'", button)).toEqual({ words: "Add one" });
    expect(does("rename it to keep", button)).toEqual({ words: "Keep" });
    expect(does("change the title to Good habits")).toEqual({ words: "Good habits" });
    expect(does("call it Sam's list")).toEqual({ words: "Sam's list" });
  });
  it("order, a copy, and taking it out", () => {
    expect(does("move it up")).toEqual({ place: { do: "move", by: "up" } });
    expect(does("move it to the left", { ...button, row: true })).toEqual({ place: { do: "move", by: "up" } });
    expect(does("Remove it.")).toEqual({ place: { do: "remove" } });
    expect(does("make a copy of it")).toEqual({ place: { do: "copy" } });
  });
  it("several at once, and says what it will do", () => {
    expect(does("make it bigger, bold and red, then move it down")).toEqual({ look: { size: 24, weight: 700, color: "#d92d20" }, place: { do: "move", by: "down" } });
    expect(sayHand("say “Hello” and make it blue", heading)?.says).toBe("changes the words to “Hello” and makes the text blue");
    expect(sayHand("make it bold", { ...heading, drawn: true })?.says).toBe("makes the text bold, for all of them");
  });
});

describe("what is left to the model", () => {
  it.each([
    "make it red when it is late", "make it like the other one", "why is it red?", "don't make it red", "make it not red", "make it pop", "say something friendlier", "change it to a list",
    "make the words shorter", "make it bigger and add a search", "change the title to the number of habits", "make it red and make it blue", "move it to the top", "move it up and make it red",
    "make it bigger than the title", "change it to Weekly", "remove the button", "make every heading red", "make it sort by date", "bold red shiny", "make it card", "",
  ])("%s", (typed) => { expect(sayHand(typed, heading)).toBeNull(); });
  it("what could not be read, has no place to go, or is not this part's to change", () => {
    expect(sayHand("make it white", heading)).toBeNull();
    expect(sayHand("move it up", { ...heading, before: false })).toBeNull();
    expect(sayHand("move it left", heading)).toBeNull();
    expect(sayHand("remove it", { ...heading, drawn: true })).toBeNull();
    expect(sayHand("say “Hi”", { ...heading, words: undefined })).toBeNull();
    expect(sayHand("make it red", { ...heading, kind: "text box" })).toBeNull();
    expect(sayHand("center it", button)).toBeNull();
  });
  it("a button that loses its background keeps words that can be read", () => {
    expect(does("no background", button)).toEqual({ look: { background: "transparent", color: "var(--text)" } });
  });
});

describe("a color behind a part that holds others", () => {
  it("is a soft one, so what is in it still reads, on a light page and on a dark one", () => {
    expect(does("make it red", card)).toEqual({ look: { background: "#d92d202e" } });
    expect(sayHand("make it red", card)?.says).toBe("makes the background a soft red");
    expect(does("yellow background", card)).toEqual({ look: { background: "#f5cd472e" } });
  });
  it("is one of the app's own only where the words read on it, and any other goes to the model", () => {
    expect(does("make it the sand color", card)).toEqual({ look: { background: "var(--sand)" } });
    for (const ask of ["make it black", "make it #d92d20", "make it the text color"]) expect(sayHand(ask, card)).toBeNull();
  });
});

it("every color by name reads as words on a light page and on a dark one", () => {
  for (const c of ["red", "orange", "yellow", "green", "teal", "blue", "purple", "pink", "brown", "gray"]) {
    const ink = hexRgb(does(c)?.look?.color as string);
    expect(contrast(ink, "rgb(255, 255, 255)")).toBeGreaterThan(4.4);
    expect(contrast(ink, "rgb(28, 28, 30)")).toBeGreaterThan(3.3);
  }
});
