// The spellings a search that found nothing offers.
import { describe, expect, it } from "vitest";
import { lettersApart, nearQueries } from "../src/find/near";

const NOTES = ["Recipe: lentil soup\n\nLentils, stock #food", "Trip plan\nHotel in Lisbon near the river", "Budget meeting\nAsk Sam about the invoice", "Wifi password at mum's"];

describe("lettersApart", () => {
  it("counts letters added, left out, changed and swapped, and stops past the most", () => {
    expect(lettersApart("lentil", "lentil", 2)).toBe(0);
    expect(lettersApart("lentl", "lentil", 2)).toBe(1);
    expect(lettersApart("lisobn", "lisbon", 2)).toBe(1);
    expect(lettersApart("cat", "dogs", 1)).toBe(2);
  });
});

describe("nearQueries", () => {
  it("offers the words as they are written", () => {
    expect(nearQueries("lentl", NOTES)).toEqual(["lentil"]);
    // The start of a word is enough, as it is for a search.
    expect(nearQueries("invio", NOTES)).toEqual(["invoice"]);
    expect(nearQueries("Lisobn", NOTES)).toEqual(["lisbon"]);
    expect(nearQueries("pasword", NOTES)).toEqual(["password"]);
  });
  it("changes only the word nobody wrote, and only to something that finds a note", () => {
    expect(nearQueries("sam invioce", NOTES)).toEqual(["sam invoice"]);
    expect(nearQueries("lisbon invioce", NOTES)).toEqual([]);
  });
  it("offers nothing for what is found, for short words, or when nothing is near", () => {
    expect(nearQueries("lisbon", NOTES)).toEqual([]);
    expect(nearQueries("mam", NOTES)).toEqual([]);
    expect(nearQueries("zebra", NOTES)).toEqual([]);
    expect(nearQueries("  ", NOTES)).toEqual([]);
    expect(nearQueries("lentl", [])).toEqual([]);
  });
});
