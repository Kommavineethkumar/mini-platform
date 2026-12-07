// The island's shelf state (frames/island/shelf.ts): pressed open, rested open, and every way it closes.
import { describe, expect, it } from "vitest";
import { SHELF_CLOSED, reduceShelf, shelfShown, type Shelf, type ShelfEvent } from "./shelf";

const run = (...events: ShelfEvent[]): Shelf => events.reduce(reduceShelf, SHELF_CLOSED);

describe("the island's shelf", () => {
  it("starts closed, and the pearl button opens and closes it", () => {
    expect(shelfShown(SHELF_CLOSED)).toBe(false);
    expect(shelfShown(run({ type: "toggle" }))).toBe(true);
    expect(shelfShown(run({ type: "toggle" }, { type: "toggle" }))).toBe(false);
  });
  it("opens while a mouse rests on the pearl, and closes when it leaves the island", () => {
    const rested = run({ type: "rest" });
    expect(rested).toEqual({ open: false, hover: true, shut: false });
    expect(shelfShown(reduceShelf(rested, { type: "leave", keep: false }))).toBe(false);
  });
  it("stays open when the pointer leaves while focus is inside it or a menu from it shows", () => {
    expect(shelfShown(run({ type: "rest" }, { type: "leave", keep: true }))).toBe(true);
  });
  it("a press on the pearl while rested open closes it, and resting does not reopen it until the pointer has left", () => {
    const pressed = run({ type: "rest" }, { type: "toggle" });
    expect(shelfShown(pressed)).toBe(false);
    expect(shelfShown(reduceShelf(pressed, { type: "rest" }))).toBe(false);
    expect(shelfShown(run({ type: "rest" }, { type: "toggle" }, { type: "leave", keep: false }, { type: "rest" }))).toBe(true);
  });
  it("closes when a pill is chosen, and stays shut under the resting pointer", () => {
    expect(shelfShown(run({ type: "toggle" }, { type: "pick" }))).toBe(false);
    expect(shelfShown(run({ type: "toggle" }, { type: "pick" }, { type: "rest" }))).toBe(false);
  });
  it("closes on Escape unless something nearer took the key first", () => {
    expect(shelfShown(run({ type: "toggle" }, { type: "escape", handled: false }))).toBe(false);
    expect(shelfShown(run({ type: "toggle" }, { type: "escape", handled: true }))).toBe(true);
  });
  it("closes on a press outside the island and when focus leaves it, not when focus moves within it", () => {
    expect(shelfShown(run({ type: "toggle" }, { type: "stage" }))).toBe(false);
    expect(shelfShown(run({ type: "toggle" }, { type: "focusout", inside: false }))).toBe(false);
    expect(shelfShown(run({ type: "toggle" }, { type: "focusout", inside: true }))).toBe(true);
  });
});
