// How a page ran for someone: what of a run goes to the team, and what is made of what comes back from a room.
import { afterEach, describe, expect, it } from "vitest";
import type { CollabRoom } from "@mini/sdk";
import { newSnippet, type Snippet } from "../src/core/notebook";
import { countsSaid, cutPaths, errorLine, FAILED_MOST, pageMark, RUN_MOST, runEntry, runKey, runProblem, runSaid, runsOf, secretInRun, summaryOf, type PageRun, type RunEntry, type TeamRun } from "../src/core/pageRuns";
import { entryOf, pinKey, pinProblem } from "../src/core/pins";
import { entryBytes } from "../src/core/teamPages";
import { text } from "../src/core/views";
import { openTeamPins, PINS_ROOM } from "../src/teamPins";
import { device, portal, teamScope } from "./teamNet";

const SECRET = `ghp_${"a1B2".repeat(9)}`;
const run = (over: Partial<PageRun> = {}): PageRun => ({ mark: "m", scripts: 3, failed: [], stopped: 0, examples: 0, passed: 0, ...over });
const failing = (...errors: string[]): Partial<PageRun> => ({ stopped: errors.length, failed: errors.map((error, i) => ({ part: `s_${i}`, n: i + 1, error })) });
const sent = (over: Partial<PageRun> = {}, by = "Kim"): RunEntry => ({ ...runEntry(run(over)), by });
const entry = (value: unknown, { person = "usr_kim", by = person, at = 1, page = "w_1" }: { person?: string; by?: string; at?: number; page?: string } = {}) => ({ id: runKey(person, page), value, by, at });

describe("paths", () => {
  it("are cut to the name at their end, and nothing else is", () => {
    for (const [from, to] of [
      ["ENOENT: no such file, open '/Users/sam/My Docs/a.csv'", "ENOENT: no such file, open 'a.csv'"],
      ["read /Users/Sam Smith/Docs/a b.csv: gone", "read a b.csv: gone"],
      ["read /a/b.txt and /c/d.txt", "read b.txt and d.txt"],
      ["error:/Users/sam/x.ts:12:3", "error:x.ts:12:3"],
      ["C:\\Users\\sam\\f.csv is missing", "f.csv is missing"],
      ["\\\\server\\share\\x.csv", "x.csv"],
      ["file:///Users/sam/a.csv", "a.csv"],
      ["no ~/work/acme/x.csv", "no x.csv"],
      ["./data/x.csv", "x.csv"],
      ["clients/acme/x.csv is not there", "x.csv is not there"],
      ["(/home/sam/.ssh/id_rsa)", "(id_rsa)"],
      ["über/kunden/y.csv", "y.csv"],
      ["https://example.com/a/b.txt and/or 3 km/h, a / b", "https://example.com/a/b.txt and/or 3 km/h, a / b"],
    ]) expect(cutPaths(from as string)).toBe(to);
  });
  it("do not take long to look for in a hostile line", () => {
    const started = Date.now();
    for (const c of ["a/", "/", "/a ", "a.", "~", "\\ ", "/a:", "a b/"]) errorLine(c.repeat(20_000));
    expect(Date.now() - started).toBeLessThan(1000);
  });
});

describe("what goes", () => {
  it("is counts, and the first line of each error, cleaned and cut", () => {
    const e = sent(failing("x is not\u202e defined\nat /Users/sam/secret-project", "\n  y".padEnd(900, "y")));
    expect(e.failed.map((f) => f.error)).toEqual(["x is not defined", `${"y".repeat(199)}…`]);
    expect(Object.keys(e).sort()).toEqual(["by", "examples", "failed", "mark", "passed", "scripts", "stopped", "v"]);
  });
  it("always fits, and reads back as it was sent", () => {
    for (const c of ["a", "文", "😀", '"', "\\", "\u0001"]) {
      const value = sent({ ...failing(...Array.from({ length: 12 }, () => c.repeat(5000))), scripts: 20, examples: 5, passed: 4 });
      expect(value.failed).toHaveLength(FAILED_MOST);
      expect(entryBytes(value)).toBeLessThanOrEqual(RUN_MOST);
      expect(runProblem(runKey("usr_kim", "w_1"), value)).toBeNull();
      const { v: _, by: _by, ...said } = value;
      expect(runsOf([entry(value)], undefined)[0]).toMatchObject(said);
    }
  });
  it("stops at what looks like a secret, also past what goes and before a path is cut", () => {
    expect(secretInRun(run(failing("fine", `no user for ${SECRET}`)))).toBe("The error of snippet 2 looks like it holds a secret, so this cannot be shared.");
    expect(secretInRun(run(failing(`${"x ".repeat(94)}${SECRET}`)))).toContain("snippet 1");
    expect(secretInRun(run(failing("cannot open https://sam:hunter22@example.com/a/b.csv")))).toContain("snippet 1");
    expect(secretInRun(run(failing(`gh\u200bp_${"a1B2".repeat(9)}`)))).toContain("snippet 1");
    expect(secretInRun(run(failing("x is not defined")))).toBeNull();
  });
  it("knows the version by its scripts, not by its texts", () => {
    const [a, b, t] = [newSnippet("script", "1"), newSnippet("example", "2"), newSnippet("text", "words")] as [Snippet, Snippet, Snippet];
    expect(pageMark([a, t, b])).toBe(pageMark([a, b]));
    for (const other of [[b, a], [a], [a, { ...b, source: "3" }], [a, { ...b, kind: "script" as const }]]) expect(pageMark(other)).not.toBe(pageMark([a, b]));
  });
});

