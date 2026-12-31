// What a letter typed in the command bar costs in the settings, and the names of every experiment with them: the words typed are
// read once, not once for each of the thousands of names, and a name that was read for one letter is not read again for the next.
import { expect, it, vi } from "vitest";

const read = vi.hoisted(() => ({ folds: 0, variants: 0 }));
vi.mock("../../state/words", async (orig) => {
  const m = await orig<typeof import("../../state/words")>();
  return { ...m, fold: (s: string) => { read.folds++; return m.fold(s); }, variantsOf: (w: string) => { read.variants++; return m.variantsOf(w); } };
});
const { listSettings } = await import("./search");
const { sectionEntries } = await import("./nav");

it("reads the words typed once a letter, and each name once", () => {
  const sections = sectionEntries({} as Parameters<typeof sectionEntries>[0]).map((s) => ({ value: s.section, label: s.label, icon: s.icon }));
  expect(listSettings(sections, "side").length).toBeGreaterThan(0);
  read.folds = read.variants = 0;
  expect(listSettings(sections, "sideb").length).toBeGreaterThan(0);
  expect(read.variants).toBeLessThan(5);
  expect(read.folds).toBeLessThan(50);
});
