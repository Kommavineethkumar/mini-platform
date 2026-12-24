// One surface on the Team board, the words and the text: a note's text as a card and back, never sending a card's own tidying
// back as an edit, which boards may hold a linked card, and what Delete and "Make a separate copy" say of the other places.
import { describe, expect, it } from "vitest";
import { asCard, cardOfText, cardShows, cardText, deleteWords, deletedWords, openLabel, separateWords, surfaceRefusal, textOfCard } from "../src/surface";

describe("One surface on the Team board", () => {
  it("a note's first line with words is the card's title, and the lines below it are its notes, as written", () => {
    expect(cardOfText("Plan\nfirst line")).toEqual({ title: "Plan", notes: "first line" });
    expect(cardOfText("Plan")).toEqual({ title: "Plan", notes: "" });
    expect(cardOfText("\n\n  Plan  \n\n- a\n- b")).toEqual({ title: "Plan", notes: "\n- a\n- b" });
    expect(cardOfText("   \n")).toEqual({ title: "Untitled", notes: "" });
    const long = `${"word ".repeat(60)}end`;
    const c = cardOfText(`${long}\nbelow`);
    expect(c.title.length).toBeLessThanOrEqual(200);
    expect(`${c.title} ${c.notes}`.replace(/\s+/g, " ")).toBe(`${long} below`); // no word is lost
  });

  it("a card reads back as the same text, so following never goes round in circles", () => {
    for (const text of ["Plan\nfirst line", "Plan", "Plan\n\n- a\n- b", `${"x".repeat(250)}\ny`]) {
      const c = cardOfText(text);
      expect(cardOfText(textOfCard(c))).toEqual(c);
      expect(asCard(asCard(text))).toBe(asCard(text));
    }
  });

  it("a card that shows the object's text reads as that text, trailing spaces and all; a changed card reads as its own words", () => {
    const text = "Plan  \nfirst line\n";
    const shown = cardOfText(text);
    expect(cardShows(text, shown)).toBe(true);
    expect(cardText(text, shown)).toBe(text);
    expect(cardText(text, { ...shown, notes: "changed" })).toBe("Plan\nchanged");
    expect(cardText(undefined, shown)).toBe(textOfCard(shown));
    // a title with a line break (an agent can write one) still reads the same way every time
    const odd = { title: "a\nb", notes: "c" };
    expect(cardText(textOfCard(odd), odd)).toBe(textOfCard(odd));
  });

  it("only the personal board, open and writable, holds a linked card; a team board is refused and says why", () => {
    const ok = { personal: true, loaded: true, canWrite: true };
    expect(surfaceRefusal(ok)).toBeNull();
    expect(surfaceRefusal({ ...ok, personal: false })).toBe("This is your team's board, and a linked card stays on this device. Only your personal board, in a personal workspace, can hold one.");
    expect(surfaceRefusal({ ...ok, loaded: false })).toMatch(/not open yet/);
    expect(surfaceRefusal({ ...ok, canWrite: false })).toMatch(/view only/);
  });

  it("Delete and 'Make a separate copy' say the other places keep it and stop following", () => {
    expect(deleteWords([])).toBe("");
    expect(deleteWords(["Notes"])).toBe("It is removed from this board only. Notes keeps it, and no longer follows this card.");
    expect(deleteWords(["Notes", "Launch canvas"])).toBe("It is removed from this board only. Notes and Launch canvas keep it, and no longer follow this card.");
    expect(deletedWords([])).toBe("Task deleted");
    expect(deletedWords(["Notes", "Launch canvas"])).toBe("Task deleted. Still in Notes and Launch canvas.");
    expect(separateWords(["Notes"])).toBe("Separate now: Notes keeps its own copy and no longer follows this card.");
    expect(separateWords(["Notes", "Launch canvas"])).toBe("Separate now: Notes and Launch canvas keep their own copy and no longer follow this card.");
    expect(openLabel({ app: "dev.mini.notes", appName: "Notes", where: "Notes" })).toBe("Open in Notes");
    expect(openLabel({ app: "dev.mini.canvas", appName: "Canvas", where: "Launch canvas" })).toBe("Open on Launch canvas");
  });
});
