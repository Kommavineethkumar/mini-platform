import { describe, expect, it } from "vitest";
import { NOTES_MAX, beside, changeSteps, cleanStep, countSteps, keepBreaks, keyOf, onlySteps, openSteps, listLines, pastedSteps, quoteStep, rowKey, stepsOf } from "../src/steps";
import type { StepChange, StepKey } from "../src/steps";

const words = (notes: string) => stepsOf(notes).map((s) => `${"  ".repeat(s.depth)}${s.done ? "x" : "-"} ${s.text}`);
const key = (notes: string, i: number): StepKey => keyOf(notes, stepsOf(notes), i);
const tick = (notes: string, i: number, done = true, on = notes) => changeSteps(on, { kind: "tick", step: key(notes, i), done });
const move = (notes: string, from: number, to: number, on = notes) => changeSteps(on, { kind: "move", step: key(notes, from), to: key(notes, to) });
const remove = (notes: string, i: number, on = notes) => changeSteps(on, { kind: "remove", step: key(notes, i) });
const rename = (notes: string, i: number, text: string, on = notes) => changeSteps(on, { kind: "rename", step: key(notes, i), text });
const add = (notes: string, ...items: string[]) => changeSteps(notes, { kind: "add", items: items.map((text) => ({ text, done: false })) });

const NOTES = "Ship it **soon**.  \n\n## Before\n- [ ] Book the room\n- [x] Ask Zoe  \n\nSome words in between.\n\n## After\n* [ ] Send the slides\n1. [X] Thank everyone\n\n```md\n- [ ] not a step\n```\n\tlast line ";

describe("reading", () => {
  it("finds the steps in any list mark, wherever they stand, and leaves code alone", () => {
    expect(words(NOTES)).toEqual(["- Book the room", "x Ask Zoe", "- Send the slides", "x Thank everyone"]);
    expect(countSteps(NOTES)).toEqual({ done: 2, total: 4 });
    expect(countSteps("- plain\nwords [ ] here")).toBeNull();
    expect(words("+ [ ] a\n2) [x] b\n- [ ]\n- [ ] \n-[ ] no\n- [] no\n- [x](link) no\n- [ ]no\n> - [ ] quoted")).toEqual(["- a", "x b", "- ", "- "]);
  });
  it("leaves out every kind of code block, closed or not, also one inside a list", () => {
    expect(words("~~~\n- [ ] a\n```\n~~~\n- [ ] b")).toEqual(["- b"]);
    expect(words("- [ ] a\n  ```\n- [ ] in code\n  ```\n- [ ] b")).toEqual(["- a", "- b"]);
    expect(words("- [ ] a\n```\n- [ ] never closed")).toEqual(["- a"]);
    expect(words("Text\n\n    - [ ] four spaces in\n\n- [ ] a\n    - [ ] under it")).toEqual(["- a", "  - under it"]);
    expect(words("``` not `a` fence\n- [ ] a")).toEqual(["- a"]);
  });
  it("knows what stands under what, with spaces and tabs", () => {
    expect(words("- [ ] a\n  - [x] b\n\t\t- [ ] c\n  - [ ] d\n- plain\n  - [ ] e\n- [ ] f")).toEqual(["- a", "  x b", "    - c", "  - d", "- e", "- f"]);
  });
  it("reads two hundred steps and long notes at once", () => {
    const many = Array.from({ length: 200 }, (_, i) => `- [${i % 2 ? "x" : " "}] Step ${i + 1}`).join("\n");
    expect(countSteps(many)).toEqual({ done: 100, total: 200 });
    const t0 = performance.now();
    for (let i = 0; i < 20; i++) stepsOf(many);
    expect(performance.now() - t0).toBeLessThan(1000);
    expect(stepsOf(many.slice(0, NOTES_MAX))).toHaveLength(200);
  });
});

