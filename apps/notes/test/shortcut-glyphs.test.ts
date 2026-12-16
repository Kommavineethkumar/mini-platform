// Notes' New note hint is built by the kit, so Windows and Linux show Ctrl+N rather than a Mac-only ⌘N.
import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
import { formatShortcut } from "@mini/kit";

const source = readFileSync(new URL("../src/ui/NoteEditor.tsx", import.meta.url), "utf8");

it("formats the New note shortcut per platform instead of hard-coding ⌘N", () => {
  expect(formatShortcut("Mod+N", "windows")).toBe("Ctrl+N");
  expect(source).toContain('formatShortcut("Mod+N")');
  expect(source).not.toContain("⌘");
});
