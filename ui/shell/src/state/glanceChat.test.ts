import { describe, expect, it } from "vitest";
import { answerBlocks, askProblem, bytesOf, chatForGlance, closeOpenMarks, GLANCE_BUILD_MAX, GLANCE_CHAT_BYTES, GLANCE_TURN_TEXT_MAX, GLANCE_TURNS_MAX, parseAskText, type GlanceTurn } from "./glanceChat";

const turn = (i: number, text = `t${i}`): GlanceTurn => ({ id: `${i}`, who: i % 2 ? "mini" : "you", text });

describe("the words in the menu bar's box", () => {
  it("takes trimmed words that fit one message to the desktop, counted in bytes", () => {
    expect(parseAskText("  hi ")).toBe("hi");
    for (const bad of ["", "  ", 5, null, "x".repeat(6000), "த".repeat(2100)]) expect(parseAskText(bad)).toBeNull();
  });
  it("says why they cannot be sent", () => {
    expect(askProblem("", "agent")).toBeNull();
    expect(askProblem("x".repeat(GLANCE_BUILD_MAX + 1), "builder")).toContain(String(GLANCE_BUILD_MAX));
    expect(askProblem("x".repeat(GLANCE_BUILD_MAX + 1), "agent")).toBeNull();
    expect(askProblem("x".repeat(7000), "agent")).toContain("Open Mini");
  });
});

describe("the conversation as published", () => {
  it("keeps the newest turns", () => {
    const c = chatForGlance({ at: 1, turns: Array.from({ length: 20 }, (_, i) => turn(i)) });
    expect(c.turns.length).toBe(GLANCE_TURNS_MAX);
    expect(c.turns.at(-1)?.id).toBe("19");
  });
  it("stays within its bytes in any script, and always keeps the last turn", () => {
    const c = chatForGlance({ at: 1, turns: Array.from({ length: 6 }, (_, i) => turn(i, "த".repeat(GLANCE_TURN_TEXT_MAX + 50))) });
    expect(c.turns.at(-1)).toMatchObject({ id: "5", cut: true });
    expect(bytesOf(JSON.stringify(c))).toBeLessThan(GLANCE_CHAT_BYTES + 200);
  });
  it("never cuts an emoji in half", () => {
    const [t] = chatForGlance({ at: 1, turns: [turn(1, `${"a".repeat(GLANCE_TURN_TEXT_MAX - 1)}🌻🌻`)] }).turns;
    expect(encodeURIComponent(t?.text ?? "")).toContain("a%E2%80%A6"); // throws on half a character
  });
});

describe("an answer's plain shapes", () => {
  it("reads headings, lists, bold, code and links' words", () => {
    expect(answerBlocks("# Plan\nOne\ntwo\n\n- **a** and `b`\n2. see [the page](https://x.example/y)\n```\nx = 1\n```")).toEqual([
      { kind: "h", parts: [{ text: "Plan" }] },
      { kind: "p", parts: [{ text: "One two" }] },
      { kind: "li", parts: [{ text: "a", as: "b" }, { text: " and " }, { text: "b", as: "code" }] },
      { kind: "li", n: 2, parts: [{ text: "see the page" }] },
      { kind: "code", text: "x = 1" },
    ]);
  });
  it("keeps markup as words and an unclosed fence as code", () => {
    expect(answerBlocks("<img src=x>")).toEqual([{ kind: "p", parts: [{ text: "<img src=x>" }] }]);
    // Every cut of an answer that is being written reads without a mark that is still open.
    const whole = "Three things.\n\n1. **Open day:** held `until` Friday.\n2. **Print:** see [the page](https://x.example/y)";
    for (let i = 1; i <= whole.length; i++) {
      const cut = answerBlocks(closeOpenMarks(whole.slice(0, i))).flatMap((x) => ("parts" in x ? x.parts : [])).map((x) => x.text).join("|");
      expect(cut, whole.slice(0, i)).not.toMatch(/[*`[\]]|https|\(/);
    }
    expect(closeOpenMarks(whole)).toBe(whole);
    expect(closeOpenMarks("```\na = b[1")).toBe("```\na = b[1");
    expect(answerBlocks("```\nopen")).toEqual([{ kind: "code", text: "open" }]);
  });
});