describe("changing", () => {
  it("ticks one character and keeps every other one", () => {
    const on = tick(NOTES, 0) ?? "";
    expect(on).toBe(NOTES.replace("- [ ] Book", "- [x] Book"));
    expect(tick(on, 0, false)).toBe(NOTES);
    expect(tick(NOTES, 3, false)).toBe(NOTES.replace("[X] Thank", "[ ] Thank"));
    expect(tick(NOTES, 0, false)).toBe(NOTES); // already so
    const windows = "One\r\n- [ ] a\r\n- [ ] 🎉 b\r\n\r\nEnd\r\n";
    expect(tick(windows, 1)).toBe("One\r\n- [ ] a\r\n- [x] 🎉 b\r\n\r\nEnd\r\n");
    expect(tick("- [ ]", 0)).toBe("- [x]");
  });
  it("finds its step again after others changed, and gives up when it cannot be told", () => {
    const base = "- [ ] a\n- [ ] b\n- [ ] b";
    expect(tick(base, 1, true, "New\n- [x] a\n- [ ] c\n- [ ] b\n- [ ] b")).toBe("New\n- [x] a\n- [ ] c\n- [x] b\n- [ ] b");
    expect(tick(base, 1, true, "- [ ] a\n- [ ] b")).toBeNull(); // which of the two was it?
    expect(tick(base, 0, true, "- [ ] a, renamed\n- [ ] b\n- [ ] b")).toBeNull();
    expect(tick(base, 0, true, "- [x] a\n- [ ] b\n- [ ] b")).toBe("- [x] a\n- [ ] b\n- [ ] b");
  });
  it("renames in place, one line, and an empty name changes nothing", () => {
    expect(rename(NOTES, 2, " Send  the\ndeck 🎉 ")).toBe(NOTES.replace("Send the slides", "Send the deck 🎉"));
    expect(rename(NOTES, 2, "  ")).toBe(NOTES);
    expect(rename("- [ ]\nx", 0, "Now it has words")).toBe("- [ ] Now it has words\nx");
  });
  it("adds after the last step in its own style, or at the end of the notes", () => {
    expect(add("", "a", "b")).toBe("- [ ] a\n- [ ] b");
    expect(add("Words", "a")).toBe("Words\n\n- [ ] a");
    expect(add("Words\n", "a")).toBe("Words\n\n- [ ] a");
    expect(add("Words\r\nmore", "a")).toBe("Words\r\nmore\r\n\r\n- [ ] a");
    expect(add("- [ ] a\n  - [ ] under\n  words\n\nEnd", "b")).toBe("- [ ] a\n  - [ ] under\n  words\n- [ ] b\n\nEnd");
    expect(add("1. [ ] a\n2. [x] b", "c", "d")).toBe("1. [ ] a\n2. [x] b\n3. [ ] c\n4. [ ] d");
    expect(add("  * [ ] a\r\nEnd", "b")).toBe("  * [ ] a\r\n  * [ ] b\r\nEnd");
    expect(words(add("```\nnever closed", "a") ?? "")).toEqual(["- a"]);
    expect(add("x", " \n ")).toBe("x");
  });
  it("removes a step with what stands under it, and nothing else", () => {
    expect(remove(NOTES, 0)).toBe(NOTES.replace("- [ ] Book the room\n", ""));
    expect(remove("- [ ] a\n  - [ ] b\n  words\n- [ ] c", 0)).toBe("- [ ] c");
    expect(remove("Text\r\n- [ ] a", 0)).toBe("Text");
    expect(remove("- [ ] a", 0)).toBe("");
    // ticked meanwhile is fine; something new under it is not thrown away
    expect(remove("- [ ] a\n- [ ] b", 0, "- [x] a\n- [ ] b")).toBe("- [ ] b");
    expect(remove("- [ ] a\n- [ ] b", 0, "- [ ] a\n  - [ ] new\n- [ ] b")).toBeNull();
  });
  it("moves among the steps beside it, and the words between them stay put", () => {
    expect(move(NOTES, 0, 1)).toBe(NOTES.replace("- [ ] Book the room\n- [x] Ask Zoe  \n", "- [x] Ask Zoe  \n- [ ] Book the room\n"));
    expect(words(move(NOTES, 0, 2) ?? "")).toEqual(["x Ask Zoe", "- Send the slides", "- Book the room", "x Thank everyone"]);
    expect((move(NOTES, 0, 2) ?? "").split("\n").filter((l) => !/\[.\]/.test(l))).toEqual(NOTES.split("\n").filter((l) => !/\[.\]/.test(l)));
    expect(move("- [ ] a\n  - [ ] under a\n- [ ] b", 0, 2)).toBe("- [ ] b\n- [ ] a\n  - [ ] under a");
    expect(move("- [ ] a\n  - [ ] under a\n- [ ] b", 1, 2)).toBeNull();
    expect(move("1. [ ] a\r\n2. [ ] b\r\n3. [ ] c", 2, 0)).toBe("1. [ ] c\r\n2. [ ] a\r\n3. [ ] b");
    expect(move("- One\n  - [ ] a\n    - [ ] a1\n- [ ] b", 0, 2)).toBe("- One\n  - [ ] b\n- [ ] a\n  - [ ] a1");
    expect(beside(stepsOf("- [ ] a\n  - [ ] under a\n- [ ] b"), 0)).toEqual({ up: -1, down: 2 });
    expect(beside(stepsOf("- [ ] a\n  - [ ] under a\n- [ ] b"), 1)).toEqual({ up: -1, down: -1 });
  });
  it("turns a plain list into steps, and leaves the rest and code as they are", () => {
    const list = "To do:\n- milk\n- [link](x)\n1. eggs\n   ```\n   - code\n   ```\n---\n☑ bread\n[ ] tea";
    expect(listLines(list)).toBe(5);
    expect(changeSteps(list, { kind: "turn" })).toBe("To do:\n- [ ] milk\n- [ ] [link](x)\n1. [ ] eggs\n   ```\n   - code\n   ```\n---\n- [x] bread\n- [ ] tea");
    expect([listLines("- one"), listLines("- a\n- [ ] b\n- c"), listLines("a - b\nc"), listLines("")]).toEqual([0, 0, 0, 0]);
    expect(changeSteps("- a\n- [ ] b", { kind: "turn" })).toBeNull();
  });
});

