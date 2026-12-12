// The chat view's rules (agentChat.ts): how an agent's changing state becomes turns, and what the terminal printed
// becomes a reply.
import { describe, expect, it } from "vitest";
import { parseAgent, type AgentInfo } from "../src/agents";
import { CHAT_TURNS_MAX, NO_CHAT, TOOLS_SHOWN, agoText, chatInTurn, chatNote, chatReply, chatStep, chatTranscript, cleanReply, handoffIntent, inline, isEdit, paragraphs, replyBlocks, stepText, toolDelta, toolsHeading, toolsTotal, turnNote, type ChatLog, type ToolBlock } from "../src/agentChat";

const agent = (extra: Record<string, unknown> = {}): AgentInfo => {
  const a = parseAgent({ id: "claude", label: "Claude Code", status: "working", rich: true, since: 1, ...extra });
  if (!a) throw new Error("no agent");
  return a;
};
const first = (log: ChatLog) => { const t = log.turns[0]; if (!t) throw new Error("no turn"); return t; };
const run = (log: ChatLog, ...states: (Record<string, unknown> | null)[]) => states.reduce<ChatLog>((l, s) => chatStep(l, s ? agent(s) : null).log, log);

describe("turns", () => {
  it("an agent first met at rest starts nothing", () => {
    const r = chatStep(NO_CHAT, agent({ status: "done" }));
    expect(r.log.turns).toEqual([]);
    expect(r.started).toBe(false);
  });

  it("going to work starts a turn with the bar's message, and finishing ends it", () => {
    const noted = chatNote(run(NO_CHAT, { status: "done", since: 1 }), "  fix\nit ");
    expect(noted.pending).toBe("fix it");
    const a = chatStep(noted, agent({ since: 5, tool: "Bash" }));
    expect(a.started).toBe(true);
    expect(a.log.pending).toBeNull();
    expect(a.log.turns).toMatchObject([{ key: 5, you: "fix it", state: "working", steps: [{ kind: "tool", text: "Bash" }] }]);
    const b = chatStep(a.log, agent({ status: "done", since: 9 }));
    expect(b.ended).toBe(5);
    expect(b.log.turns[0]?.state).toBe("done");
  });

  it("uses the title the agent reports, but not one left over from the turn before", () => {
    const stale = run(NO_CHAT, { status: "done", since: 1, title: "old" }, { since: 2, title: "old" });
    expect(stale.turns[0]?.you).toBeNull();
    const second = run(NO_CHAT, { status: "done", since: 1, title: "old" }, { since: 2, title: "new" });
    expect(second.turns[0]?.you).toBe("new");
    // A title that arrives after the turn began still names it.
    const late = run(NO_CHAT, { status: "done", since: 1 }, { since: 2 }, { since: 2, tool: "Read", title: "late" });
    expect(late.turns[0]?.you).toBe("late");
  });

  it("collects each tool once in a row, and what the agent asked", () => {
    const log = run(NO_CHAT, { status: "done", since: 1 }, { since: 2, tool: "Bash" }, { since: 2, tool: "Bash" }, { since: 2, tool: "Edit" },
      { status: "waiting", reason: "permission", since: 3, tool: "Edit", detail: "a.ts" }, { since: 4, tool: "Edit" }, { status: "waiting", reason: "question", since: 5, detail: "Which one?" });
    expect(log.turns).toHaveLength(1);
    expect(log.turns[0]?.steps.map(stepText)).toEqual(["Used Bash", "Used Edit", "Asked permission for Edit: a.ts", "Used Edit", "Asked: Which one?"]);
    expect(log.turns[0]?.state).toBe("waiting");
  });

  it("a message sent while the agent works joins the running turn", () => {
    const working = run(NO_CHAT, { status: "done", since: 1 }, { since: 2 });
    expect(chatInTurn(working)).toBe(true);
    const noted = chatNote(working, "also update the docs");
    expect(noted.pending).toBeNull();
    expect(noted.turns[0]?.steps.map(stepText)).toEqual(["You added: also update the docs"]);
    expect(chatInTurn(run(working, { status: "done", since: 3 }))).toBe(false);
  });

  it("the agent leaving closes a running turn as stopped, and a failure keeps its reason", () => {
    const gone = chatStep(run(NO_CHAT, { status: "done", since: 1 }, { since: 2 }), null);
    expect(gone.ended).toBe(2);
    expect(gone.log.turns[0]?.state).toBe("cancelled");
    expect(gone.log.last).toBeNull();
    const failed = run(NO_CHAT, { status: "done", since: 1 }, { since: 2 }, { status: "failed", since: 3, error: "rate limited" });
    expect(turnNote(first(failed), "Claude Code")).toBe("Failed: rate limited");
  });

  it("keeps only the newest turns", () => {
    let log = run(NO_CHAT, { status: "done", since: 1 });
    for (let i = 0; i < CHAT_TURNS_MAX + 5; i++) log = run(log, { since: 10 + i * 2 }, { status: "done", since: 11 + i * 2 });
    expect(log.turns).toHaveLength(CHAT_TURNS_MAX);
    expect(log.turns.at(-1)?.key).toBe(10 + (CHAT_TURNS_MAX + 4) * 2);
  });
});

