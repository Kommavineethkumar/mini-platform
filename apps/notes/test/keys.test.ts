// A key does one thing in a note: one that two features take only works for the one that hears it first.
import { expect, it } from "vitest";
import { CALM_KEY } from "../src/calm/key";
import { BLOCKS } from "../src/format/blocks";
import { MOVE_KEY } from "../src/movewords/key";
import { PRESENT_KEY } from "../src/present/key";
import { SUPPORT_KEY } from "../src/support/key";

it("the writing mode, slides and the rest share no key with the lists of the format bar", () => {
  const keys = [CALM_KEY, PRESENT_KEY, MOVE_KEY, SUPPORT_KEY, "Mod+B", "Mod+I", "Mod+U", "Mod+Shift+X", "Mod+Enter", ...BLOCKS.flatMap((b) => b.key ?? [])];
  expect(keys.filter((k, i) => keys.indexOf(k) !== i)).toEqual([]);
});
