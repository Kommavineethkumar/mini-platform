import { describe, expect, it } from "vitest";
import { FIRST, byCommand, byDay, byHour, failing, folders, grown, mostUsed, outcome, pick, slowest, staysOpen, toSave, totals } from "../src/insights/model";
import { Clock, InsightsRecord, KEEP_DAYS, MAX_RUNS, MAX_TEXT, type Run, bounded, read, write } from "../src/insights/record";

const NOW = new Date(2026, 11, 26, 15, 30).getTime(), MIN = 60_000, DAY = 86_400_000;
const run = (command: string, over: Partial<Run> = {}): Run => ({ command, folder: "/w/shop", at: NOW - MIN, ms: 1000, exit: 0, ...over });
/** One run a minute with these times, the last one just now. */
const series = (command: string, times: number[], over: Partial<Run> = {}) => times.map((ms, i) => run(command, { ms, at: NOW - (times.length - i) * MIN, ...over }));

describe("the record", () => {
  it("never holds a line that looks like a secret, told or read back", () => {
    const r = new InsightsRecord();
    expect(r.add(run("export API_KEY=abc"), NOW)).toBe(false);
    expect(r.add(run("curl -H 'Authorization: Bearer x'"), NOW)).toBe(false);
    expect(r.add(run("npm test"), NOW)).toBe(true);
    expect(JSON.stringify(r.pack().value)).not.toContain("abc");
    expect(read(write([run("mysql --password=hunter2"), run("ls")])).map((x) => x.command)).toEqual(["ls"]);
  });
  it("writes and reads the same runs, and leaves out what makes no sense", () => {
    const runs = [run("npm test", { exit: 1 }), run("npm test", { at: NOW, ms: null, exit: null }), run("ls", { folder: "", at: NOW })];
    expect(read(JSON.parse(JSON.stringify(write(runs))))).toEqual(runs);
    expect(write(runs).commands).toEqual(["npm test", "ls"]);
    expect(read({ v: 1, commands: ["ls", 4], folders: ["/w"], runs: [[0, 0, NOW, 5, 0], [1, 0, NOW, 5, 0], [9, 0, NOW, 5, 0], [0, 0, "x", 5, 0], null] })).toHaveLength(1);
    for (const bad of [null, undefined, "x", [], { v: 1 }]) expect(read(bad)).toEqual([]);
    expect(() => read({ v: 2, commands: [], folders: [], runs: [] })).toThrow();
  });
  it("stays small: by days, by runs and by text, the oldest first to go", () => {
    expect(bounded([run("old", { at: NOW - (KEEP_DAYS + 1) * DAY }), run("new")], NOW).map((r) => r.command)).toEqual(["new"]);
    const many = Array.from({ length: MAX_RUNS + 5 }, (_, i) => run("ls", { at: NOW - (MAX_RUNS + 5 - i) }));
    expect(bounded(many, NOW)).toHaveLength(MAX_RUNS);
    expect(bounded(many, NOW).at(-1)).toBe(many.at(-1));
    const long = Array.from({ length: 100 }, (_, i) => run(`${i} ${"x".repeat(1900)}`, { at: NOW - 100 + i }));
    const kept = bounded(long, NOW);
    expect(kept.reduce((n, r) => n + r.command.length, 0)).toBeLessThanOrEqual(MAX_TEXT);
    expect(kept.at(-1)).toBe(long.at(-1));
  });
  it("brings two views together, and what one takes out does not come back from the other", () => {
    const a = new InsightsRecord(), b = new InsightsRecord();
    let stored: Run[] = [];
    const save = (r: InsightsRecord) => { r.merge(stored, NOW); const p = r.pack(); stored = read(p.value); p.done(); };
    a.add(run("npm test", { at: NOW - 500 }), NOW); b.add(run("npm test", { at: NOW - 480 }), NOW); // both were told of the same run
    a.add(run("ls", { at: NOW - 90_000 }), NOW); b.add(run("make", { at: NOW - 80_000 }), NOW);
    save(a); save(b); save(a);
    expect(stored.map((r) => r.command)).toEqual(["ls", "make", "npm test"]);
    a.drop("make", NOW); save(a); save(b);
    expect(b.runs.map((r) => r.command)).toEqual(["ls", "npm test"]);
    const gone = a.drop(null, NOW); stored = []; save(b);
    expect(b.runs).toEqual([]);
    a.putBack(gone, NOW); save(a);
    expect(stored.map((r) => r.command)).toEqual(["ls", "npm test"]);
  });
  it("once nothing is stored any more, only this session is left", () => {
    const r = new InsightsRecord();
    r.add(run("now"), NOW);
    r.merge([run("last week", { at: NOW - 7 * DAY })], NOW);
    expect(r.runs).toHaveLength(2);
    r.onlyHere();
    expect(r.runs.map((x) => x.command)).toEqual(["now"]);
  });
  it("times a command by its own marks, whichever word comes first", () => {
    const c = new Clock();
    c.began("a", 1000); c.ended("a", 500, 1500);
    expect(c.take("a", 1510)).toBe(500);
    c.began("a", 2000); // the report before the end mark
    expect(c.take("a", 2700)).toBe(700);
    c.ended("a", 700, 2705); c.began("a", 3000); c.ended("a", 40, 3040); c.began("a", 3050); // the next one is already on
    expect(c.take("a", 3060)).toBe(40);
    c.began("b", null);
    expect(c.take("b", 9000)).toBeNull();
    expect(c.take("never seen", 9000)).toBeNull();
  });
});