describe("the reply", () => {
  it("drops the frame of the agent's input box and folds blank runs", () => {
    expect(cleanReply("Done.\r\n\n\n\n╭────────╮\n│ > next  │\n╰────────╯\n   \n")).toBe("Done.\n\n> next");
    expect(cleanReply("  indented code stays\n| a pipe stays |")).toBe("  indented code stays\n| a pipe stays |");
    expect(cleanReply("\n \n")).toBe("");
  });

  it("is attached once, to the turn that ended", () => {
    const log = run(NO_CHAT, { status: "done", since: 1 }, { since: 2 }, { status: "done", since: 3 });
    const withReply = chatReply(log, 2, "All good.");
    expect(withReply.turns[0]?.reply).toBe("All good.");
    expect(chatReply(withReply, 2, "something later")).toBe(withReply);
    expect(chatReply(log, 99, "no such turn")).toBe(log);
    expect(chatReply(log, 2, "  \n")).toBe(log);
    expect(turnNote(first(log), "Claude Code")).toBe("Finished. Its answer is in the terminal.");
    expect(turnNote(first(withReply), "Claude Code")).toBeNull();
  });
});

describe("handing over to Mini's Agent", () => {
  it("sends the conversation as an attachment with a prompt to continue", () => {
    const log = chatReply(run(chatNote(run(NO_CHAT, { status: "done", since: 1 }), "fix it"), { since: 2, tool: "Bash" }, { status: "done", since: 3 }), 2, "Fixed.");
    expect(chatTranscript(log, "Claude Code")).toBe("You: fix it\n  - Used Bash\nClaude Code: Fixed.");
    const intent = handoffIntent(log, "Claude\x07 Code", "/w/site\n");
    expect(intent.intent).toBe("ask.agent");
    expect(intent.data.prompt).toBe("I was working with Claude Code in my terminal, in /w/site. Read the conversation so far and help me continue from where it stopped.");
    expect(intent.data.attachments).toEqual([{ kind: "terminal", title: "Claude Code conversation", text: "You: fix it\n  - Used Bash\nClaude Code: Fixed." }]);
  });
});

