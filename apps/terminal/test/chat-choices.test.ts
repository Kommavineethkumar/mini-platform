// What it can touch: nothing. chatChoices.ts is pure: it finds the numbered question an agent CLI drew on the screen.
import { describe, expect, it } from "vitest";
import { choiceQuestion, parseChoices } from "../src/chatChoices";

const PLAIN = [
  "● Bash(npm test)",
  "",
  " Do you want to proceed?",
  " ❯ 1. Yes",
  "   2. Yes, and don't ask again for npm test commands in /work/app",
  "   3. No, and tell Claude what to do differently (esc)",
].join("\n");

describe("parseChoices", () => {
  it("reads a plain question", () => {
    expect(parseChoices(PLAIN)).toEqual([
      { key: "1", label: "Yes", selected: true },
      { key: "2", label: "Yes, and don't ask again for npm test commands in /work/app", selected: false },
      { key: "3", label: "No, and tell Claude what to do differently", selected: false },
    ]);
    expect(choiceQuestion(PLAIN)).toBe("Do you want to proceed?");
  });

  it("reads a question drawn in a box", () => {
    const boxed = [
      "╭──────────────────────────────────────────╮",
      "│ Edit file                                │",
      "│ ╭──────────────────────────────────────╮ │",
      "│ │ src/app.ts                           │ │",
      "│ ╰──────────────────────────────────────╯ │",
      "│ Do you want to make this edit to app.ts? │",
      "│ ❯ 1. Yes                                 │",
      "│   2. Yes, allow all edits (shift+tab)    │",
      "│   3. No (esc)                            │",
      "╰──────────────────────────────────────────╯",
    ].join("\r\n");
    expect(parseChoices(boxed)).toEqual([
      { key: "1", label: "Yes", selected: true },
      { key: "2", label: "Yes, allow all edits", selected: false },
      { key: "3", label: "No", selected: false },
    ]);
    expect(choiceQuestion(boxed)).toBe("Do you want to make this edit to app.ts?");
  });

  it("joins a wrapped label, inside the run and under the last option", () => {
    const wrapped = [
      " Do you want to proceed?",
      "   1. Yes",
      "   2. Yes, and don't ask again for npm test commands in",
      "   /work/app",
      "",
      " ❯ 3. No, and tell Claude what to do",
      "      differently (esc)",
      "",
      " Esc to cancel",
    ].join("\n");
    expect(parseChoices(wrapped)).toEqual([
      { key: "1", label: "Yes", selected: false },
      { key: "2", label: "Yes, and don't ask again for npm test commands in /work/app", selected: false },
      { key: "3", label: "No, and tell Claude what to do differently", selected: true },
    ]);
  });

  it("does not take a footer for part of the last label", () => {
    const out = parseChoices(" Pick one\n ❯ 1. Yes\n   2. No\n Enter to select · Esc to cancel\n");
    expect(out.map((c) => c.label)).toEqual(["Yes", "No"]);
  });

  it("sees the pointer on option 2, whatever mark draws it", () => {
    for (const mark of ["❯", ">", "›", "▶"]) {
      const out = parseChoices(` Continue?\n   1) Yes\n ${mark} 2) No\n`);
      expect(out.map((c) => c.selected)).toEqual([false, true]);
      expect(out.map((c) => c.key)).toEqual(["1", "2"]);
    }
  });

  it("takes the last run when the screen has more than one", () => {
    const screen = ["Steps:", "1. Install", "2. Build", "3. Ship", "", "Ready?", "❯ 1. Go", "  2. Wait"].join("\n");
    expect(parseChoices(screen).map((c) => c.label)).toEqual(["Go", "Wait"]);
    expect(choiceQuestion(screen)).toBe("Ready?");
  });

  it("ignores a numbered list far up the screen", () => {
    const far = ["Plan:", "1. Install", "2. Build", ...Array.from({ length: 30 }, (_, i) => `output line ${i}`)].join("\n");
    expect(parseChoices(far)).toEqual([]);
    expect(choiceQuestion(far)).toBeNull();
    // empty rows under the question are not distance
    expect(parseChoices(PLAIN + "\n".repeat(30))).toHaveLength(3);
  });

  it("ignores a single option, a list that does not start at 1, and a list that skips", () => {
    expect(parseChoices(" Note\n ❯ 1. Only one\n")).toEqual([]);
    expect(choiceQuestion(" Note\n ❯ 1. Only one\n")).toBeNull();
    expect(parseChoices(" 2. Two\n 3. Three\n")).toEqual([]);
    expect(parseChoices(" 1. One\n 3. Three\n")).toEqual([]);
    expect(parseChoices(" 1. One\n\n\n 2. Two\n")).toEqual([]);
  });

  it("caps a long label and never throws", () => {
    const out = parseChoices(` Q\n 1. ${"word ".repeat(60)}\n 2. No\n`);
    expect(out[0]!.label).toHaveLength(120);
    expect(out[0]!.label.endsWith("…")).toBe(true);
    expect(parseChoices("")).toEqual([]);
    expect(parseChoices(undefined as unknown as string)).toEqual([]);
    expect(choiceQuestion(undefined as unknown as string)).toBeNull();
  });

  it("has no question when nothing with words sits above the options", () => {
    expect(choiceQuestion("╭────╮\n│ 1. Yes │\n│ 2. No │\n╰────╯")).toBeNull();
  });
});
