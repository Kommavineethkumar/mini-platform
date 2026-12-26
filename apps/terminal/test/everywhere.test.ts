// One command in several projects: the rules (src/desk/everywhere.ts). The app around them is in everywhere-app.ui.test.tsx.
import { describe, expect, it } from "vitest";
import {
  AT_ONCE, again, allWorked, begin, detail, endOf, isOver, lastLine, leavesNothing, leftover, offered, runnable, sentence, stateWords, stop, tabWords, turns, withRow, type Row, type Run,
} from "../src/desk/everywhere";

const NAMES: Record<string, string> = { a: "Shop", b: "Trip", c: "Blog", d: "Docs", e: "Maps", f: "Mail" };
const name = (id: string) => NAMES[id] ?? "";
const run = (...ids: string[]): Run => begin("git pull  ", "w", ids.map((id) => ({ id, folder: `/w/${id}` })));
const set = (r: Run, next: Record<string, Partial<Row>>): Run => Object.entries(next).reduce((x, [id, n]) => withRow(x, id, n), r);
const row = (n: Partial<Row>): Row => ({ id: "a", folder: "/a", state: "running", ...n });

describe("whose turn it is", () => {
  it("runs four at a time, and the next when one ends", () => {
    let r = run("a", "b", "c", "d", "e", "f");
    expect([r.command, AT_ONCE, turns(r)]).toEqual(["git pull", 4, ["a", "b", "c", "d"]]);
    r = set(r, { a: { state: "starting" }, b: { state: "running" }, c: { state: "running" }, d: { state: "running" } });
    expect(turns(r)).toEqual([]);
    r = set(r, { c: { state: "failed", exit: 1 } });
    expect(turns(r)).toEqual(["e"]);
    r = set(r, { a: { state: "unrun" }, e: { state: "running" } });
    expect([turns(r), isOver(r)]).toEqual([["f"], false]);
  });
  it("a shell that never says how it ended holds no turn, and its row stays at Running", () => {
    const r = set(run("a", "b", "c", "d", "e"), { a: { state: "running", untold: true }, b: { state: "running" }, c: { state: "running" }, d: { state: "running" } });
    expect(turns(r)).toEqual(["e"]);
    expect([stateWords(r.rows[0] as Row), detail(r.rows[0] as Row)]).toEqual(["Running", "This shell does not say when a command ends. Open it to look"]);
    const all = set(run("a", "b"), { a: { state: "running", untold: true }, b: { state: "done" } });
    expect([isOver(all), allWorked(all), sentence(all, name)]).toEqual([true, false, "1 of 2 done"]);
  });
});

describe("how it ended", () => {
  it("only exit code 0 is Done", () => {
    const say = (exit: number | null, ms?: number, r = row({})) => stateWords({ ...r, ...endOf(r, exit, ms) });
    expect([say(0, 12_400), say(0, 400), say(0, 125_000), say(0)]).toEqual(["Done in 12 s", "Done in under 1 s", "Done in 2 m 5 s", "Done"]);
    expect([say(1, 5), say(127, 5), say(null, 5), say(130, 5), say(143, 5)]).toEqual(["Failed (exit 1)", "Failed (exit 127)", "Stopped", "Stopped", "Stopped"]);
    // npm answers an interrupt with 1; and what was done before the interrupt came is done.
    expect([say(1, 5, row({ stopping: true })), say(0, 1000, row({ stopping: true }))]).toEqual(["Stopped", "Done in 1 s"]);
  });
  it("Stop interrupts what runs and lets nothing that waits begin", () => {
    const { run: r, interrupted } = stop(set(run("a", "b", "c", "d"), { a: { state: "done" }, b: { state: "running", session: "s" }, c: { state: "starting" } }));
    expect(interrupted.map((x) => x.id)).toEqual(["b"]);
    expect(r.rows.map(stateWords)).toEqual(["Done", "Stopping", "Stopped", "Stopped"]);
    expect([turns(r), isOver(r)]).toEqual([[], false]);
  });
  it("runs again only where it went wrong, in the terminal it has there", () => {
    const r = again(set(run("a", "b", "c", "d"), {
      a: { state: "done", session: "s1" }, b: { state: "failed", exit: 1, session: "s2", used: true, cwd: "/b", took: 5, line: "no", startedAt: 1 }, c: { state: "unrun", why: GONE }, d: { state: "failed", exit: 2, session: "s4", closed: true },
    }));
    expect(r.rows.map((x) => x.state)).toEqual(["done", "waiting", "waiting", "waiting"]);
    expect(r.rows[1]).toEqual({ id: "b", folder: "/w/b", state: "waiting", session: "s2", used: true, cwd: "/b" });
    expect(r.rows[3]?.session).toBeUndefined();
  });
});
const GONE = "Its folder is gone or can't be opened";

