import { expect, it } from "vitest";
import { shortcutFor } from "../src/keys";

const key = (k: string, o: Partial<{ target: unknown; ctrlKey: boolean; metaKey: boolean; altKey: boolean }> = {}) => ({
  key: k, altKey: false, ctrlKey: false, metaKey: false, defaultPrevented: false, isComposing: false, target: null, ...o,
}) as Parameters<typeof shortcutFor>[0];
const inside = (sel: string) => ({ closest: (s: string) => (s.includes(sel) ? {} : null) });

it("jumps to search on / when nothing is being typed", () => {
  expect(shortcutFor(key("/"))).toBe("search");
  expect(shortcutFor(key("/", { target: inside("input") }))).toBeNull();
  expect(shortcutFor(key("/", { target: inside('[role="dialog"]') }))).toBeNull();
  expect(shortcutFor(key("/", { metaKey: true }))).toBeNull();
  expect(shortcutFor(key("x"))).toBeNull();
});
