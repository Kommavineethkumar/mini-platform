import { describe, expect, it } from "vitest";
import {
  asSteps, byFolder, CommandLog, endingLine, inRunOrder, listed, LOG_LIMIT, mergeReplay, ONLY_LAST, readLines, readOutput, shortCommand, type CmdEntry, type LineMark, type Rows, type Spot,
} from "../src/cmdLog";

const mark = (line: number): LineMark & { line: number; isDisposed: boolean } => ({ line, isDisposed: false, dispose() { this.isDisposed = true; this.line = -1; } });
const spot = (line: number, now = 0, extra: Partial<Spot> = {}): Spot => ({ now, cwd: "/w", col: 0, late: false, mark: () => mark(line), ...extra });
/** Run a command from its prompt at `line`, with `rows` rows of output. */
const run = (log: CommandLog, text: string | null, line: number, rows: number, exit: number | null = 0, now = 1000, extra: Partial<Spot> = {}) => {
  log.prompt(spot(line, now, extra));
  if (text !== null) log.named(text);
  const e = log.started(spot(line + 1, now, extra));
  log.finished(exit, spot(line + 1 + rows, now + 2000, extra));
  return e;
};
const entry = (over: Partial<CmdEntry> = {}): CmdEntry => ({ n: 1, command: "make", untold: null, cwd: "/w", startedAt: 0, endedAt: 5000, running: false, exit: 0, prompt: null, start: null, end: null, gap: 1, endCol: 0, ...over });

describe("what the log keeps", () => {
  it("knows a command's text, folder, times, exit code and lines", () => {
    const log = new CommandLog();
    const e = run(log, "npm test", 10, 5, 1);
    expect(e).toMatchObject({ command: "npm test", untold: null, cwd: "/w", startedAt: 1000, endedAt: 3000, running: false, exit: 1 });
    expect(log.commandLine(e)).toBe(10);
    expect(log.span(e, 99)).toEqual({ from: 11, to: 16, endCol: 0, cut: false });
  });

  it("drops the text of a line that is not to be kept or looks like a secret, and never holds it", () => {
    const log = new CommandLog();
    log.named("  deploy --now"); log.noKeep();
    log.started(spot(1)); log.finished(0, spot(2));
    run(log, "export API_KEY=hunter2", 3, 0);
    run(log, "curl -H 'Authorization: Bearer abc' x", 5, 0);
    log.started(spot(7)); log.named("late secret"); log.noKeep(); // fish names it after the start mark
    expect(log.entries.map((e) => [e.command, e.untold])).toEqual(Array(4).fill([null, "private"]));
    expect(JSON.stringify(log.entries)).not.toMatch(/deploy|hunter2|abc|late secret/);
    expect(shortCommand(log.entries[0] ?? entry())).toBe("Command not kept");
  });

  it("takes the name before or after the start mark, and says so when there is none", () => {
    const log = new CommandLog();
    log.started(spot(1)); log.named("ls -la\r\n"); log.finished(0, spot(3));
    log.started(spot(4)); log.finished(0, spot(5));
    log.named("for i in 1 2\ndo echo \u001b[31m$i\ndone"); log.started(spot(6));
    expect(log.entries.map((e) => e.command)).toEqual(["ls -la", null, "for i in 1 2\ndo echo [31m$i\ndone"]);
    expect(log.entries[1]?.untold).toBe("unnamed");
    expect(shortCommand(log.entries[2] ?? entry())).toBe("for i in 1 2 …");
  });

  it("does not keep a line the shell had to cut, since half a command is another command", () => {
    const log = new CommandLog();
    const line = `rm -rf ${"/tmp/a".repeat(1000)}`;
    const e = run(log, line.slice(0, 4096), 0, 0);
    expect(e).toMatchObject({ command: null, untold: "long" });
    expect(shortCommand(e)).toBe("Command too long to list");
    expect(run(log, line.slice(0, 4095), 2, 0).command).toHaveLength(4095);
  });

  it("does not give a line that never started to the next command", () => {
    const log = new CommandLog();
    log.prompt(spot(0)); log.named("rm x");
    log.prompt(spot(1));
    expect(log.started(spot(2))).toMatchObject({ command: null, untold: "unnamed" });
  });

  it("ends a command that never reported its end at the next prompt or start, with no exit code", () => {
    const log = new CommandLog();
    log.named("a"); const a = log.started(spot(1, 0));
    log.prompt(spot(4, 7000));
    log.named("b"); const b = log.started(spot(5, 8000));
    log.named("c"); log.started(spot(9, 9000));
    expect(a).toMatchObject({ running: false, exit: null, endedAt: 7000 });
    expect(b).toMatchObject({ running: false, exit: null });
    expect(log.finished(0, spot(12))?.command).toBe("c");
    expect(log.finished(0, spot(13))).toBeNull(); // an end with nothing running is not a command
    expect(endingLine(a)).toBe("Stopped · 7s");
  });

  it("holds the newest 200 and lets go of the marks of the rest", () => {
    const log = new CommandLog();
    const first = run(log, "cmd 0", 0, 0);
    const m = first.start;
    for (let i = 1; i <= LOG_LIMIT + 4; i++) run(log, `cmd ${i}`, i * 2, 0);
    expect(log.entries).toHaveLength(LOG_LIMIT);
    expect(log.entries[0]?.command).toBe("cmd 5");
    expect(m?.isDisposed).toBe(true);
    const last = log.last?.start;
    log.clear();
    expect(log.entries).toHaveLength(0);
    expect(last?.isDisposed).toBe(true);
  });

  it("keeps no marks for what runs in a full-screen program", () => {
    const log = new CommandLog();
    log.named("vim x"); const e = log.started(spot(3)); log.finished(0, spot(3, 1, { mark: () => null, col: 9 }));
    expect(e.end).toBeNull();
    expect(e.endCol).toBe(0);
    expect(log.span(e, 50)).toBeNull();
  });
});

