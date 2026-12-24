import type { Slot } from "@mini/kit/src/planTimeModel";
import { describe, expect, it } from "vitest";
import { eventInput, focusInput, lengthOf, offers, reviewAsked, reviewTask } from "../src/study";

const slot = (day: string, hour = 9): Slot => { const start = new Date(`${day}T${String(hour).padStart(2, "0")}:00`).getTime(); return { day, stamp: `${day}T${String(hour).padStart(2, "0")}:00`, start, end: start + 600_000 }; };
const DAYS = [{ date: "2026-12-24", cards: 0, minutes: 0 }, { date: "2026-12-25", cards: 12, minutes: 10 }, { date: "2026-12-26", cards: 3, minutes: 5 }];
const BIO = { id: "d_abc12345", name: "Biology" };

describe("a time to review", () => {
  it("is offered on days that have cards, as long as the first of them takes", () => {
    expect(lengthOf(DAYS)).toBe(10);
    expect(offers([slot("2026-12-24"), slot("2026-12-25"), slot("2026-12-26"), slot("2026-12-29")], DAYS).map((o) => [o.slot.day, o.cards])).toEqual([["2026-12-25", 12], ["2026-12-26", 3]]);
    expect(offers([slot("2026-12-28")], DAYS)).toEqual([{ slot: slot("2026-12-28"), cards: 0 }]);
  });
  it("tells Schedule and Focus the deck's name and a way back, and never a card", () => {
    expect(eventInput(slot("2026-12-25"), BIO)).toEqual({ title: "Review flashcards: Biology", date: "2026-12-25", time: "09:00", minutes: 10, about: { app: "dev.mini.flashcards", task: "review:d_abc12345", title: "Review flashcards: Biology" } });
    expect(focusInput(5, BIO)).toEqual({ title: "Review flashcards: Biology", minutes: 10, back: { view: "main", params: { review: true, deck: BIO.id } } });
  });
  it("opens the review when it is pressed in Schedule", () => {
    expect(reviewAsked(reviewTask(BIO.id))).toEqual({ deck: BIO.id });
    expect(reviewAsked(reviewTask())).toEqual({});
    expect(reviewAsked("t1")).toBeNull(); expect(reviewAsked(undefined)).toBeNull();
  });
});
