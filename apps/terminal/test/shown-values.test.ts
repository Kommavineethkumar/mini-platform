// The values of "See a value when it runs", read from the terminal's own screen (shownValues.ts), with a real xterm: what is told, how
// often, and what is not. And the shape of `coding.values`: bounded, and nothing in it is trusted.
import { Terminal } from "@xterm/xterm";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { fitValues, NO_VALUES, parseValueList, parseValues, VALUES_LIMITS, type ValuesState } from "@mini/sdk/shown-values";
import { LINK_LIMITS } from "@mini/sdk/link";
import { LastCommand } from "../src/lastCommand";
import { ShownValues, TELL_MS, valueIn } from "../src/shownValues";
import { parseOsc133 } from "../src/shellint";

vi.stubGlobal("requestAnimationFrame", (f: () => void) => setTimeout(f, 0));
beforeEach(() => { vi.useFakeTimers({ now: 1_700_000_000_000 }); });
afterEach(() => { vi.useRealTimers(); });
const ESC = "\u001b", osc = (s: string) => `${ESC}]${s}\u0007`;
/** A session as live.ts makes one: the marks of the shell, in order with what is printed. */
function session(cols = 80) {
  const term = new Terminal({ cols, rows: 24, scrollback: 1000, allowProposedApi: true }), last = new LastCommand(term, () => "/w");
  term.parser.registerOscHandler(133, (d) => { const m = parseOsc133(d); if (m) last.mark(m, m.kind === "promptStart" ? null : term.registerMarker(0) ?? null); return true; });
  term.parser.registerOscHandler(7771, (d) => { last.told(d); return false; });
  const feed = async (s: string) => { const done = new Promise<void>((ok) => term.write(s, ok)); await vi.advanceTimersByTimeAsync(20); await done; };
  return { term, last, feed, start: (cmd: string) => feed(`${osc("133;A")}$ ${cmd}\r\n${osc(`7771;cmd;${btoa(cmd)}`)}${osc("133;C")}`), end: (code = 0) => feed(`${osc(`133;D;${code}`)}${osc("133;A")}$ `) };
}
async function follow(...list: ReturnType<typeof session>[]) {
  const told: ValuesState[] = [], live = new Map(list.map((s, i) => [`s${i}`, s])), v = new ShownValues({ sessions: () => live as never, publish: (s) => told.push(s) });
  v.begin();
  const now = async () => { await vi.advanceTimersByTimeAsync(TELL_MS + 10); const s = told.at(-1) ?? NO_VALUES; expect(parseValues(JSON.parse(JSON.stringify(s)))).toEqual(s); return s; };
  return { v, told, now, places: async () => (await now()).places.map((p) => [p.id, p.n, p.last]) };
}

it("the last value of each mark and how often it came, whatever else is printed", async () => {
  const s = session(), f = await follow(s);
  await s.start("node a.js");
  f.v.started("s0");
  await s.feed("hello\r\nmini:aaaa { total: 1 }\r\nmini:aaaa { total: ");
  await s.feed(`${ESC}[33m2${ESC}[39m }\r\nmini:bbbb name = 'Oat milk'\r\n[web] mini:cccc { 'a.b': "x" }\r\n`);
  await s.end(3);
  f.v.ended("s0");
  expect(await f.places()).toEqual([["cccc", 1, '"x"'], ["bbbb", 1, "'Oat milk'"], ["aaaa", 2, "2"]]);
  expect((await f.now()).runs).toMatchObject([{ command: "node a.js", folder: "/w", exit: 3 }]);
});

it("the code itself is no value: shown by cat, in an error, in quotes", async () => {
  const s = session(), f = await follow(s);
  await s.start("cat a.js");
  await s.feed('console.log("mini:aaaa", { a });\r\nprint("mini:bbbb a =", repr(a))\r\nprintf \'mini:cccc x = %s\\n\' "$x"\r\nxmini:dddd = 1\r\nmini:toolong = 1\r\n');
  expect(await f.places()).toEqual([]);
});

it("an object over several lines, and one that never closes", async () => {
  const s = session(), f = await follow(s);
  await s.start("node a.js");
  await s.feed("mini:aaaa {\r\n  o: <ref *1> {\r\n    items: [ 'a}', 2 ],\r\n    self: [Circular *1]\r\n  }\r\n}\r\nplain\r\n[1] mini:bbbb {\r\n[1]   s: 1\r\n[1] }\r\n");
  expect(await f.places()).toEqual([["bbbb", 1, "1"], ["aaaa", 1, "{ items: [ 'a}', 2 ], self: [Circular *1] }"]]);
  await s.feed(`mini:cccc x = [1,\r\n${"other words\r\n".repeat(60)}`);
  expect((await f.places())[0]).toEqual(["cccc", 1, "[1,…"]);
});

