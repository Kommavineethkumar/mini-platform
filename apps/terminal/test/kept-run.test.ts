// What was run last in a pane, kept for when its shell is gone (lastRun.ts).
import { expect, it } from "vitest";
import type { CmdEntry } from "../src/cmdLog";
import { commandName, endedName, keepRuns, lastRunOf, readRuns, runWords } from "../src/keptRun";

const now = new Date(2026, 11, 24, 9, 0).getTime(), yesterday = new Date(2026, 11, 23, 18, 40).getTime();
const cmd = (o: Partial<CmdEntry> = {}) => ({ n: 1, command: "npm test", untold: null, cwd: "/w", startedAt: yesterday - 12_000, endedAt: yesterday, running: false, exit: 1, ...o }) as CmdEntry;
const said = (e: CmdEntry, words = true) => { const run = lastRunOf(e, words); return run && runWords(run, now).replace(/ \d{1,2}:\d\d(?: [AP]M)?/, " TIME"); };

it("says how the last command ended, when, and after how long", () => {
  expect(said(cmd())).toBe("failed yesterday TIME, after 12s");
  expect(said(cmd({ exit: 0 }))).toBe("finished yesterday TIME, after 12s");
  expect(said(cmd({ exit: 130 }))).toBe("was stopped yesterday TIME, after 12s");
  expect(said(cmd({ startedAt: yesterday - 300 }))).toBe("failed yesterday TIME");
  expect(said(cmd({ running: true, endedAt: null, exit: null }))).toBe("was still running when the shell stopped. It began yesterday TIME");
});
it("keeps the words only when past commands may be kept, and never a password", () => {
  expect(lastRunOf(cmd(), true)?.command).toBe("npm test");
  expect(lastRunOf(cmd(), false)).toEqual({ exit: 1, at: yesterday, took: 12_000 });
  expect(lastRunOf(cmd({ command: "curl -H 'Authorization: Bearer x'" }), true)?.command).toBeUndefined();
  expect(lastRunOf(cmd({ command: null, untold: "private" }), true)?.command).toBeUndefined();
});
it("a screen drawn again, or leaving the shell, does not replace what was kept", () => {
  const prev = { p: { exit: 1, at: yesterday, command: "npm test" } };
  expect(keepRuns(prev, ["p", "q"], () => cmd({ startedAt: null, endedAt: null, exit: 0 }), true)).toEqual(prev);
  expect(keepRuns(prev, ["p"], () => cmd({ command: "exit", exit: null }), true)).toEqual(prev);
  expect(keepRuns(prev, [], () => null, true)).toEqual({});
  expect(keepRuns(prev, ["p"], () => null, false)).toEqual({ p: { exit: 1, at: yesterday } });
});
it("reads back what is sound, without the words when the setting is off", () => {
  const raw = { a: { exit: 2, at: 5, took: 7, command: "ls" }, b: { exit: 0 }, c: "x", d: { at: 9, running: true, command: "PASSWORD=1 run" } };
  expect(readRuns(raw, true)).toEqual({ a: { exit: 2, at: 5, took: 7, command: "ls" }, d: { exit: null, at: 9, running: true } });
  expect(readRuns(raw, false).a).toEqual({ exit: 2, at: 5, took: 7 });
  expect(readRuns(null, true)).toEqual({});
});
it("names a command by its program and what it was told to do", () => {
  const names = ["git log --oneline -4", "npm run dev -- --port 3000", "NODE_ENV=test sudo ./node_modules/.bin/vitest run", "cat notes.txt", "ls /etc | head", "python3 train.py", "cd ~/work", "clear", "", "for i in 1 2; do echo $i; done", "$(whoami)"].map(commandName);
  expect(names).toEqual(["git log", "npm run dev", "vitest run", "cat notes.txt", "ls", "python3 train.py", "", "", "", "", ""]);
  expect(commandName("a-program-with-a-very-long-name-indeed go").length).toBeLessThanOrEqual(24);
  expect(commandName(undefined)).toBe("");
});
it("calls a tab whose shell is gone by its folder and what ran there last, unless it has a name", () => {
  const run = lastRunOf(cmd({ command: "npm run dev" }), true)!;
  expect(endedName({ cwd: "/w/site" }, "site", run)).toBe("site · npm run dev");
  expect(endedName({ cwd: "/w/site", name: "Server" }, "site", run)).toBe("Server");
  expect(endedName({ cwd: "/w/site" }, "site", lastRunOf(cmd({ command: "npm run dev" }), false)!)).toBe("site");
  expect(endedName(undefined, "", undefined)).toBe("shell");
});