describe("what comes back from a room", () => {
  it("counts only under its owner's name, newest first", () => {
    const runs = runsOf([entry(sent()), entry(sent(), { person: "usr_lee", by: "usr_mallory" }), entry(sent({}, " You "), { person: "usr_lee", at: 5 })], "usr_kim");
    expect(runs.map((r) => [r.by, r.mine])).toEqual([["A teammate", false], ["Kim", true]]);
  });
  it("leaves out what does not say how a page ran", () => {
    for (const v of [null, 1, {}, { ...sent(), v: 2 }, { ...sent(), mark: 1 }, { ...sent(), by: {} }, { ...sent(), failed: "x" }, { ...sent(), scripts: 0 }, { ...sent(), scripts: "3" }, { ...sent(), extra: "x".repeat(RUN_MOST) }]) {
      expect(runProblem(runKey("usr_kim", "w_1"), v)).not.toBeNull();
      expect(runsOf([entry(v)], undefined)).toEqual([]);
    }
    // A page of the person's own has no place here.
    expect(runProblem(runKey("usr_kim", "p_1"), sent())).not.toBeNull();
  });
  it("is cleaned and bounded, with counts that make sense", () => {
    const [r] = runsOf([entry({ v: 1, mark: "m", by: "K\u202eim", scripts: 1e9, stopped: -4, examples: 2, passed: 7, failed: [null, { part: "../x", n: 1, error: "a" }, { part: "s_1", n: 2, error: { type: "img" } }, { part: "s_2", n: 1.5, error: "b" }, { part: "s_3", n: 4, error: `a\u0000b\n${"c".repeat(900)}` }] })], undefined);
    expect(r).toMatchObject({ by: "Kim", scripts: 300, stopped: 2, examples: 2, passed: 2, failed: [{ part: "s_1", n: 2, error: "" }, { part: "s_3", n: 4 }] });
    expect(r?.failed[1]?.error).toHaveLength(200);
  });
});

describe("in words", () => {
  const page: Snippet[] = [newSnippet("text", "a"), { ...newSnippet("script", "b"), id: "s_0" }];
  const from = (by: string, over: Partial<TeamRun> = {}): TeamRun => ({ ...run({ mark: pageMark(page) }), key: by, page: "w_1", at: 1, by, mine: false, waiting: false, ...over });
  it("says one person's run on one line, by where the snippet is now", () => {
    expect(runSaid(from("Kim"), page)).toBe("Ran for Kim");
    expect(runSaid(from("Sam", { mine: true }), page)).toBe("Ran for you");
    expect(runSaid(from("Sam", failing("x is not defined")), page)).toBe("Snippet 2 failed for Sam: x is not defined");
    expect(runSaid(from("Sam", failing("")), [])).toBe("Snippet 1 failed for Sam");
    expect(runSaid(from("Sam", failing("a", "b")), page)).toBe("2 snippets failed for Sam");
    expect(runSaid(from("Sam", { examples: 3, passed: 2 }), page)).toBe("1 of 3 examples failed for Sam");
    expect([countsSaid(run({ scripts: 1 })), countsSaid(run({ ...failing("a"), examples: 1, passed: 1 }))]).toEqual(["1 snippet ran", "1 of 3 snippets failed, 1 of 1 example passed"]);
  });
  it("sums up several people, those of the page as it is now first", () => {
    const old = { mark: "old" }, title = (...runs: TeamRun[]) => summaryOf(runs, page).title;
    expect(title(from("Kim"), from("Lee", old))).toBe("Ran for Kim");
    expect(title(from("Kim"), from("Lee"))).toBe("Ran for Kim and Lee");
    expect(title(from("Kim"), from("Sam", failing("a")), from("Lee"), from("Ann"), from("Bo"))).toBe("Failed for Sam. Ran for Kim, Lee and 2 others");
    expect(summaryOf([from("Kim", old), from("Lee", old)], page)).toEqual({ title: "Ran for Kim and Lee", older: true });
  });
});

describe("a Moldable from before this", () => {
  let close: (() => void)[] = [];
  afterEach(() => { for (const f of close) f(); close = []; });
  it("does not see how a page ran as a pin, and leaves it there when it pins and removes", async () => {
    const net = portal(), kim = await openTeamPins(device(teamScope("member", "Kim"), net));
    // Its room, as version 0.17 opens it, by the same person on another computer.
    const old: CollabRoom<unknown, never> = await device(teamScope("member", "Kim"), net).room<unknown, never>(PINS_ROOM, { scope: "team", presenceMs: 0, validate: pinProblem });
    close = [() => kim.close(), () => old.close()];
    await kim.shareRun("w_1", runEntry(run()));
    const key = runKey("usr_kim", "w_1"), pin = pinKey("usr_kim", "w_1", "s_1");
    expect(kim.runs).toMatchObject([{ key, by: "Kim", mine: true }]);
    expect(old.entries()).toEqual([]);
    await old.batch([{ op: "set", id: pin, value: { ...entryOf(text("x"), "x"), by: "Kim" } }]);
    expect(kim.pins).toHaveLength(1);
    await old.remove(pin);
    expect(Object.keys(net.live())).toEqual([key]);
    // Opened again, now with the entry there from the start.
    const again = await device(teamScope("member", "Lee"), net).room<unknown, never>(PINS_ROOM, { scope: "team", presenceMs: 0, validate: pinProblem });
    close.push(() => again.close());
    expect(again.entries()).toEqual([]);
    expect(kim.runs).toHaveLength(1);
  });
});
