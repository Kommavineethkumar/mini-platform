import { describe, expect, it } from "vitest";
import { HISTORY_LIMIT, CommandHistory } from "../src/history";
import { historyStatus, matchRanges } from "../src/HistoryPicker";
import { LineTracker } from "../src/linetrack";
import { PromptLine } from "../src/promptLine";

const feed = (...chunks: string[]) => { const t = new LineTracker(); return chunks.flatMap((c) => t.feed(c)); };

describe("LineTracker", () => {
  it("reports a typed line on Enter, key by key or in one chunk", () => {
    expect(feed("l", "s", " ", "-la", "\r")).toEqual(["ls -la"]);
    expect(feed("cargo test\r")).toEqual(["cargo test"]);
    expect(feed("\r", "   \r")).toEqual([]);
  });
  it("follows Backspace (whole code points), Ctrl+U, Ctrl+W and Ctrl+C", () => {
    expect(feed("lss\x7f -l\r")).toEqual(["ls -l"]);
    expect(feed("echo 😀\x7fx\r")).toEqual(["echo x"]);
    expect(feed("rm -rf /\x15ls\r")).toEqual(["ls"]);
    expect(feed("git commit now\x17\x17status\r")).toEqual(["git status"]);
    expect(feed("sleep 100\x03pwd\r")).toEqual(["pwd"]);
  });
  it("keeps bracketed-paste text and submits several lines from one chunk", () => {
    expect(feed("\x1b[200~npm test\x1b[201~", "\r")).toEqual(["npm test"]);
    expect(feed("a\rb\rc")).toEqual(["a", "b"]);
  });
  it("has a paste of several lines submitted by the Enter after it, and not by its own line breaks", () => {
    const t = new LineTracker(), prompt = new PromptLine();
    prompt.touch("$");
    expect(t.feed("\x1b[200~cd web\rrm -r build\r\x1b[201~")).toEqual([]);
    // It waits at the prompt: Run the last command again must not type its command behind it and press Enter.
    expect(prompt.typed(t.current, "")).toBe(true);
    expect(t.feed("\r")).toEqual(["cd web", "rm -r build"]);
    expect(t.current).toBe("");
    expect(feed("\x1b[200~rm -r build\rls\x1b[201~", "\x03", "pwd\r")).toEqual(["pwd"]);
    expect(feed("\x1b[200~npm test\r\x1b[201~", "\x7f", " -w\r")).toEqual(["npm test -w"]);
    expect(feed("\x1b[200~a\rb\x1b[201~", "\x15", "c\r", "d\r")).toEqual(["d"]);
  });
  it("drops a line the shell edited in ways it cannot follow, then recovers", () => {
    expect(feed("ls\x1b[D\x1b[Dx\r", "pwd\r")).toEqual(["pwd"]); // arrow keys
    expect(feed("gi\tstatus\r")).toEqual([]); // Tab completion
    expect(feed("\x12test\r")).toEqual([]); // Ctrl+R reverse search
    expect(feed("ls\x1bOA\r")).toEqual([]); // application cursor keys
    expect(feed("ls\x1bb\r")).toEqual([]); // Alt+B
  });
  it("handles an escape sequence split across chunks", () => {
    expect(feed("ls\x1b", "[A", "\r")).toEqual([]);
    expect(feed("\x1b[20", "0~echo hi\x1b[201~\r")).toEqual(["echo hi"]);
  });
});

describe("history picker helpers", () => {
  it("finds and merges the matching ranges of every term", () => {
    expect(matchRanges("git status", "git")).toEqual([[0, 3]]);
    expect(matchRanges("Cargo test --all", "TEST cargo")).toEqual([[0, 5], [6, 10]]);
    expect(matchRanges("aaaa", "aa a")).toEqual([[0, 4]]);
    expect(matchRanges("ls", "")).toEqual([]);
  });
  it("says how many commands there are, or why there are none", () => {
    expect(historyStatus(12, "")).toBe("12 commands");
    expect(historyStatus(1, "x")).toBe("1 command");
    expect(historyStatus(0, " zz ")).toBe("No commands match “zz”.");
    expect(historyStatus(0, "")).toMatch(/never kept/);
  });
  it("typed lines flow into a bounded, secret-free, searchable history", () => {
    const h = new CommandHistory(), t = new LineTracker();
    for (const l of t.feed("git status\rexport GITHUB_TOKEN=abc123\rcurl -H 'Authorization: Bearer x' u\rgit push\rgit status\r")) h.add(l);
    expect(h.list()).toEqual(["git status", "git push"]);
    expect(h.search("GIT pu")).toEqual(["git push"]);
    expect(h.search("abc123")).toEqual([]);
    for (let i = 0; i < HISTORY_LIMIT + 20; i++) h.add(`cmd ${i}`);
    expect(h.list()).toHaveLength(HISTORY_LIMIT);
  });
});
