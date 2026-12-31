// @vitest-environment happy-dom
import { expect, it } from "vitest";
import { shortcutFor } from "../src/keys";

const key = (k: string, o: Partial<{ target: unknown; ctrlKey: boolean; metaKey: boolean; altKey: boolean; shiftKey: boolean }> = {}) => ({
  key: k, altKey: false, ctrlKey: false, metaKey: false, shiftKey: false, defaultPrevented: false, isComposing: false, target: null, ...o,
}) as Parameters<typeof shortcutFor>[0];
const inside = (sel: string) => ({ closest: (s: string) => (s.includes(sel) ? {} : null) });

it("jumps to search on / when nothing is being typed", () => {
  expect(shortcutFor(key("/"))).toBe("search");
  expect(shortcutFor(key("/", { target: inside("input") }))).toBeNull();
  expect(shortcutFor(key("/", { target: inside('[role="dialog"]') }))).toBeNull();
  expect(shortcutFor(key("/", { metaKey: true }))).toBeNull();
  expect(shortcutFor(key("x"))).toBeNull();
});

it("steps with the arrows only when focus rests on the page, and goes to today on T", () => {
  expect(shortcutFor(key("t"))).toBe("today");
  expect(shortcutFor(key("g"))).toBe("date");
  expect(shortcutFor(key("g", { target: inside("input") }))).toBeNull();
  expect(shortcutFor(key("ArrowLeft"))).toBe("previous");
  expect(shortcutFor(key("ArrowRight"))).toBe("next");
  expect(shortcutFor(key("ArrowRight", { target: inside("button") }))).toBeNull();
  expect(shortcutFor(key("ArrowLeft", { altKey: true }))).toBeNull();
  expect(shortcutFor(key("t", { target: inside("textarea") }))).toBeNull();
});

it("keeps the keys, and Undo, while the keyboard is on a tick box, but not the arrows", () => {
  const at = (type: string) => Object.assign(document.createElement("input"), { type });
  for (const type of ["checkbox", "radio"]) {
    expect(shortcutFor(key("z", { ctrlKey: true, target: at(type) }))).toBe("undo");
    expect(shortcutFor(key("t", { target: at(type) }))).toBe("today");
    expect(shortcutFor(key("ArrowRight", { target: at(type) })), "a choice moves with them").toBeNull();
  }
  for (const type of ["text", "date", "number"]) expect(shortcutFor(key("z", { ctrlKey: true, target: at(type) }))).toBeNull();
});

it("undoes with Mod+Z on the page, and leaves a text field its own undo", () => {
  expect(shortcutFor(key("z", { ctrlKey: true }))).toBe("undo");
  expect(shortcutFor(key("z", { metaKey: true }))).toBe("undo");
  expect(shortcutFor(key("z"))).toBeNull();
  expect(shortcutFor(key("z", { metaKey: true, shiftKey: true }))).toBeNull();
  expect(shortcutFor(key("z", { ctrlKey: true, target: inside("input") }))).toBeNull();
  expect(shortcutFor(key("z", { ctrlKey: true, target: inside('[role="dialog"]') }))).toBeNull();
});

it("undoes with Mod+Z on a tick box too, which has no text to undo, but not in a dialog", () => {
  const box = (sel: string) => ({ ...inside(sel), type: "checkbox" });
  expect(shortcutFor(key("z", { ctrlKey: true, target: box("input") }))).toBe("undo");
  expect(shortcutFor(key("z", { ctrlKey: true, target: box('[role="dialog"]') }))).toBeNull();
  expect(shortcutFor(key("t", { target: box("input") }))).toBeNull();
});
