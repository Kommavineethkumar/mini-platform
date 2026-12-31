// BRW-18: deleting a range of history (its words and counts), Undo's merge, and the key that opens History.
import { describe, expect, it } from "vitest";
import { countSince, isHistoryShortcut, rangeConfirm, rangeDone, rangeStart, restoreEntries } from "./history";
import type { HistoryEntry } from "./types";

const at = (visitedAt: number, url = `https://p${visitedAt}.example/`): HistoryEntry => ({ url, title: "", visitedAt, by: "you" });

describe("history ranges", () => {
  it("starts the last hour an hour ago, today at local midnight, seven days a week ago to the minute, everything at the beginning", () => {
    const now = new Date(2026, 11, 11, 15, 30).getTime();
    expect(rangeStart("hour", now)).toBe(now - 3_600_000);
    expect(rangeStart("today", now)).toBe(new Date(2026, 11, 11).getTime());
    expect(rangeStart("week", now)).toBe(now - 7 * 86_400_000);
    expect(rangeStart("all", now)).toBe(Number.NEGATIVE_INFINITY);
  });

  it("counts what a range holds", () => {
    const list = [at(1), at(50), at(100), at(150)];
    expect(countSince(list, 100)).toBe(2);
    expect(countSince(list, Number.NEGATIVE_INFINITY)).toBe(4);
    expect(countSince(list, 151)).toBe(0);
  });

  it("names the preview count only in the confirmation", () => {
    expect(rangeConfirm("hour", 12)).toBe("Delete 12 pages from the last hour?");
    expect(rangeConfirm("today", 1)).toBe("Delete 1 page from today?");
    expect(rangeConfirm("week", 30)).toBe("Delete 30 pages from the last 7 days?");
    expect(rangeConfirm("all", 1340)).toBe(`Delete all history (${(1340).toLocaleString()} pages)?`);
    expect(rangeConfirm("today", 400, true)).toBe("Delete 400+ pages from today?");
    // While the list shows one project's pages, the question says that more than those go.
    expect(rangeConfirm("hour", 12, false, "Lisbon")).toBe("Delete 12 pages from the last hour, not only what is in Lisbon?");
    expect(rangeConfirm("all", 9, false, "Lisbon")).toBe("Delete all history (9 pages), not only what is in Lisbon?");
    expect(rangeDone("hour")).toBe("Cleared history from the last hour.");
    expect(rangeDone("today")).toBe("Cleared history from today.");
    expect(rangeDone("week")).toBe("Cleared history from the last 7 days.");
    expect(rangeDone("all")).toBe("Deleted all history.");
  });

  it("Undo puts entries back in time order and never twice", () => {
    const now = [at(10), at(40)];
    expect(restoreEntries(now, [at(20), at(40), at(50)]).map((h) => h.visitedAt)).toEqual([10, 20, 40, 50]);
  });
});

describe("the History key", () => {
  const key = (o: Partial<KeyboardEvent>) => ({ key: "", code: "", metaKey: false, ctrlKey: false, altKey: false, shiftKey: false, ...o });
  it("is ⌘Y on a Mac, not ⌘H (Hide) or Ctrl+H (delete back in text)", () => {
    expect(isHistoryShortcut(key({ key: "y", code: "KeyY", metaKey: true }), true)).toBe(true);
    expect(isHistoryShortcut(key({ key: "h", code: "KeyH", metaKey: true }), true)).toBe(false);
    expect(isHistoryShortcut(key({ key: "h", code: "KeyH", ctrlKey: true }), true)).toBe(false);
    expect(isHistoryShortcut(key({ key: "y", code: "KeyY", metaKey: true, shiftKey: true }), true)).toBe(false);
  });
  it("is Ctrl+H elsewhere, not Ctrl+Y (Redo)", () => {
    expect(isHistoryShortcut(key({ key: "h", code: "KeyH", ctrlKey: true }), false)).toBe(true);
    expect(isHistoryShortcut(key({ key: "y", code: "KeyY", ctrlKey: true }), false)).toBe(false);
    expect(isHistoryShortcut(key({ key: "h", code: "KeyH", ctrlKey: true, altKey: true }), false)).toBe(false);
  });
  it("follows the physical key on a non-Latin layout, the letter on a Latin one", () => {
    expect(isHistoryShortcut(key({ key: "н", code: "KeyY", metaKey: true }), true)).toBe(true);
    expect(isHistoryShortcut(key({ key: "р", code: "KeyH", ctrlKey: true }), false)).toBe(true);
    // German layout: ⌘Z is on the Y key and stays Undo; ⌘Y is on the Z key and opens History.
    expect(isHistoryShortcut(key({ key: "z", code: "KeyY", metaKey: true }), true)).toBe(false);
    expect(isHistoryShortcut(key({ key: "y", code: "KeyZ", metaKey: true }), true)).toBe(true);
  });
});
