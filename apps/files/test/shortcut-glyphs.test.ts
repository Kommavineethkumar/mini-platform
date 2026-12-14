// Files' filter hint is built by the kit, so Windows and Linux show Ctrl+P rather than a Mac-only ⌘P.
import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
import { formatShortcut } from "@mini/kit";

const source = readFileSync(new URL("../src/App.tsx", import.meta.url), "utf8");

it("formats the quick open shortcut per platform instead of hard-coding ⌘P", () => {
  expect(formatShortcut("Mod+P", "windows")).toBe("Ctrl+P");
  expect(source).toContain('formatShortcut("Mod+P")');
  expect(source).not.toContain("⌘");
});
