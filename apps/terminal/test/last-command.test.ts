// Run the last command again, and Ask the Agent about it: when a press runs, when it only puts the command at the prompt, when it
// refuses and why; and what the Agent is sent, without what looks like a secret.
import { describe, expect, it } from "vitest";
import { ASK_TEXT_LIMIT, askLastIntent } from "../src/askLast";
import type { CmdEntry } from "../src/cmdLog";
import { rerunPlan, type RerunNow } from "../src/rerun";
import { PromptLine } from "../src/promptLine";

const entry = (o: Partial<CmdEntry> = {}): CmdEntry => ({ n: 1, command: "npm test", untold: null, cwd: "/w", startedAt: 0, endedAt: 12_000, running: false, exit: 1, prompt: null, start: null, end: null, gap: 1, endCol: 0, ...o });
const now = (o: Partial<RerunNow> = {}): RerunNow => ({ exists: true, accepting: true, fullscreen: false, running: false, agent: false, secret: false, typed: false, heard: true, integration: true, ...o });

describe("run the last command again", () => {
  it("runs one line, and says the folder only when it is another one now", () => {
    expect(rerunPlan(entry(), now(), "/w")).toEqual({ do: "run", command: "npm test", say: null });
    expect(rerunPlan(entry(), now(), "/w/web")).toEqual({ do: "run", command: "npm test", say: "Running it again in /w/web" });
    expect(rerunPlan(entry({ cwd: "" }), now(), "/w")).toMatchObject({ say: null });
  });
  it("puts several lines, or one with a tab in it, at the prompt", () => {
    for (const command of ["cd a\nnpm test", "echo a\tb"]) expect(rerunPlan(entry({ command }), now(), "/w")).toMatchObject({ do: "prompt", command });
  });
  it("refuses while something else has the terminal, and says what", () => {
    const no = (o: Partial<RerunNow>, e: CmdEntry | null = entry()) => { const p = rerunPlan(e, now(o), "/w"); return p.do === "no" ? p.say : p.do; };
    expect(no({ exists: false })).toBe("No terminal session is open");
    expect(no({ accepting: false })).toBe("This shell is not connected. Nothing was run");
    expect(no({ agent: true, running: true })).toBe("A coding agent is running in this terminal. Nothing was run");
    for (const o of [{ running: true }, { fullscreen: true }, { secret: true }]) expect(no(o)).toBe("A program is still running in this terminal. Nothing was run");
    expect(no({ typed: true })).toBe("Something is already typed at the prompt. Clear it, then run the command again");
  });
  it("says why when it does not know the command", () => {
    const say = (e: CmdEntry | null, o: Partial<RerunNow> = {}) => { const p = rerunPlan(e, now(o), "/w"); return p.do === "no" ? p.say : p.do; };
    for (const untold of ["private", "long", "unnamed"] as const) expect(say(entry({ command: null, untold }))).toBe("Terminal did not keep that command. Press the up arrow in the terminal to bring it back");
    expect(say(null)).toBe("Run a command first, then you can run it again");
    expect(say(null, { heard: false })).toBe("Terminal can't see the commands in this session. Open a new session to use this");
    expect(say(null, { heard: false, integration: false })).toBe("Terminal can't see your commands. Turn on Shell integration in its settings, then open a new session");
  });
});

describe("is something typed at the prompt", () => {
  it("knows an empty prompt, a half typed line, and one it cannot follow", () => {
    const p = new PromptLine();
    p.prompt();
    expect(p.typed("", "$ ")).toBe(false);
    p.touch("$ ");
    expect(p.typed("git st", "$ git st")).toBe(true);
    expect(p.typed(null, "$ git status")).toBe(true); // after Tab
    expect(p.typed(null, "$ ")).toBe(false); // ... and deleted again
  });
  it("is not fooled by keys a program took before this prompt", () => {
    const p = new PromptLine();
    p.prompt();
    expect(p.typed("q", "$ ")).toBe(false); // q closed the pager
    expect(p.typed(null, "$ ")).toBe(false); // arrows in the pager
    expect(p.typed("git st", "$ git st")).toBe(true); // typed ahead, and the shell shows it
  });
});

