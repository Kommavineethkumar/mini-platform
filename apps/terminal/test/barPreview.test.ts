// The bar knows the pane, a dry run in Terminal's pane (CONTRACT § 5): what Terminal would draw for each of its actions,
// worked out from what the view holds. Pure: nothing is typed, spawned or cleared.
import { describe, expect, it } from "vitest";
import { checkActionPreview } from "@mini/types";
import manifest from "../manifest.json";
import { DRY_PANE, spellKeys, terminalDryRun, textLines, typedLines, type DryContext } from "../src/barPreview";
import { pane, split, type Tab } from "../src/layout";
import { DEFAULT_PROFILE } from "../src/profiles";

const sessions = [
  { id: "pty_1", title: "zsh · mini", cwd: "/w/mini", ended: false, exitCode: null },
  { id: "pty_2", title: "server", cwd: "/w/server", ended: false, exitCode: null, running: true },
  { id: "pty_3", title: "old", cwd: "/w", ended: true, exitCode: 0 },
];
const tabs: Tab[] = [{ key: "t1", name: "", layout: pane("pty_1"), focus: "pty_1" }, { key: "t2", name: "", layout: pane("pty_2"), focus: "pty_2" }];
const ctx = (over: Partial<DryContext> = {}): DryContext => ({
  sessions, tabs, activeTab: "t1", activeId: "pty_1", profiles: [DEFAULT_PROFILE, { ...DEFAULT_PROFILE, id: "py", name: "Python", cwd: "~/py" }], linesOf: () => 57, ...over,
});

describe("Terminal declares previews only where a dry run is drawn", () => {
  it("start, clear and input carry a valid text preview; reads carry none", () => {
    const by = Object.fromEntries(manifest.actions.map((a) => [a.id, a as { preview?: unknown; input: unknown; sideEffect: string }]));
    for (const id of ["terminal.start.v1", "terminal.clear.v1", "terminal.input.v1"]) {
      expect(checkActionPreview(by[id].preview, by[id].input).ok, id).toBe(true);
      expect(by[id].sideEffect).toBe("local");
    }
    expect(by["terminal.output.v1"].preview).toBeUndefined();
  });
});

describe("typing into a session", () => {
  it("spells out control keys and format characters", () => {
    expect(spellKeys("a\tb\x03\x1b[A\x7f")).toBe("a⇥b^C^[[A^?");
    expect(spellKeys("x‮y")).toBe("x<U+202E>y");
  });
  it("splits where Return is pressed and adds it with appendNewline, once", () => {
    expect(typedLines("ls", false)).toEqual([{ text: "ls", enter: false }]);
    expect(typedLines("ls", true)).toEqual([{ text: "ls", enter: true }]);
    expect(typedLines("ls\r", true)).toEqual([{ text: "ls", enter: true }]);
    expect(typedLines("a\r\nb\nc", false)).toEqual([{ text: "a", enter: true }, { text: "b", enter: true }, { text: "c", enter: false }]);
  });
  it("says a command would run in the named session and outlines its pane", () => {
    const r = terminalDryRun({ action: "terminal.input.v1", input: { sessionId: "pty_1", data: "npm test", appendNewline: true } }, ctx());
    expect(r?.label).toBe("“npm test” would run in “zsh · mini”");
    expect(r?.run).toMatchObject({ kind: "input", state: "ok", runs: 1, pane: { x: 0, y: 0, w: 1, h: 1 } });
  });
  it("says text is typed but not run without Return", () => {
    expect(terminalDryRun({ action: "terminal.input.v1", input: { sessionId: "pty_1", data: "git status" } }, ctx())?.label).toBe("“git status” would be typed into “zsh · mini”, not run");
  });
  it("counts lines and how many run, and shows at most four", () => {
    const r = terminalDryRun({ action: "terminal.input.v1", input: { sessionId: "pty_1", data: "a\nb\nc\nd\ne\nf" } }, ctx());
    expect(r?.label).toBe("6 lines would be typed into “zsh · mini”, 5 of them run");
    expect(r?.run).toMatchObject({ more: 2 });
    if (r?.run.kind === "input") expect(r.run.lines).toHaveLength(4);
  });
  it("warns when a command is already running there, and draws no ghost for a session in another tab", () => {
    const r = terminalDryRun({ action: "terminal.input.v1", input: { sessionId: "pty_2", data: "y", appendNewline: true } }, ctx());
    expect(r?.run).toMatchObject({ state: "busy", pane: null });
  });
  it("says nothing would be typed into an ended or unknown session", () => {
    expect(terminalDryRun({ action: "terminal.input.v1", input: { sessionId: "pty_3", data: "ls" } }, ctx())?.label).toBe("“old” has ended, so nothing would be typed");
    expect(terminalDryRun({ action: "terminal.input.v1", input: { sessionId: "nope", data: "ls" } }, ctx())?.label).toBe("No open session has the id “nope”, so nothing would be typed");
  });
  it("draws nothing until both a session and text are typed, or while sessions load", () => {
    expect(terminalDryRun({ action: "terminal.input.v1", input: { data: "ls" } }, ctx())).toBeNull();
    expect(terminalDryRun({ action: "terminal.input.v1", input: { sessionId: "pty_1" } }, ctx())).toBeNull();
    expect(terminalDryRun({ action: "terminal.input.v1", input: { sessionId: "pty_1", data: "ls" } }, ctx({ sessions: null }))).toBeNull();
  });
  it("keeps every label within the bar's 120 characters", () => {
    const long = "x".repeat(400);
    const r = terminalDryRun({ action: "terminal.input.v1", input: { sessionId: "pty_1", data: long } }, ctx({ sessions: [{ ...sessions[0], title: "t".repeat(90) }] }));
    expect(r?.label.length).toBeLessThanOrEqual(120);
  });
});