describe("where a command is", () => {
  it("finds the output by its prompt when its own first row was redrawn, and by what is left when the start scrolled away", () => {
    const log = new CommandLog();
    const a = run(log, "a", 0, 10), b = run(log, "b", 11, 10);
    b.start?.dispose();
    expect(log.span(b, 99)).toMatchObject({ from: 12, to: 22, cut: false });
    b.prompt?.dispose();
    expect(log.commandLine(b)).toBeNull();
    expect(log.span(b, 99)).toEqual({ from: 11, to: 22, endCol: 0, cut: true }); // from where the one before it ended
    a.end?.dispose();
    expect(log.span(b, 99)?.from).toBe(0);
    expect(log.goLine(b, 99)).toBe(0);
  });

  it("says a cleared command is gone, and keeps the part of an output that was above the screen", () => {
    const log = new CommandLog();
    const a = run(log, "a", 0, 40);
    a.end?.dispose();
    expect(log.span(a, 99)).toBeNull();
    const b = run(log, "b", 30, 2);
    expect(log.span(a, 99)).toEqual({ from: 1, to: 30, endCol: 0, cut: true });
    for (const m of [b.prompt, b.start, b.end]) m?.dispose();
    expect(log.goLine(b, 99)).toBeNull();
  });

  it("knows which command the top of the screen is inside, and only while scrolled back", () => {
    const log = new CommandLog();
    const a = run(log, "a", 0, 50), quiet = run(log, "true", 51, 0);
    log.prompt(spot(52)); log.named("tail -f x"); const c = log.started(spot(53));
    const at = (top: number, base = 100) => log.reading(top, base, 120);
    expect(at(0)).toBeNull(); // the command's own line is the top row
    expect(at(1)).toBe(a);
    expect(at(50)).toBe(a);
    expect(at(51)).toBeNull();
    expect(at(52)).toBeNull();
    expect(at(60)).toBe(c);
    expect(at(100)).toBeNull(); // at the bottom
    expect(quiet.running).toBe(false);
  });
});