describe("undo", () => {
  const both = (was: string, change: StepChange) => { const made = changeSteps(was, change); if (made === null) throw new Error("not made"); return { was, made }; };
  it("goes back to exactly what was there", () => {
    for (const change of [{ kind: "remove", step: key(NOTES, 1) }, { kind: "move", step: key(NOTES, 0), to: key(NOTES, 3) }, { kind: "add", items: [{ text: "x", done: false }] }, { kind: "rename", step: key(NOTES, 0), text: "y" }] satisfies StepChange[]) {
      const { was, made } = both(NOTES, change);
      expect(changeSteps(made, { kind: "undo", was, made })).toBe(NOTES);
    }
  });
  it("puts it back beside what someone wrote since, and gives up when its place is gone", () => {
    const gone = both("- [ ] a\n- [ ] b\n- [ ] c", { kind: "remove", step: key("- [ ] a\n- [ ] b\n- [ ] c", 1) });
    expect(changeSteps("New\n- [ ] a\n- [ ] c\n- [ ] d", { kind: "undo", ...gone })).toBe("New\n- [ ] a\n- [ ] b\n- [ ] c\n- [ ] d");
    expect(changeSteps("- [x] a\n- [ ] c", { kind: "undo", ...gone })).toBe("- [x] a\n- [ ] b\n- [ ] c");
    expect(changeSteps("Rewritten", { kind: "undo", ...gone })).toBeNull();
    expect(changeSteps("- [ ] a\n- [ ] b", { kind: "undo", ...both("", { kind: "add", items: [{ text: "a", done: false }] }) })).toBe("- [ ] b");
  });
});

it("reads pasted lines as steps, without their marks", () => {
  expect(pastedSteps("Shopping\r\n- milk\n  2. eggs\n\n[x] tea\n☑ bread\n• 🍞 rolls\n- [ ] jam\n3 apples")).toEqual([
    ["Shopping", false], ["milk", false], ["eggs", false], ["tea", true], ["bread", true], ["🍞 rolls", false], ["jam", false], ["3 apples", false]].map(([text, done]) => ({ text, done })));
  expect(pastedSteps(Array.from({ length: 300 }, (_, i) => `s${i}`).join("\n"))).toHaveLength(200);
});

it("knows notes that are nothing but steps", () => {
  expect(["- [ ] a\r\n\r\n  - [x] b\n", "- [ ] a\nWords", "- [ ] a\n  more on a", "- a", "", "```\n- [ ] a\n```"].map(onlySteps)).toEqual([true, false, false, false, false, false]);
});

it("opens every step again for a copy, and changes nothing else", () => {
  expect(openSteps("For the open day.\r\n\n- [ ] Book the hall\n* [x] Ask Priya\n  1. [X] twice [x]\n- not a step\n```\n- [x] in code\n```\nThe end")).toBe("For the open day.\r\n\n- [ ] Book the hall\n* [ ] Ask Priya\n  1. [ ] twice [x]\n- not a step\n```\n- [x] in code\n```\nThe end");
});

it("keeps rows, breaks and names steady", () => {
  const s = stepsOf("- [ ] a\n- [ ] b\n- [x] a");
  expect(s.map((_, i) => rowKey(s, i))).toEqual(["a\n0", "b\n0", "a\n1"]);
  expect([keepBreaks("a\r\nb", "a\nb\nc"), keepBreaks("a\r\nb\nc", "x\ny"), keepBreaks("a", "x\ny")]).toEqual(["a\r\nb\r\nc", "x\ny", "x\ny"]);
  expect([quoteStep(""), quoteStep("a"), quoteStep("😀".repeat(60)).includes("�")]).toEqual(["the empty step", "“a”", false]);
  expect(cleanStep(" a\tb\u2028c ")).toBe("a b c");
});
