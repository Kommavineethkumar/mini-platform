// What it can touch: nothing. chatTranscript.ts is pure: it turns the tail of Claude Code's conversation file into chat items.
import { describe, expect, it } from "vitest";
import { parseClaudeJsonl } from "../src/chatTranscript";
import { CHAT_MAX_ITEMS } from "../src/chat-view";

const user = (content: unknown, extra: object = {}) => JSON.stringify({ type: "user", message: { role: "user", content }, ...extra });
const assistant = (content: unknown, extra: object = {}) => JSON.stringify({ type: "assistant", message: { role: "assistant", content }, ...extra });
const jsonl = (...lines: string[]) => lines.join("\n") + "\n";

describe("which lines count", () => {
  it("skips a first line cut off mid-way and other lines that are not JSON", () => {
    const cut = assistant([{ type: "text", text: "lost" }]).slice(40);
    expect(parseClaudeJsonl(jsonl(cut, user("hello"), "not json", assistant([{ type: "text", text: "hi" }])))).toEqual([
      { kind: "user", text: "hello", detail: "" },
      { kind: "assistant", text: "hi", detail: "" },
    ]);
  });

  it("skips side conversations, meta turns and other entry types", () => {
    const out = parseClaudeJsonl(
      jsonl(
        user("from a subagent", { isSidechain: true }),
        assistant([{ type: "text", text: "subagent reply" }], { isSidechain: true }),
        user("meta", { isMeta: true }),
        JSON.stringify({ type: "summary", summary: "Earlier work" }),
        JSON.stringify({ type: "system", content: "hook ran" }),
        JSON.stringify({ type: "file-history-snapshot", snapshot: {} }),
        JSON.stringify({ type: "user" }),
        JSON.stringify({ type: "user", message: "odd" }),
        user("real"),
      ),
    );
    expect(out).toEqual([{ kind: "user", text: "real", detail: "" }]);
  });

  it("never throws on odd input", () => {
    expect(parseClaudeJsonl("")).toEqual([]);
    expect(parseClaudeJsonl(undefined as unknown as string)).toEqual([]);
    expect(parseClaudeJsonl(jsonl("null", "[]", "3", user(7), user([null, 3, { type: "text" }]), assistant({ odd: true })))).toEqual([]);
  });

  it("keeps only the newest items", () => {
    const many = Array.from({ length: CHAT_MAX_ITEMS + 5 }, (_, i) => user(`m${i}`));
    const out = parseClaudeJsonl(jsonl(...many));
    expect(out).toHaveLength(CHAT_MAX_ITEMS);
    expect(out[0]!.text).toBe("m5");
    expect(out.at(-1)!.text).toBe(`m${CHAT_MAX_ITEMS + 4}`);
  });
});

describe("what the person said", () => {
  it("reads string content and text blocks, trimmed, and drops empty ones", () => {
    expect(parseClaudeJsonl(jsonl(user("  fix the test \n"), user([{ type: "text", text: "and the docs" }]), user("   ")))).toEqual([
      { kind: "user", text: "fix the test", detail: "" },
      { kind: "user", text: "and the docs", detail: "" },
    ]);
  });

  it("skips harness chatter", () => {
    const chatter = [
      "<command-name>/clear</command-name>",
      "<local-command-stdout>done</local-command-stdout>",
      "<local-command-caveat>Caveat: ignore</local-command-caveat>",
      "<system-reminder>never closed",
      "<bash-input>ls</bash-input>",
      "<bash-stdout>a.txt</bash-stdout>",
      "<task-notification>finished</task-notification>",
    ];
    expect(parseClaudeJsonl(jsonl(...chatter.map((c) => user(c)), user([{ type: "text", text: chatter[0] }])))).toEqual([]);
  });

  it("turns an interrupted request into a note", () => {
    expect(parseClaudeJsonl(jsonl(user([{ type: "text", text: "[Request interrupted by user]" }]), user("[Request interrupted by user for tool use]")))).toEqual([
      { kind: "note", text: "Stopped", detail: "" },
      { kind: "note", text: "Stopped", detail: "" },
    ]);
  });

  it("strips system reminders from inside other text", () => {
    const out = parseClaudeJsonl(jsonl(user("run it\n<system-reminder>\nbe careful\n</system-reminder>\nplease"), user("<system-reminder>only this</system-reminder>")));
    expect(out).toEqual([{ kind: "user", text: "run it\n\nplease", detail: "" }]);
  });
});

