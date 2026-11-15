import { describe, expect, it } from "vitest";
import { EditorState } from "@codemirror/state";
import { ASK_KINDS, MAX_ASK_CHARS, askIntent, askPrompt, fenced, lineRange, locationOf, selectionOf, type CodeSelection } from "../src/ask";

const sel: CodeSelection = { path: "src/a.ts", startLine: 12, endLine: 18, code: "const a = 1;\nreturn a;\n", lang: "ts" };

describe("formatting", () => {
  it("names a line or a line span", () => {
    expect(lineRange(4, 4)).toBe("line 4");
    expect(lineRange(4, 9)).toBe("lines 4–9");
    expect(locationOf(sel)).toBe("src/a.ts:12–18");
    expect(locationOf({ ...sel, endLine: 12 })).toBe("src/a.ts:12");
  });

  it("fences code with a fence longer than any backtick run inside", () => {
    expect(fenced("a\n", "ts")).toBe("```ts\na\n```");
    expect(fenced("x = `y`")).toBe("```\nx = `y`\n```");
    expect(fenced("```js\ncode\n```", "md")).toBe("````md\n```js\ncode\n```\n````");
  });
});

describe("askPrompt", () => {
  it("gives the path, the line span and the fenced code for each kind", () => {
    for (const { kind } of ASK_KINDS) {
      const p = askPrompt(kind, sel);
      expect(p).toContain("lines 12–18 of `src/a.ts`");
      expect(p.endsWith("```ts\nconst a = 1;\nreturn a;\n```")).toBe(true);
    }
    expect(askPrompt("explain", sel)).toMatch(/^Explain /);
    expect(askPrompt("review", sel)).toMatch(/^Review .*Do not change the file\./);
    expect(askPrompt("fix", sel)).toMatch(/^Fix the problems in /);
  });

  it("cuts a very long selection and says so", () => {
    const p = askPrompt("explain", { ...sel, code: "x".repeat(MAX_ASK_CHARS + 500) });
    expect(p).toContain("only its first 40,000 characters are shown");
    expect(p.length).toBeLessThan(MAX_ASK_CHARS + 400);
  });
});

describe("askIntent", () => {
  it("builds the ask.agent intent with the code as an attachment", () => {
    expect(askIntent("review", sel)).toEqual({
      intent: "ask.agent",
      data: {
        prompt: "Review lines 12–18 of `src/a.ts`. Point out bugs, unsafe or unclear code and missed edge cases, most serious first, and say how to fix each. Do not change the file.",
        attachments: [{ kind: "file", title: "src/a.ts:12–18", text: "```ts\nconst a = 1;\nreturn a;\n```" }],
      },
    });
  });

  it("notes a cut selection in the prompt", () => {
    const i = askIntent("fix", { ...sel, code: "y".repeat(MAX_ASK_CHARS + 1) });
    expect(i.data.prompt).toContain("Only the first 40,000 characters");
    expect(i.data.attachments[0]!.text.length).toBe(MAX_ASK_CHARS + "```ts\n\n```".length);
  });
});

describe("selectionOf", () => {
  const doc = "one\ntwo\nthree\n\nfive";
  const state = (anchor: number, head = anchor) => EditorState.create({ doc, selection: { anchor, head } });

  it("returns the selected text with its line span", () => {
    expect(selectionOf(state(5, 11), "f.ts", "ts")).toEqual({ path: "f.ts", startLine: 2, endLine: 3, code: "wo\nthr", lang: "ts" });
    expect(selectionOf(state(11, 5), "f.ts")).toEqual({ path: "f.ts", startLine: 2, endLine: 3, code: "wo\nthr" });
  });

  it("does not count the next line when the selection ends at its start", () => {
    expect(selectionOf(state(4, 8), "f.ts")).toEqual({ path: "f.ts", startLine: 2, endLine: 2, code: "two\n" });
  });

  it("uses the cursor's line when nothing is selected", () => {
    expect(selectionOf(state(9), "f.ts")).toEqual({ path: "f.ts", startLine: 3, endLine: 3, code: "three" });
  });

  it("returns null for an empty line or a whitespace-only selection", () => {
    expect(selectionOf(state(14), "f.ts")).toBeNull();
    expect(selectionOf(state(13, 15), "f.ts")).toBeNull();
  });
});