describe("clearing the screen", () => {
  it("counts the lines that would go from the active session", () => {
    const r = terminalDryRun({ action: "terminal.clear.v1", input: {} }, ctx());
    expect(r?.label).toBe("57 lines would be cleared from “zsh · mini”; the prompt stays");
    expect(r?.run).toMatchObject({ kind: "clear", pane: { x: 0, y: 0, w: 1, h: 1 } });
  });
  it("still says what happens when the count is unknown, and draws nothing with no session open", () => {
    expect(terminalDryRun({ action: "terminal.clear.v1", input: {} }, ctx({ linesOf: () => null }))?.label).toBe("“zsh · mini” would be cleared; the shell keeps running");
    expect(terminalDryRun({ action: "terminal.clear.v1", input: {} }, ctx({ activeId: null }))).toBeNull();
  });
  it("counts buffer lines with text, leaving out the cursor's line", () => {
    const lines = ["$ ls", "", "a.txt", "$ "];
    const buf = { length: 4, baseY: 0, cursorY: 3, getLine: (i: number) => ({ translateToString: () => lines[i] }) };
    expect(textLines(buf)).toBe(2);
    expect(textLines(null)).toBeNull();
  });
});

describe("opening a session", () => {
  it("opens in a new tab in the workspace folder by default", () => {
    const r = terminalDryRun({ action: "terminal.start.v1", input: {} }, ctx());
    expect(r?.label).toBe("A new session would open in a new tab in the workspace folder");
    expect(r?.run).toMatchObject({ place: "tab", pane: null, profile: "Default shell" });
  });
  it("draws the ghost of a split from the real layout, with the profile's folder", () => {
    const r = terminalDryRun({ action: "terminal.start.v1", input: { split: "right", profile: "py", name: "repl" } }, ctx());
    expect(r?.label).toBe("A new session, “repl”, would open beside “zsh · mini” in ~/py");
    expect(r?.run).toMatchObject({ place: "right", profile: "Python", pane: { x: 0.5, y: 0, w: 0.5, h: 1 } });
  });
  it("says a missing profile falls back and a full tab opens a new one", () => {
    let layout = pane("p0");
    for (let i = 1; i < 8; i++) layout = split(layout, `p${i - 1}`, `p${i}`, "row");
    const r = terminalDryRun({ action: "terminal.start.v1", input: { split: "down", profile: "gone" } }, ctx({ tabs: [{ key: "t1", name: "", layout, focus: "p0" }] }));
    expect(r?.run).toMatchObject({ place: "tab", pane: null });
    expect(r?.run.kind === "start" && r.run.note).toBe("There is no profile “gone”, so the default shell would start. This tab already holds 8 panes, so it would open in a new tab.");
    expect(DRY_PANE.startsWith("pty_")).toBe(false);
  });
  it("draws nothing for actions it does not dry-run", () => {
    expect(terminalDryRun({ action: "terminal.output.v1", input: {} }, ctx())).toBeNull();
  });
});
