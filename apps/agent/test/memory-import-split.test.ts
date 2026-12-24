// Memory import: the splitter that turns a pasted list into short notes, and the one sentence that tells the person what happened.
import { describe, expect, it } from "vitest";
import { IMPORT_MAX_NOTES, MAX_TEXT } from "../src/core/memory/limits";
import { importWords, splitPaste } from "../src/core/memory/importText";
import type { ImportSummary } from "../src/core/memory";

const summary = (o: Partial<ImportSummary> = {}): ImportSummary => ({
  added: 0,
  already: 0,
  leftOut: { credential: 0, sensitive: 0, injection: 0, declined: 0, tooLong: 0, other: 0 },
  moreNotRead: 0,
  notDone: 0,
  ...o,
});

describe("splitPaste", () => {
  it("keeps one note per line and drops bullets and numbers", () => {
    const r = splitPaste("- Likes dark roast coffee\n* Lives in Lisbon with two cats\n• Works as a nurse practitioner\n1. Prefers short answers please\n2) Writes mostly in Python");
    expect(r.notes).toEqual(["Likes dark roast coffee", "Lives in Lisbon with two cats", "Works as a nurse practitioner", "Prefers short answers please", "Writes mostly in Python"]);
  });

  it("drops a leading date in each supported shape", () => {
    const r = splitPaste(
      ["[2025-03-04] Likes dark roast coffee", "2025-03-04: Lives in Lisbon with two cats", "(Mar 2025) Works as a nurse practitioner", "March 4, 2025 - Prefers short answers please", "- [2025-03-04] Writes mostly in Python"].join("\n"),
    );
    expect(r.notes).toEqual(["Likes dark roast coffee", "Lives in Lisbon with two cats", "Works as a nurse practitioner", "Prefers short answers please", "Writes mostly in Python"]);
  });

  it("drops headings, fences, and lines that end in a colon", () => {
    const r = splitPaste("```text\n# Memory\nHere is what I remember about you\nThings you like:\n---\n- Likes dark roast coffee\n```");
    expect(r.notes).toEqual(["Likes dark roast coffee"]);
  });

  it("splits a long paragraph into notes of at most 500 characters", () => {
    const r = splitPaste(Array.from({ length: 30 }, (_, i) => `Sentence number ${i} says that the team ships every second Tuesday.`).join(" "));
    expect(r.notes.length).toBeGreaterThan(1);
    for (const n of r.notes) expect(n.length).toBeLessThanOrEqual(MAX_TEXT);
    expect(r.tooLong).toBe(0);
  });

  it("counts a piece that is still too long instead of cutting it", () => {
    const blob = `${"word ".repeat(150)}end`;
    const r = splitPaste(`${blob}\nLikes dark roast coffee`);
    expect(r.notes).toEqual(["Likes dark roast coffee"]);
    expect(r.tooLong).toBe(1);
  });

  it("drops fragments of fewer than 3 words", () => {
    const r = splitPaste("Memory\nOK\nLikes tea\nLikes dark roast coffee");
    expect(r.notes).toEqual(["Likes dark roast coffee"]);
    expect(r.tooLong).toBe(0);
    expect(r.duplicatesInPaste).toBe(0);
  });

  it("collapses repeats in one paste", () => {
    const r = splitPaste("Likes dark roast coffee\n- likes DARK roast coffee\nLives in Lisbon with two cats");
    expect(r.notes).toEqual(["Likes dark roast coffee", "Lives in Lisbon with two cats"]);
    expect(r.duplicatesInPaste).toBe(1);
  });

  it("stops at 50 notes and reports how many were not read", () => {
    const lines = Array.from({ length: IMPORT_MAX_NOTES + 7 }, (_, i) => `Note number ${i} is about something`);
    const r = splitPaste(lines.join("\n"));
    expect(r.notes).toHaveLength(IMPORT_MAX_NOTES);
    expect(r.moreNotRead).toBe(7);
  });

  it("leaves pasted words unchanged", () => {
    const r = splitPaste("User prefers concise answers, with “smart” quotes & Ünïcode");
    expect(r.notes).toEqual(["User prefers concise answers, with “smart” quotes & Ünïcode"]);
  });
});

describe("importWords", () => {
  it("says how many were added and why others were left out, without quoting them", () => {
    const words = importWords(
      summary({ added: 3, already: 2, leftOut: { credential: 1, sensitive: 2, injection: 1, declined: 1, tooLong: 1, other: 1 }, moreNotRead: 4 }),
    );
    expect(words).toContain("Added 3 notes under To check");
    expect(words).toContain("2 already in Memory");
    expect(words).toContain("1 looked like a password or key");
    expect(words).toContain("2 about a private topic");
    expect(words).toContain("add them yourself");
    expect(words).toContain("1 read like an instruction");
    expect(words).toContain("1 you said no to earlier");
    expect(words).toContain("1 was too long");
    expect(words).toContain("1 could not be read");
    expect(words).toContain("4 more were not read. Paste them again after you have checked these.");
  });

  it("says nothing about empty groups", () => {
    const words = importWords(summary({ added: 1 }));
    expect(words).toBe("Added 1 note under To check. Look at each one before Mini keeps it.");
    expect(importWords(summary())).toBe("Nothing new was added.");
  });

  it("names the stop reason for off, limit and too long", () => {
    expect(importWords(summary({ added: 2, stopped: "off", notDone: 5 }))).toContain("Memory was turned off, so the rest was not added.");
    expect(importWords(summary({ stopped: "limit", notDone: 5 }))).toContain("Memory is full here, so 5 were not added. Forget some notes first.");
    expect(importWords(summary({ stopped: "too_long" }))).toBe("That is too long to read at once. Paste it in parts.");
    expect(importWords(summary({ stopped: "empty" }))).toBe("Nothing in that looked like a note to keep. Paste one note per line.");
  });
});

describe("splitPaste control characters", () => {
  it("turns control characters into spaces and keeps the words", () => {
    expect(splitPaste("Likes\u0000dark\u0007roast\tcoffee\u007f a lot").notes).toEqual(["Likes dark roast coffee a lot"]);
  });
});
