import { describe, expect, it } from "vitest";
import { barChipText, barChipTitle, barCount, barKey, opensAtChange, rowMayCarry } from "./lookAgainBar";

const tue = new Date(2026, 11, 8, 10, 0).getTime();
const thu = new Date(2026, 11, 10, 9, 0).getTime();

describe("Look again in the address bar: the words", () => {
  it("counts added, removed and changed paragraphs together", () => {
    expect(barCount({ since: tue, added: 1, removed: 1, changed: 1 })).toBe(3);
  });

  it("says how many changes since when, in singular and plural", () => {
    expect(barChipText({ since: tue, added: 1, removed: 1, changed: 0 }, thu, "en-GB")).toBe("2 changes since Tue");
    expect(barChipText({ since: tue, added: 0, removed: 0, changed: 1 }, thu, "en-GB")).toBe("1 change since Tue");
    expect(barChipText({ since: thu - 60 * 60 * 1000, added: 1, removed: 0, changed: 0 }, thu, "en-GB")).toMatch(/^1 change since 0?8:00$/);
  });

  it("the tooltip carries the page chip's sentence and what Enter does", () => {
    expect(barChipTitle({ since: tue, added: 2, removed: 1, changed: 0 }, thu, "en-GB")).toBe("Changed since Tue: 2 paragraphs added, 1 removed. Enter opens the page at the change.");
  });
});

describe("which rows and presses", () => {
  it("page rows may carry a count, a search row never", () => {
    expect(["history", "bookmark", "url", "tab"].every(rowMayCarry)).toBe(true);
    expect(rowMayCarry("search")).toBe(false);
  });

  it("files a row by profile and address", () => {
    expect(barKey("https://a.example/")).not.toBe(barKey("https://a.example/", "project-x"));
  });

  it("opens at the change only on a plain press of a row with changes", () => {
    const c = { since: tue, added: 1, removed: 0, changed: 0 };
    expect(opensAtChange(c, {})).toBe(true);
    expect(opensAtChange(c, { alt: true })).toBe(false);
    expect(opensAtChange(c, { meta: true })).toBe(false);
    expect(opensAtChange(undefined, {})).toBe(false);
    expect(opensAtChange({ since: tue, added: 0, removed: 0, changed: 0 }, {})).toBe(false);
  });
});