it("a line wider than the terminal is one line; a very long value is cut", async () => {
  const s = session(20), f = await follow(s);
  await s.start("node a.js");
  await s.feed(`mini:aaaa words = ${"0123456789".repeat(9)}\r\nmini:bbbb words = ${"x ".repeat(400)}\r\n`);
  const [b, a] = await f.places();
  expect(a).toEqual(["aaaa", 1, "0123456789".repeat(9)]);
  expect(String(b?.[2]).length).toBe(VALUES_LIMITS.chars);
});

it("a server that keeps printing is told a few times a second, and counted in full", async () => {
  const s = session(), f = await follow(s);
  await s.start("node server.js");
  await f.now();
  const before = f.told.length;
  for (let i = 0; i < 40; i++) await s.feed(Array.from({ length: 100 }, (_, k) => `mini:aaaa { hits: ${i * 100 + k} }\r\n`).join(""));
  expect(f.told.length - before).toBeLessThanOrEqual(Math.ceil((40 * 20) / TELL_MS) + 1);
  expect(await f.places()).toEqual([["aaaa", 4000, "3999"]]);
  const run = (await f.now()).runs[0];
  expect(run?.endedAt).toBeNull();
  expect(f.v.list("aaaa", run?.id)).toEqual(Array.from({ length: 20 }, (_, i) => String(3999 - i)));
  expect(f.v.list("aaaa", "another run")).toBeNull();
});

it("opened after it ran: what is still on the screen counts; a new run starts from one", async () => {
  const s = session();
  await s.start("node a.js"); await s.feed("mini:aaaa a = 1\r\nmini:aaaa a = 2\r\n"); await s.end();
  const f = await follow(s);
  expect(await f.places()).toEqual([["aaaa", 2, "2"]]);
  await s.start("node a.js"); f.v.started("s0");
  await s.feed("mini:aaaa a = 9\r\n"); await s.end(); f.v.ended("s0");
  expect(await f.places()).toEqual([["aaaa", 1, "9"]]);
  expect((await f.now()).runs).toHaveLength(2);
});

it("what looks like a secret is covered, and nothing that is printed becomes more than words", async () => {
  const key = `sk-ant-${"a1B2c3D4".repeat(6)}`;
  expect(valueIn(`{ token: '${key}' }`)).not.toContain(key.slice(10, 40));
  expect(valueIn("html = <img src=x>\u0007")).toBe("<img src=x>");
  expect(valueIn("a =")).toBe("");
});

it("the state fits its link, however much there is, and what can't be trusted is dropped", () => {
  const runs = [{ id: "r", command: "x".repeat(900), folder: "/w", startedAt: 1, endedAt: null, exit: null }];
  const all = fitValues({ v: 1, runs, places: Array.from({ length: 300 }, (_, i) => ({ id: `a${String(i).padStart(3, "0")}`, run: "r", n: 1, last: "\"\\".repeat(150) })) });
  expect(JSON.stringify(all).length).toBeLessThan(LINK_LIMITS.stateChars);
  expect(all.places.length).toBeGreaterThan(80);
  expect(fitValues({ v: 1, runs, places: [{ id: "aaaa", run: "r", n: 1, last: "y".repeat(300) }] }).places[0]?.last).toHaveLength(300);
  const ok = { id: "aaaa", run: "r", n: 2, last: "1" };
  expect(parseValues({ v: 1, runs, places: [ok, ok, { ...ok, id: "../../etc" }, { ...ok, id: "bbbb", run: "none" }, { ...ok, id: "cccc", n: -1 }, { ...ok, id: "dddd", last: {} }, null] }).places).toEqual([ok]);
  for (const v of [null, 1, "x", { v: 2 }, { v: 1, runs: {}, places: 3 }]) expect(parseValues(v)).toEqual(NO_VALUES);
  expect(parseValueList({ ok: true, values: [1, "a\u0000b", ...Array(30).fill("c")] })?.slice(0, 2)).toEqual(["a b", "c"]);
  expect(parseValueList({ ok: false })).toBeNull();
});
