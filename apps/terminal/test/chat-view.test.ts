// What it can touch: how the Chat view reads an agent CLI's scrollback (chatView.ts `parseTranscript`) and what a composer
// message becomes on its way to the pty (`composeInput`). Pure text in, plain values out.
import { describe, expect, it } from "vitest";
import { CHAT_MAX_ITEMS, composeInput, parseTranscript } from "../src/chat-view";

describe("parseTranscript", () => {
  it("reads a user prompt and the reply", () => {
    expect(parseTranscript("> hello there\n\n⏺ Hi! How can I help?\n")).toEqual([
      { kind: "user", text: "hello there", detail: "" },
      { kind: "assistant", text: "Hi! How can I help?", detail: "" },
    ]);
  });

  it("keeps paragraphs, lists and code indent in a multi-line reply", () => {
    const items = parseTranscript("⏺ First paragraph\n  wraps here.\n\n  - one\n  - two\n\n\n\n\n      code();\n");
    expect(items).toEqual([{ kind: "assistant", text: "First paragraph\nwraps here.\n\n- one\n- two\n\n    code();", detail: "" }]);
  });

  it("joins a multi-line user prompt", () => {
    expect(parseTranscript("❯ fix the bug\n  in src/a.ts\n")).toEqual([{ kind: "user", text: "fix the bug\nin src/a.ts", detail: "" }]);
  });

  it("reads a tool call with its output and continuation", () => {
    const items = parseTranscript("⏺ Bash(npm test)\n  ⎿  Running 3 tests\n     all passed\n       nested\n\n⏺ Done.\n");
    expect(items).toEqual([
      { kind: "tool", text: "Bash(npm test)", detail: "Running 3 tests\nall passed\n  nested" },
      { kind: "assistant", text: "Done.", detail: "" },
    ]);
  });

  it("strips the expand hint from tool output and calls a bare word a reply", () => {
    const items = parseTranscript("⏺ Read(src/a.ts)\n  ⎿  Read 20 lines (ctrl+o to expand)\n⏺ Read 3 files\n");
    expect(items).toEqual([
      { kind: "tool", text: "Read(src/a.ts)", detail: "Read 20 lines" },
      { kind: "assistant", text: "Read 3 files", detail: "" },
    ]);
  });

  it("turns output with no tool before it into a note", () => {
    expect(parseTranscript("> do it\n  ⎿  Interrupted by user\n")).toEqual([
      { kind: "user", text: "do it", detail: "" },
      { kind: "note", text: "Interrupted by user", detail: "" },
    ]);
  });

  it("drops the empty boxed input and reads a boxed prompt", () => {
    const empty = "⏺ Ready.\n\n╭──────────────╮\n│ >            │\n╰──────────────╯\n";
    expect(parseTranscript(empty)).toEqual([{ kind: "assistant", text: "Ready.", detail: "" }]);
    expect(parseTranscript("╭────────╮\n│ > hi   │\n╰────────╯\n")).toEqual([{ kind: "user", text: "hi", detail: "" }]);
  });

  it("drops spinner, status and hint lines", () => {
    const text = [
      "⏺ Working on it.",
      "",
      "✻ Thinking… (esc to interrupt)",
      "· Brewing… (12s · ↑ 1.2k tokens)",
      "────────────────",
      "> ",
      "────────────────",
      "  ? for shortcuts",
      "  ⏵⏵ bypass permissions on (shift+tab to cycle)",
      "  auto-accept edits on",
    ].join("\n");
    expect(parseTranscript(text)).toEqual([{ kind: "assistant", text: "Working on it.", detail: "" }]);
  });

  it("ignores the shell prompt, command and welcome banner before the first marker", () => {
    const text = [
      "user@host:~/proj$ claude",
      "╭───────────────────────────╮",
      "│ ✻ Welcome to Claude Code! │",
      "│                           │",
      "│   /help for help          │",
      "│   cwd: /home/user/proj    │",
      "╰───────────────────────────╯",
      "",
      "> hi",
      "● Hello.",
    ].join("\n");
    expect(parseTranscript(text)).toEqual([
      { kind: "user", text: "hi", detail: "" },
      { kind: "assistant", text: "Hello.", detail: "" },
    ]);
  });

  it("accepts the ● marker for tools too, and Windows line ends", () => {
    expect(parseTranscript("● Update(src/a.ts)\r\n  ⎿  Updated 2 lines\r\n")).toEqual([{ kind: "tool", text: "Update(src/a.ts)", detail: "Updated 2 lines" }]);
  });

  it("keeps only the last items and never throws on odd input", () => {
    const many = Array.from({ length: CHAT_MAX_ITEMS + 5 }, (_, i) => `> q${i}`).join("\n");
    const items = parseTranscript(many);
    expect(items).toHaveLength(CHAT_MAX_ITEMS);
    expect(items[0]?.text).toBe("q5");
    expect(parseTranscript("")).toEqual([]);
    expect(parseTranscript(undefined as unknown as string)).toEqual([]);
    expect(parseTranscript("⎿\n│\n>\n⏺\n")).toEqual([]);
  });
});

describe("composeInput", () => {
  it("sends one line, then Enter on its own", () => {
    expect(composeInput("hello  \n")).toEqual(["hello", "\r"]);
  });

  it("sends many lines as a bracketed paste, then Enter on its own", () => {
    expect(composeInput("a\r\nb\n")).toEqual(["\x1b[200~a\nb\x1b[201~", "\r"]);
  });

  it("sends nothing for blank text", () => {
    expect(composeInput("")).toEqual([]);
    expect(composeInput("  \n\t ")).toEqual([]);
  });
});