describe("a replay of the screen", () => {
  it("keeps times and numbers of the commands it repeats, and lists none of them twice", () => {
    const log = new CommandLog();
    run(log, "old", 0, 1, 0, 1000); run(log, "npm test", 2, 1, 1, 5000);
    log.named("npm run dev"); const dev = log.started(spot(5, 9000));
    const numbers = log.entries.map((e) => e.n);
    log.wipe();
    expect(log.entries).toHaveLength(0);
    // The host's copy starts in the middle of the second command, so its name is missing; the last one has ended meanwhile.
    log.started(spot(0, 99_000, { late: true, cwd: "/" })); log.finished(1, spot(1, 99_000, { late: true }));
    log.named("npm run dev"); log.started(spot(2, 99_000, { late: true })); log.finished(0, spot(9, 99_000, { late: true }));
    log.named("ls"); log.started(spot(10, 99_000, { late: true })); log.finished(0, spot(11, 99_000, { late: true }));
    log.replayed();
    expect(log.entries.map((e) => [e.command, e.startedAt, e.endedAt, e.exit])).toEqual([
      ["old", 1000, 3000, 0], ["npm test", 5000, 7000, 1], ["npm run dev", 9000, null, 0], ["ls", null, null, 0],
    ]);
    expect(log.entries.slice(0, 3).map((e) => e.n)).toEqual(numbers);
    expect(log.goLine(log.entries[0] ?? dev, 99)).toBeNull(); // no longer in the terminal
    expect(log.goLine(log.entries[2] ?? dev, 99)).toBe(1);
    expect(endingLine(log.entries[3] ?? dev)).toBe("Done"); // no times are made up
  });

  it("goes on with a command that still runs after it", () => {
    const log = new CommandLog();
    log.named("sleep 9"); log.started(spot(1, 1000));
    log.wipe();
    log.named("sleep 9"); log.started(spot(1, 50_000, { late: true }));
    log.replayed();
    const e = log.finished(0, spot(2, 10_000));
    expect(log.entries).toHaveLength(1);
    expect(e).toMatchObject({ startedAt: 1000, endedAt: 10_000 });
  });

  it("keeps a command running when the replay starts inside its output, and learns how it ended", () => {
    const late = { late: true };
    const log = new CommandLog();
    log.named("make"); const make = log.started(spot(1, 1000));
    log.wipe(); log.replayed(); // only its output fits in the replay
    expect(log.last).toBe(make);
    expect(make).toMatchObject({ running: true, startedAt: 1000 });
    expect(log.finished(2, spot(40, 9000))).toBe(make);
    expect(make).toMatchObject({ running: false, exit: 2, endedAt: 9000 });
    expect(log.span(make, 99)).toEqual({ from: 0, to: 40, endCol: 0, cut: true });

    log.named("npm test"); const test = log.started(spot(41, 10_000));
    log.wipe();
    log.finished(1, spot(5, 20_000, late)); log.prompt(spot(5, 20_000, late)); // it ended meanwhile
    log.replayed();
    expect(log.entries.map((e) => [e.command, e.running, e.exit])).toEqual([["make", false, 2], ["npm test", false, 1]]);
    expect(test.endedAt).toBeNull();
    log.named("ls"); log.started(spot(6)); log.finished(0, spot(7));
    expect(log.entries.map((e) => e.command)).toEqual(["make", "npm test", "ls"]);
  });

  it("lines up repeated commands by the longest run that fits, and survives a second wipe before the replay came", () => {
    const old = ["x", "x", "y"].map((command, i) => entry({ command, n: i + 1, startedAt: i }));
    const fresh = ["x", "y", "z"].map((command, i) => entry({ command, n: 10 + i, startedAt: null }));
    expect(mergeReplay(old, fresh).map((e) => [e.n, e.command, e.startedAt])).toEqual([[1, "x", 0], [2, "x", 1], [3, "y", 2], [12, "z", null]]);
    expect(mergeReplay(old, []).map((e) => e.n)).toEqual([1, 2, 3]);
    const log = new CommandLog();
    run(log, "a", 0, 1); log.wipe(); log.wipe(); log.replayed();
    expect(log.entries.map((e) => e.command)).toEqual(["a"]);
  });
});