describe("what the agent said and did", () => {
  it("joins the text blocks of one entry with a blank line and skips thinking", () => {
    const out = parseClaudeJsonl(
      jsonl(assistant([{ type: "thinking", thinking: "hmm" }, { type: "text", text: "One." }, { type: "text", text: "Two.\n" }]), assistant([{ type: "text", text: "Three." }])),
    );
    expect(out).toEqual([
      { kind: "assistant", text: "One.\n\nTwo.", detail: "" },
      { kind: "assistant", text: "Three.", detail: "" },
    ]);
  });

  it("pairs a tool call with its result", () => {
    const out = parseClaudeJsonl(
      jsonl(
        assistant([{ type: "text", text: "Running the tests." }, { type: "tool_use", id: "t1", name: "Bash", input: { command: "npm test", description: "Run tests" } }]),
        user([{ type: "tool_result", tool_use_id: "t1", content: "12 passed\n" }]),
        assistant([{ type: "text", text: "All green." }]),
      ),
    );
    expect(out).toEqual([
      { kind: "assistant", text: "Running the tests.", detail: "" },
      { kind: "tool", text: "Bash(npm test)", detail: "12 passed" },
      { kind: "assistant", text: "All green.", detail: "" },
    ]);
  });

  it("labels each tool by its most telling field", () => {
    const label = (name: string, input: unknown) => parseClaudeJsonl(jsonl(assistant([{ type: "tool_use", id: "x", name, input }])))[0]!.text;
    expect(label("Read", { limit: "5", file_path: "/work/a.ts" })).toBe("Read(/work/a.ts)");
    expect(label("Edit", { file_path: "/work/b.ts", old_string: "a", new_string: "b" })).toBe("Edit(/work/b.ts)");
    expect(label("Grep", { path: "src", pattern: "TODO" })).toBe("Grep(TODO)");
    expect(label("Glob", { pattern: "**/*.ts" })).toBe("Glob(**/*.ts)");
    expect(label("WebFetch", { prompt: "summarise", url: "https://example.com" })).toBe("WebFetch(https://example.com)");
    expect(label("WebSearch", { query: "vitest docs" })).toBe("WebSearch(vitest docs)");
    expect(label("Task", { prompt: "long prompt", description: "Find the bug" })).toBe("Task(Find the bug)");
    expect(label("Agent", { prompt: "long prompt", description: "Review" })).toBe("Agent(Review)");
    expect(label("Skill", { args: "x", skill: "simple-ui" })).toBe("Skill(simple-ui)");
    expect(label("mcp__notes__add", { count: 2, title: "Shopping" })).toBe("mcp__notes__add(Shopping)");
    expect(label("TodoWrite", { todos: [] })).toBe("TodoWrite");
    expect(label("ExitPlanMode", undefined)).toBe("ExitPlanMode");
    expect(label("Bash", { command: "echo a \\\n   && echo b" })).toBe("Bash(echo a \\ && echo b)");
  });

  it("caps a long label at 160 characters", () => {
    const text = parseClaudeJsonl(jsonl(assistant([{ type: "tool_use", id: "x", name: "Bash", input: { command: "x".repeat(500) } }])))[0]!.text;
    expect(text).toHaveLength(160);
    expect(text.endsWith("…")).toBe(true);
  });

  it("reads block results, marks pictures, and prefixes errors once", () => {
    const out = parseClaudeJsonl(
      jsonl(
        assistant([
          { type: "tool_use", id: "a", name: "Read", input: { file_path: "shot.png" } },
          { type: "tool_use", id: "b", name: "Bash", input: { command: "false" } },
          { type: "tool_use", id: "c", name: "Bash", input: { command: "nope" } },
        ]),
        user([
          { type: "tool_result", tool_use_id: "a", content: [{ type: "text", text: "A screenshot" }, { type: "image", source: {} }] },
          { type: "tool_result", tool_use_id: "b", content: "Exit code 1", is_error: true },
          { type: "tool_result", tool_use_id: "c", content: "Error: command not found", is_error: true },
        ]),
      ),
    );
    expect(out.map((i) => i.detail)).toEqual(["A screenshot\n[image]", "Error: Exit code 1", "Error: command not found"]);
  });

  it("caps a long result and says where the rest is", () => {
    const out = parseClaudeJsonl(jsonl(assistant([{ type: "tool_use", id: "a", name: "Bash", input: { command: "yes" } }]), user([{ type: "tool_result", tool_use_id: "a", content: "y".repeat(9000) }])));
    expect(out[0]!.detail).toBe("y".repeat(4000) + "\n… (more in the terminal)");
  });

  it("drops a result whose tool call is not in the tail", () => {
    expect(parseClaudeJsonl(jsonl(user([{ type: "tool_result", tool_use_id: "gone", content: "late output" }]), user("next")))).toEqual([{ kind: "user", text: "next", detail: "" }]);
  });
});