describe("what the Agent is asked", () => {
  const ask = (e: CmdEntry, lines: string[] | null, o: { cut?: boolean; title?: string } = {}) => {
    const i = askLastIntent({ entry: e, output: lines && { lines, cut: o.cut ?? false }, title: o.title ?? "zsh · w" });
    const [a] = i.data.attachments;
    if (!a) throw new Error("nothing attached");
    return { prompt: i.data.prompt, a, n: i.data.attachments.length };
  };
  it("sends the command, folder, exit code, time, errors and output of a failure", () => {
    const { prompt, a, n } = ask(entry({ command: "make" }), ["cc a.c", "a.c:3:5: error: missing ;", "b.c:9:1: warning: unused"]);
    expect(prompt).toBe("Find out why this failed and fix it.");
    expect(n).toBe(1);
    expect(a.kind).toBe("terminal");
    expect(a.title).toBe("make");
    expect(a.text).toBe("Command: make\nFolder: /w\nExit code: 1\nTook: 12s\n\nErrors it named:\na.c:3:5 missing ;\nb.c:9:1 unused (warning)\n\nOutput:\ncc a.c\na.c:3:5: error: missing ;\nb.c:9:1: warning: unused");
  });
  it("asks to explain one that passed or was stopped, with no errors read into it", () => {
    for (const exit of [0, 130, null]) {
      const { prompt, a } = ask(entry({ exit }), ["a.c:3:5: error: x"]);
      expect(prompt).toBe("Explain this output.");
      expect(a.text).not.toContain("Errors it named");
    }
  });
  it("says apart from the text which command failed and where, for the Agent to offer it again", () => {
    const ran = (e: CmdEntry) => (askLastIntent({ entry: e, output: null, title: "t", session: "s1" }).data.attachments[0] as { ran?: unknown }).ran;
    expect(ran(entry({ command: "npm test" }))).toEqual({ command: "npm test", cwd: "/w", session: "s1" });
    expect(ran(entry({ command: "npm test", exit: 0 }))).toBeUndefined();
    expect(ran(entry({ command: "npm test", exit: 130 }))).toBeUndefined();
    expect(ran(entry({ command: null }))).toBeUndefined();
    expect(ran(entry({ command: "for f in *\ndo\ndone" }))).toBeUndefined();
    expect(ran(entry({ command: "API_TOKEN=sk-abcdefghijklmnopqrstuvwx npm test" }))).toBeUndefined();
  });
  it("lists twenty errors at most", () => {
    const { a } = ask(entry({ command: "make" }), Array.from({ length: 30 }, (_, i) => `a.c:${i + 1}:1: error: e${i}`));
    expect(a.text.split("Output:")[0]?.match(/^a\.c:/gm)).toHaveLength(20);
    expect(a.text).toContain("and 10 more");
  });
  it("keeps the end of a long output and says so", () => {
    const { a } = ask(entry(), Array.from({ length: 9_000 }, (_, i) => `row ${i}`));
    expect(a.text.length).toBeLessThanOrEqual(ASK_TEXT_LIMIT);
    expect(a.text).toContain("Output (the end of it, the start is left out):\n");
    expect(a.text.endsWith("row 8999")).toBe(true);
    expect(a.text).not.toContain("\nrow 1\n");
    const one = ask(entry(), ["x".repeat(90_000)]).a.text;
    expect(one.length).toBeLessThanOrEqual(ASK_TEXT_LIMIT);
    expect(one.length).toBeGreaterThan(30_000);
  });
  it("covers what looks like a secret, everywhere", () => {
    const token = `ghp_${"aB3dE6gH9".repeat(4)}`;
    const { a } = ask(entry({ command: `gh repo clone ${token}` }), [`API_TOKEN=${token}`, `a.c:1:1: error: bad ${token}`, "-----BEGIN PRIVATE KEY-----", "MIIEvQIBADANBgkqhkiG9w0BAQEFAASC", "-----END PRIVATE KEY-----"]);
    expect(JSON.stringify(a)).not.toContain(token);
    expect(a.text).not.toContain("MIIEvQ");
    expect(a.text).toContain("Values that look like secrets are covered.");
  });
  it("says it when the command was not kept, the output is gone, or there was none", () => {
    expect(ask(entry({ command: null, untold: "private" }), ["x"]).a).toMatchObject({ title: "zsh · w", text: expect.stringContaining("Command: not kept") });
    expect(ask(entry(), null).a.text).toContain("Its output is no longer in the terminal.");
    expect(ask(entry(), []).a.text).toContain("It printed nothing.");
    expect(ask(entry({ startedAt: null }), []).a.text).not.toContain("Took:");
  });
});