describe("reading the output", () => {
  const rows = (...lines: (string | [string])[]): Rows => ({
    getLine: (i) => {
      const l = lines[i];
      if (l === undefined) return undefined;
      const text = typeof l === "string" ? l : l[0];
      return { isWrapped: typeof l !== "string", translateToString: (trim, from = 0, to = 10) => (trim ? text.replace(/ +$/, "") : text.padEnd(10)).slice(from, to) };
    },
  });
  it("joins wrapped rows, leaves out the prompt on its last row, and takes an unfinished last line", () => {
    const buf = rows("0123456789", ["abc"], "", "second", "$ next");
    expect(readLines(buf, { from: 0, to: 4, endCol: 0, cut: false })).toEqual(["0123456789abc", "", "second"]);
    expect(readOutput(rows("no newline$"), { from: 0, to: 0, endCol: 9, cut: false })).toBe("no newlin");
    expect(readOutput(buf, { from: 4, to: 4, endCol: 0, cut: false })).toBe("");
    expect(readLines(buf, { from: 0, to: 4, endCol: 0, cut: false }, 3)).toEqual(["", "second"]);
    // Cut inside a wrapped line: the rest of that line is not a line of its own.
    expect(readLines(buf, { from: 0, to: 4, endCol: 0, cut: false }, 4)).toEqual(["", "second"]);
  });
});

describe("for sharing alone", () => {
  it("holds the last command and lets go of the one before, marks and all, as soon as the next starts", () => {
    const log = new CommandLog();
    const all = [run(log, "a", 0, 1), run(log, "b", 3, 1), run(log, "c", 6, 1)];
    log.limit = ONLY_LAST;
    const gone = (e: CmdEntry) => [e.prompt, e.start, e.end].every((m) => (m as ReturnType<typeof mark> | null)?.isDisposed !== false);
    expect(log.entries.map((e) => e.command)).toEqual(["c"]);
    expect(all.map(gone)).toEqual([true, true, false]);
    log.prompt(spot(9)); log.named("d"); log.started(spot(10));
    expect(log.entries.map((e) => e.command)).toEqual(["d"]);
    expect(all.map(gone)).toEqual([true, true, true]);
    log.wipe();
    run(log, "d", 0, 1); run(log, "e", 2, 1);
    log.replayed(); // a replay brings no more back
    expect(log.entries).toHaveLength(1);
    log.limit = LOG_LIMIT;
    run(log, "f", 4, 1);
    expect(log.entries).toHaveLength(2);
  });
});

describe("the list", () => {
  const list = [entry({ n: 1, command: "npm test", exit: 1 }), entry({ n: 2, command: "cd web", cwd: "/w" }), entry({ n: 3, command: "npm run build", cwd: "/w/web" }), entry({ n: 4, command: null, untold: "private", exit: 2, cwd: "/w/web" })];
  it("is newest first, filters failures and matches every word", () => {
    expect(listed(list).map((e) => e.n)).toEqual([4, 3, 2, 1]);
    expect(listed(list, { failedOnly: true }).map((e) => e.n)).toEqual([4, 1]);
    expect(listed(list, { query: " NPM bui" }).map((e) => e.n)).toEqual([3]);
  });
  it("names the folder when it changes, and not when there is only one", () => {
    expect(byFolder(listed(list), list).map((g) => [g.folder, g.rows.length])).toEqual([["/w/web", 2], ["/w", 2]]);
    expect(byFolder(listed(list.slice(0, 2)), list.slice(0, 2)).map((g) => g.folder)).toEqual([null]);
  });
  it("puts a selection in run order without the ones that have no text", () => {
    expect(inRunOrder(list, new Set([4, 3, 1]))).toEqual(["npm test", "npm run build"]);
  });
  it("writes steps as Markdown whose code survives backticks and several lines", () => {
    expect(asSteps(["npm ci", "echo `date`", "for i in a\ndo\n  echo $i\ndone"])).toBe(
      "1. `npm ci`\n2. `` echo `date` ``\n3. ```sh\n   for i in a\n   do\n     echo $i\n   done\n   ```");
  });
});
