// The ruler's pure parts (ruler/lens.ts): the lens and whether the ruler is open.
import { describe, expect, it } from "vitest";
import { CLOSED, isOpen, LENS_REACH, lensOf, reduceRuler, type RulerEvent, type RulerState } from "./lens";

const run = (...events: RulerEvent[]): RulerState => events.reduce(reduceRuler, CLOSED);

describe("lensOf", () => {
  it("is 1 under the pointer and 0 at the reach or beyond", () => {
    expect(lensOf(100, 100)).toBe(1);
    expect(lensOf(100, 100 + LENS_REACH)).toBe(0);
    expect(lensOf(100, 100 - LENS_REACH)).toBe(0);
    expect(lensOf(100, 400)).toBe(0);
  });
  it("falls off with the square of the distance, the same on both sides", () => {
    expect(lensOf(0, 32)).toBeCloseTo(0.75);
    expect(lensOf(0, -32)).toBeCloseTo(0.75);
    expect(lensOf(0, 16)).toBeCloseTo(1 - 1 / 16);
  });
  it("takes another reach", () => {
    expect(lensOf(0, 10, 20)).toBeCloseTo(0.75);
  });
});

describe("reduceRuler", () => {
  it("starts closed", () => {
    expect(isOpen(CLOSED)).toBe(false);
  });
  it("opens for the pointer and folds when it leaves", () => {
    expect(isOpen(run({ type: "hover", on: true }))).toBe(true);
    expect(isOpen(run({ type: "hover", on: true }, { type: "hover", on: false }))).toBe(false);
  });
  it("opens for keyboard focus, not for a press's focus", () => {
    expect(isOpen(run({ type: "focus", visible: true, cover: false }))).toBe(true);
    expect(isOpen(run({ type: "focus", visible: false, cover: false }))).toBe(false);
    expect(isOpen(run({ type: "focus", visible: true, cover: false }, { type: "blur" }))).toBe(false);
  });
  it("the disclosure opens and closes it", () => {
    const opened = run({ type: "toggle" });
    expect(isOpen(opened)).toBe(true);
    expect(isOpen(reduceRuler(opened, { type: "toggle" }))).toBe(false);
  });
  it("Escape closes it, and the focus it moves to the disclosure does not reopen it", () => {
    const s = run({ type: "focus", visible: true, cover: false }, { type: "close" }, { type: "focus", visible: true, cover: true });
    expect(isOpen(s)).toBe(false);
    expect(isOpen(run({ type: "focus", visible: true, cover: true }))).toBe(false);
  });
  it("after a close, keyboard focus on another control reopens it", () => {
    const s = run({ type: "toggle" }, { type: "close" }, { type: "focus", visible: true, cover: false });
    expect(isOpen(s)).toBe(true);
  });
  it("a close holds against a pointer still over it until the pointer leaves", () => {
    const shut = run({ type: "hover", on: true }, { type: "close" });
    expect(isOpen(shut)).toBe(false);
    expect(isOpen(reduceRuler(shut, { type: "hover", on: false }))).toBe(false);
    expect(isOpen(run({ type: "hover", on: true }, { type: "close" }, { type: "hover", on: false }, { type: "hover", on: true }))).toBe(true);
  });
  it("picking a row closes a tapped ruler, and leaves one held by the pointer or the keyboard", () => {
    expect(isOpen(run({ type: "toggle" }, { type: "pick" }))).toBe(false);
    expect(isOpen(run({ type: "hover", on: true }, { type: "pick" }))).toBe(true);
    expect(isOpen(run({ type: "focus", visible: true, cover: false }, { type: "pick" }))).toBe(true);
  });
});