describe("a reply read as blocks", () => {
  const screen = [
    "> fix the login test",
    "",
    "⏺ I'll look at the test first.",
    "",
    "⏺ Read(src/auth/login.test.ts)",
    "  ⎿  Read 84 lines",
    "",
    "⏺ Bash(npm test)",
    "  ⎿  Tests  42 passed (42)",
    "     Duration 2.1s",
    "",
    "⏺ The test compared against a stale fixture. I refreshed it in `login.ts`",
    "  and the suite **passes** now:",
    "",
    "  - one thing",
    "  - another thing that",
    "    wraps",
    "",
    "✻ Pondering… (14s · esc to interrupt)",
    "> ",
    "? for shortcuts",
  ].join("\n");

  it("splits what Claude Code printed into what it said and the tools it ran, without its own chrome", () => {
    expect(replyBlocks(screen)).toEqual([
      { kind: "text", text: "I'll look at the test first." },
      { kind: "tool", name: "Read", args: "src/auth/login.test.ts", result: "Read 84 lines" },
      { kind: "tool", name: "Bash", args: "npm test", result: "Tests  42 passed (42)\nDuration 2.1s" },
      { kind: "text", text: "The test compared against a stale fixture. I refreshed it in `login.ts`\nand the suite **passes** now:\n\n- one thing\n- another thing that\n  wraps" },
    ]);
  });

  it("leaves text without bullets as one block", () => {
    expect(replyBlocks("plain output\nfrom another agent")).toEqual([{ kind: "text", text: "plain output\nfrom another agent" }]);
    expect(replyBlocks("  \n")).toEqual([]);
  });

  it("reads a block as prose, lists and text to keep as printed", () => {
    const text = (replyBlocks(screen).at(-1) as { text: string }).text;
    expect(paragraphs(text)).toEqual([
      { kind: "prose", text: "The test compared against a stale fixture. I refreshed it in `login.ts` and the suite **passes** now:" },
      { kind: "list", items: ["one thing", "another thing that wraps"] },
    ]);
    expect(paragraphs("const a = 1;\n  return a;")).toEqual([{ kind: "pre", text: "const a = 1;\n  return a;" }]);
  });

  it("marks code and bold inside prose", () => {
    expect(inline("run `npm test` and **wait** now")).toEqual([
      { kind: "text", text: "run " }, { kind: "code", text: "npm test" }, { kind: "text", text: " and " }, { kind: "bold", text: "wait" }, { kind: "text", text: " now" },
    ]);
    expect(inline("nothing special")).toEqual([{ kind: "text", text: "nothing special" }]);
  });

  it("marks bare web addresses as links, leaving the sentence's punctuation in the text", () => {
    expect(inline("see https://example.com/a?b=1, then http://x.test.")).toEqual([
      { kind: "text", text: "see " }, { kind: "link", text: "https://example.com/a?b=1" }, { kind: "text", text: ", then " }, { kind: "link", text: "http://x.test" }, { kind: "text", text: "." },
    ]);
    expect(inline("(docs: https://example.com/guide)!")).toEqual([{ kind: "text", text: "(docs: " }, { kind: "link", text: "https://example.com/guide" }, { kind: "text", text: ")!" }]);
    expect(inline("https://example.com")).toEqual([{ kind: "link", text: "https://example.com" }]);
    // An address in a code span is code; one beside code and bold is still a link.
    expect(inline("run `curl https://example.com` now")).toEqual([{ kind: "text", text: "run " }, { kind: "code", text: "curl https://example.com" }, { kind: "text", text: " now" }]);
    expect(inline("**read** https://a.test `x`")).toEqual([{ kind: "bold", text: "read" }, { kind: "text", text: " " }, { kind: "link", text: "https://a.test" }, { kind: "text", text: " " }, { kind: "code", text: "x" }]);
    expect(inline("the https:// scheme, ftp://a.test and example.com")).toEqual([{ kind: "text", text: "the https:// scheme, ftp://a.test and example.com" }]);
  });
});

