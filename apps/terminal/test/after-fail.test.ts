// What to say after a command ends (Labs, What to do after a command fails): which failures are worth a word, how many errors are
// left when the same command runs again, and that it passes now.
import { describe, expect, it } from "vitest";
import { afterCommand, endedWords, errorWords, nextProblem, worthABar, type Runs } from "../src/afterFail";
import { findProblems } from "../src/problems";

const KEY = "npm test\n/w";
const go = (runs: Runs, exit: number | null, errors: number | null = null, key: string | null = KEY) => afterCommand(runs, { key, exit, errors });

describe("the same command again", () => {
  it("counts the errors down from the most there were", () => {
    const runs: Runs = new Map();
    expect(go(runs, 1, 5)).toEqual({ kind: "failed", left: null });
    expect(go(runs, 1, 2)).toEqual({ kind: "failed", left: { now: 2, of: 5 } });
    expect(go(runs, 1, 2)).toEqual({ kind: "failed", left: { now: 2, of: 5 } });
    expect(go(runs, 1, 1)).toEqual({ kind: "failed", left: { now: 1, of: 5 } });
  });
  it("starts from the new count when there are as many or more", () => {
    const runs: Runs = new Map();
    go(runs, 1, 5);
    expect(go(runs, 1, 7)).toEqual({ kind: "failed", left: null });
    expect(go(runs, 1, 6)).toEqual({ kind: "failed", left: { now: 6, of: 7 } });
  });
  it("compares nothing when a run named no errors, and keeps the count for the next one", () => {
    const runs: Runs = new Map();
    go(runs, 1, 5);
    expect(go(runs, 1, null)).toEqual({ kind: "failed", left: null });
    expect(go(runs, 1, 0)).toEqual({ kind: "failed", left: null });
    expect(go(runs, 1, 3)).toEqual({ kind: "failed", left: { now: 3, of: 5 } });
  });
  it("says that it passes now, once, with how many runs it took", () => {
    const runs: Runs = new Map();
    go(runs, 1, 5); go(runs, 1, 2);
    expect(go(runs, 0)).toEqual({ kind: "fixed", tries: 3 });
    expect(go(runs, 0)).toBeNull();
  });
  it("follows it past other commands, and never takes another command or folder for it", () => {
    const runs: Runs = new Map();
    go(runs, 1, 5);
    expect(go(runs, 0, null, "git status\n/w")).toBeNull();
    expect(go(runs, 1, 2, "npm test\n/other")).toEqual({ kind: "failed", left: null });
    expect(go(runs, 0)).toEqual({ kind: "fixed", tries: 2 });
  });
  it("does not count a run that was stopped", () => {
    const runs: Runs = new Map();
    go(runs, 1, 5);
    for (const exit of [130, 143, null]) expect(go(runs, exit)).toBeNull();
    expect(go(runs, 0)).toEqual({ kind: "fixed", tries: 2 });
  });
  it("compares nothing for a command it was not told, and remembers only the newest twenty", () => {
    const runs: Runs = new Map();
    expect(go(runs, 1, 5, null)).toEqual({ kind: "failed", left: null });
    expect(runs.size).toBe(0);
    for (let i = 0; i < 30; i++) go(runs, 1, 5, `c${i}`);
    expect(runs.size).toBe(20);
    expect(go(runs, 0, null, "c0")).toBeNull();
    expect(go(runs, 0, null, "c29")).toEqual({ kind: "fixed", tries: 2 });
  });
});

describe("which failures are worth it", () => {
  it("leaves out what was stopped, what only looks, and where 1 means none", () => {
    for (const [cmd, exit] of [["npm test", 130], ["npm test", 143], ["npm test", 0], ["npm test", null], ["grep x a", 1], ["diff a b", 1], ["git diff --exit-code", 1], ["cmp a b", 1], ["which node", 1], ["[ -f a ]", 1], ["test -f a", 1], ["ps aux | grep node", 1], ["cat a | sort | grep -c x", 1]] as const) {
      expect(worthABar(cmd, exit, 5_000), `${cmd} ${exit}`).toBe(false);
    }
  });
  it("keeps real failures", () => {
    for (const [cmd, exit] of [["npm test", 1], ["make", 2], ["CI=1 npm test", 1], ["npm test | tee log", 1], ["npm test || grep x", 2], [null, 1]] as const) expect(worthABar(cmd, exit, 5_000), `${cmd}`).toBe(true);
  });
  it("leaves out a name the shell did not know, but not a script that missed one", () => {
    expect(worthABar("gti status", 127, 20)).toBe(false);
    expect(worthABar("npm run build", 127, 1_400)).toBe(true);
  });
});

describe("the words", () => {
  const found = (n: number, warnings = 0) => findProblems([...Array.from({ length: n }, (_, i) => `a.c:${i + 1}:1: error: e${i}`), ...Array.from({ length: warnings }, (_, i) => `b.c:${i + 1}:1: warning: w${i}`)], { command: "make", cwd: "/w" });
  it("say how long it took", () => {
    expect(endedWords(12_400)).toBe("Failed after 12s");
    expect(endedWords(300)).toBe("Failed in under 1s");
  });
  it("count errors, or say how many are left", () => {
    expect(errorWords(found(3), null)).toBe("3 errors");
    expect(errorWords(found(2), { now: 2, of: 5 })).toBe("2 of 5 errors left");
    expect(errorWords(found(1), { now: 1, of: 5 })).toBe("1 of 5 errors left");
    expect(errorWords(found(0, 1), null)).toBe("1 warning");
    expect(errorWords(found(0), null)).toBeNull();
  });
  it("go from one error to the next and round again, past the warnings", () => {
    const f = found(2, 1);
    expect([-1, 0, 1].map((at) => nextProblem(f, at)?.at)).toEqual([0, 1, 0]);
    expect(nextProblem(f, 0)).toMatchObject({ of: 2, file: { path: "/w/a.c" }, problem: { line: 2 } });
    expect(nextProblem(found(0, 2), -1)).toMatchObject({ of: 2, file: { path: "/w/b.c" } });
    expect(nextProblem(found(0), -1)).toBeNull();
  });
});