it("says it in a sentence, and in the row of tabs", () => {
  const three = run("a", "b", "c"), said = (n: Record<string, Partial<Row>>, r = three) => { const x = set(r, n); return [sentence(x, name), tabWords(x)]; };
  expect(said({})).toEqual(["Running in 3 projects", "Running in 3 projects"]);
  expect(said({ a: { state: "running" } })).toEqual(["Running in 3 projects", "Running in 3 projects"]);
  expect(said({ a: { state: "done" }, b: { state: "failed" }, c: { state: "running" } })).toEqual(["1 of 3 done, Trip failed", "Running in 3 projects, 1 failed"]);
  expect(said({ a: { state: "done" }, b: { state: "failed" }, c: { state: "done" } })).toEqual(["2 of 3 done, Trip failed", "Ran in 3 projects, 1 failed"]);
  expect(said({ a: { state: "failed" }, b: { state: "failed" }, c: { state: "stopped" } })).toEqual(["0 of 3 done, Shop and Trip failed, Blog stopped", "Ran in 3 projects, 2 failed, 1 stopped"]);
  expect(said({ a: { state: "failed" }, b: { state: "failed" }, c: { state: "failed" } })).toEqual(["0 of 3 done, 3 failed", "Ran in 3 projects, 3 failed"]);
  expect(said({ a: { state: "unrun" }, b: { state: "done" }, c: { state: "done" } })).toEqual(["2 of 3 done, Shop not run", "Ran in 3 projects, 1 not run"]);
  expect(said({ a: { state: "done" }, b: { state: "done" }, c: { state: "done" } })).toEqual(["Done in all 3 projects", "Ran in 3 projects"]);
  expect([said({ a: { state: "done" } }, run("a")), said({ a: { state: "failed" } }, run("a"))]).toEqual([["Done in Shop", "Ran in 1 project"], ["Shop failed", "Ran in 1 project, 1 failed"]]);
  // While someone else may be looking there are no names.
  expect(sentence(set(three, { b: { state: "failed" }, a: { state: "done" } }), () => "")).toBe("1 of 3 done, 1 failed");
});

it("shows the last line that says something, with secrets out when they are covered", () => {
  expect(lastLine(["Updating 1..2", "  Fast-forward\t", "", " ─────── ", ""], false)).toBe("Fast-forward");
  expect([lastLine([], false), lastLine(["", "---"], false)]).toEqual(["", ""]);
  const line = "export SHOP_TOKEN=ghp_abcdefghijklmnopqrstuvwxyz0123456789";
  expect(lastLine([line], false)).toBe(line);
  expect(lastLine([line], true)).not.toContain("ghp_abc");
  expect(lastLine(["x".repeat(5000)], false)).toHaveLength(200);
});

it("is offered when two projects say a folder, and takes one line of plain text", () => {
  const p = (id: string, folder?: string) => ({ id, name: id, color: "", ids: new Set<string>(), ...(folder ? { folder } : {}) });
  const word = (...projects: ReturnType<typeof p>[]) => ({ workspace: "w", here: null, projects });
  expect([offered(null), offered(word(p("a", "x"), p("b"))), offered(word(p("a", "x"), p("b"), p("c", "y"))).map((x) => x.id)]).toEqual([[], [], ["a", "c"]]);
  expect(["git pull", " ls", "", "  ", "a\nb", "a\tb", "ls \u202e", "x".repeat(2001)].map(runnable)).toEqual([true, true, false, false, false, false, false, false]);
});

describe("which terminals close by themselves", () => {
  it("only after a command that is known to leave nothing running", () => {
    for (const c of ["git pull", "git status && git log | head", "pnpm install", "npm test", "npm run lint", "pnpm test:unit", "yarn", "CI=1 pnpm build 2>&1", "cd web && npm ci", "cargo test; echo ok", "ls > out.txt"]) expect([c, leavesNothing(c)]).toEqual([c, true]);
    for (const c of ["npm start", "npm run dev", "pnpm serve &", "sleep 9 & ls", "nohup ls", "./up.sh", "make", "docker compose up -d", "gradle build", "source env.sh", "(ls &)", "ls $(x)", "git daemon", "tsc -w", "node server.js", "", "unknown"]) expect([c, leavesNothing(c)]).toEqual([c, false]);
  });
  it("and never one that failed, was in front, or is closed already", () => {
    const r = run("a"), done = row({ state: "done", session: "s", used: true });
    expect(leftover(r, done)).toBe(true);
    expect([{ seen: true }, { closed: true }, { state: "failed" as const }, { state: "running" as const, untold: true }, { state: "stopped" as const }].map((n) => leftover(r, { ...done, ...n }))).toEqual([false, false, false, false, false]);
    expect(leftover({ ...r, command: "npm start" }, done)).toBe(false);
    // Stop came before anything was run in it.
    expect(leftover({ ...r, command: "npm start" }, row({ state: "stopped", session: "s", used: false }))).toBe(true);
  });
});