describe("the tools of a turn", () => {
  const tool = (name: string, args = "", result = ""): ToolBlock => ({ kind: "tool", name, args, result });

  it("reads the lines an edit added and removed from its result", () => {
    expect(toolDelta(tool("Update", "src/a.ts", "Updated src/a.ts with 3 additions and 1 removal"))).toEqual({ added: 3, removed: 1 });
    expect(toolDelta(tool("Update", "src/a.ts", "Updated with 12 additions"))).toEqual({ added: 12, removed: 0 });
    expect(toolDelta(tool("Edit", "a.ts", "UPDATED a.ts with 1 addition and 2 removals\n  1  const a = 1;"))).toEqual({ added: 1, removed: 2 });
    expect(toolDelta(tool("Edit", "a.ts", "Updated a.ts with 4 removals"))).toEqual({ added: 0, removed: 4 });
    expect(toolDelta(tool("Write", "src/a.ts", "Wrote 84 lines to src/a.ts"))).toEqual({ added: 84, removed: 0 });
    expect(toolDelta(tool("Write", "a.ts", "Wrote 1 line to a.ts"))).toEqual({ added: 1, removed: 0 });
    expect(toolDelta(tool("Read", "a.ts", "Read 84 lines"))).toBeNull();
    expect(toolDelta(tool("Bash", "npm test", ""))).toBeNull();
  });

  it("knows which tools change a file", () => {
    expect(["Update", "Edit", "MultiEdit", "Write", "NotebookEdit", "Create"].map((n) => isEdit(tool(n)))).toEqual([true, true, true, true, true, true]);
    expect(["Read", "Bash", "edit", "Web Search"].map((n) => isEdit(tool(n)))).toEqual([false, false, false, false]);
  });

  it("heads the card with the files edited, or the tools used when they were not all edits", () => {
    expect(toolsHeading([tool("Update", "src/a.ts")])).toBe("Edited 1 file");
    expect(toolsHeading([tool("Update", "src/a.ts"), tool("Write", "src/b.ts"), tool("Edit", " src/a.ts ")])).toBe("Edited 2 files");
    expect(toolsHeading([tool("Bash", "npm test")])).toBe("Used 1 tool");
    expect(toolsHeading([tool("Read", "a.ts"), tool("Update", "a.ts"), tool("Bash", "npm test")])).toBe("Used 3 tools");
    expect(toolsHeading([])).toBe("Used 0 tools");
    expect(TOOLS_SHOWN).toBe(4);
  });

  it("adds up the lines changed across the tools that said", () => {
    expect(toolsTotal([tool("Update", "a.ts", "Updated a.ts with 3 additions and 1 removal"), tool("Bash", "npm test", "ok"), tool("Write", "b.ts", "Wrote 10 lines to b.ts")])).toEqual({ added: 13, removed: 1 });
    expect(toolsTotal([tool("Read", "a.ts", "Read 84 lines"), tool("Bash", "ls", "")])).toBeNull();
    expect(toolsTotal([])).toBeNull();
  });
});

describe("how long ago a turn began", () => {
  const now = 1_800_000_000_000;
  const min = 60_000, hour = 60 * min, day = 24 * hour;

  it("says it in the largest whole unit", () => {
    expect(agoText(now, now)).toBe("Just now");
    expect(agoText(now - 59_999, now)).toBe("Just now");
    expect(agoText(now - min, now)).toBe("1 min ago");
    expect(agoText(now - 59 * min - 59_000, now)).toBe("59 min ago");
    expect(agoText(now - hour, now)).toBe("1 h ago");
    expect(agoText(now - 23 * hour - 59 * min, now)).toBe("23 h ago");
    expect(agoText(now - day, now)).toBe("1 d ago");
    expect(agoText(now - 7 * day, now)).toBe("7 d ago");
  });

  it("says nothing of a time that cannot be when the turn began", () => {
    expect(agoText(now + 1, now)).toBeNull();
    expect(agoText(now - 7 * day - 1, now)).toBeNull();
    expect(agoText(5, now)).toBeNull(); // a turn keyed by a counter, not a clock
    expect(agoText(Number.NaN, now)).toBeNull();
    expect(agoText(now, Number.POSITIVE_INFINITY)).toBeNull();
  });
});