describe("what it says", () => {
  it("counts a stop as neither worked nor failed, and leaves out the time of programs one stays in", () => {
    expect([0, 1, 130, null].map((exit) => outcome({ exit }))).toEqual(["ok", "failed", "stopped", "stopped"]);
    for (const c of ["vim a.ts", "sudo less /var/log/x", "ssh ana@host", "/usr/bin/top", "python3", "claude"]) expect(staysOpen(c), c).toBe(true);
    for (const c of ["python3 build.py", "node tools/x.mjs", "bash run.sh", "npm test", "viminfo", "manage.py", "topgrade"]) expect(staysOpen(c), c).toBe(false);
    expect(totals([run("npm test", { exit: 1 }), run("vim a", { ms: 9e6 }), run("npm run dev", { ms: 9e6, exit: 130 }), run("ls", { ms: null })])).toEqual({ count: 4, failed: 1, ms: 1000, timed: 1 });
  });
  it("filters by period, folder, result, day and hour", () => {
    const runs = [run("a"), run("b", { folder: "/w/api", exit: 2 }), run("c", { at: NOW - 10 * DAY }), run("d", { at: NOW - 40 * DAY })];
    const names = (f: Partial<typeof FIRST>) => pick(runs, { ...FIRST, ...f }, NOW).map((r) => r.command).join("");
    expect([names({ period: "today" }), names({ period: "7" }), names({}), names({ period: "90" })]).toEqual(["ab", "ab", "abc", "abcd"]);
    expect([names({ folder: "/w/api" }), names({ result: "failed" }), names({ hour: 15 }), names({ hour: 3 })]).toEqual(["b", "b", "abc", ""]);
    const last = byDay(runs, "7", NOW).at(-1) ?? null;
    expect(names({ span: last })).toBe("ab");
  });
  it("draws a bar a day, a week for three months, with every run in one", () => {
    const runs = [run("a"), run("a", { exit: 1 }), run("a", { at: NOW - 89 * DAY })];
    expect(byDay(runs, "30", NOW)).toHaveLength(30);
    const weeks = byDay(runs, "90", NOW);
    expect(weeks).toHaveLength(13);
    expect(weeks.reduce((n, b) => n + b.count, 0)).toBe(3);
    expect(weeks.at(-1)).toMatchObject({ count: 2, failed: 1 });
    expect(byHour(runs)[15]).toEqual({ hour: 15, count: 3, failed: 1 });
  });
  it("ranks by use and by the usual time, not by one bad run", () => {
    const all = byCommand([...series("npm test", [2000, 2100, 90_000]), ...series("make", [5000, 5200]), ...series("ls", [5, 5, 5, 5])]);
    expect(mostUsed(all).map((c) => c.command)).toEqual(["ls", "npm test", "make"]);
    expect(slowest(all).map((c) => c.command)).toEqual(["make", "npm test"]);
  });
  it("needs a few runs before it says a command often fails", () => {
    const all = byCommand([run("once", { exit: 1 }), ...series("often", [1, 1, 1], { exit: 1 }), run("often"), ...series("stopped", [1, 1, 1, 1], { exit: 130 }), run("rare", { exit: 1 }), ...series("rare", Array(9).fill(1))]);
    expect(failing(all).map((c) => c.command)).toEqual(["often"]);
  });
  it("says a command got slower only on enough runs that worked, in one folder", () => {
    const of = (...runs: Run[][]) => grown(byCommand(runs.flat())).map((g) => [g.folder, g.before, g.lately]);
    expect(of(series("b", [10e3, 11e3, 10e3, 9e3, 10e3, 20e3, 21e3, 19e3, 20e3, 22e3]))).toEqual([["/w/shop", 10e3, 20e3]]);
    expect(of(series("b", [10e3, 10e3, 10e3, 10e3, 20e3, 20e3, 20e3, 20e3, 20e3]))).toEqual([]); // nine
    expect(of(series("b", [10e3, 10e3, 10e3, 10e3, 10e3, 10e3, 10e3, 10e3, 90e3, 90e3]))).toEqual([]); // two slow ones
    expect(of(series("b", [100, 100, 100, 100, 100, 300, 300, 300, 300, 300]))).toEqual([]); // nobody notices
    expect(of(series("b", Array(6).fill(1e3)), series("b", Array(6).fill(60e3), { folder: "/w/api" }))).toEqual([]);
  });
  it("offers a long command used often, once, and not one that is a snippet", () => {
    const long = "docker compose -f dev.yml up -d", all = byCommand([...series(long, [1, 1, 1, 1]), ...series("git status", Array(9).fill(1)), ...series("cd /some/very/long/folder/name", Array(9).fill(1))]);
    expect(toSave(all, [], new Set())?.command).toBe(long);
    expect(toSave(all, [], new Set([long]))).toBeNull();
    expect(toSave(all, [{ id: "1", name: "Up", text: long, run: false }], new Set())).toBeNull();
  });
  it("tells two folders of one name apart", () => {
    expect(folders([run("a", { folder: "/w/a/web" }), run("a", { folder: "/w/b/web" }), run("a"), run("a", { folder: "" })]).map((f) => f.name).sort()).toEqual(["a/web", "b/web", "shop"]);
  });
});
