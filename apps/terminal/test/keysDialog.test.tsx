// @vitest-environment happy-dom
// Keyboard shortcuts in More: the keys that work now, by the words a person would type.
import { expect, it, vi } from "vitest";
vi.mock("@mini/sdk", () => ({ mini: { ui: { openView: () => {} } } }));
import { findsKey } from "@mini/kit/src/keyList";
import { terminalKeys } from "../src/KeysDialog";
import { shortcutFor } from "../src/keys";

const all = (on = false) => terminalKeys("linux", () => on).flatMap(([, rows]) => rows);
it("has a key for every row, and says which wait for a switch", () => {
  for (const r of all()) expect(r.keys[0], r.does).toMatch(/^Ctrl\+/);
  expect(all().filter((r) => r.off).map((r) => r.off)).toEqual(["Run a project's scripts", "Commands in this session", "Say what you want done"]);
  expect(all(true).some((r) => r.off)).toBe(false);
});
it.each([["rerun", "Run the last command again"], ["run tests", "Run a script of this project"], ["undo commit", "Say what you want done"], ["failed", "Ask the Agent about the last command, or what you selected"], ["ctrl+shift+f", "Find"]])("finds %s", (words, does) => {
  expect(all().filter((r) => findsKey(r, words)).map((r) => r.does)).toContain(does);
});
it("the key it names is the key it takes", () => {
  const e = { key: "y", ctrlKey: true, shiftKey: true, altKey: false, metaKey: false };
  expect(shortcutFor(e, "linux", false)).toBe("runAgain");
});
