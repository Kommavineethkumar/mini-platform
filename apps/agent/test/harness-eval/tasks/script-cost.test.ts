// What a script saves (`run_script`, core/script.ts): the same job over many items done one call at a time, side by side, and by a
// script. The real loop and the real action list, with a player for the model, so the steps, the tokens and Mini's own time are
// measured; how long a real model would take is worked out from them at a fixed speed. `EVAL_REPORT=1` prints the table.
import { expect, it } from "vitest";
import type { Moves, Turn } from "./player";
import { runTask, type Score } from "./run";
import { MOVE_FARES, TASKS, type EvalTask } from "./tasks";

const find = (id: string): EvalTask => {
  const t = TASKS.find((x) => x.id === id);
  if (!t) throw new Error(`There is no task called ${id}`);
  return t;
};
const base = find("the same change to twelve entries");
const weeks = find("add up twelve files");
/** Seconds: what a model takes to begin a reply, and to write one token. Round figures, only to compare the ways with each other. */
const SPEED = { begin: 1.5, token: 1 / 70 };
const seconds = (s: Score) => s.modelCalls * SPEED.begin + s.output * SPEED.token;

const fares = (n: number): EvalTask => ({
  ...base,
  home: { spending: Array.from({ length: n * 2 }, (_, i) => ({ id: `s_${i}`, date: "2026-03-02", amount: 40 + i, what: i % 2 ? "bus fare" : "coffee", category: i % 2 ? "Transport" : "Food" })) },
  check: (w) => [{ name: `${n} changes, each the right one`, ok: w.changes.length === n && w.spending.every((s) => (s.category === "Commute") === (s.what === "bus fare")) }],
});
const update = (i: number) => ({ action: "spending.update.v1", input: { id: `s_${i * 2 + 1}`, category: "Commute" } });
const SAID = "All the bus fares are under Commute now.";
/** `at` calls in one reply of the model. */
const byHand = (n: number, at: number) => function* (m: Moves): Turn {
  yield* m.use("spending.search.v1", { query: "bus fare", limit: 500 });
  const calls = Array.from({ length: n }, (_, i) => update(i));
  for (let i = 0; i < n; i += at) yield* m.all(calls.slice(i, i + at));
  yield* m.say(SAID);
};
function* byScript(m: Moves): Turn {
  yield* m.script("Move bus fares to Commute", MOVE_FARES, ["spending.search.v1", "spending.update.v1"]);
  yield* m.say(SAID);
}
const ADD_UP = `const { entries } = await read("files.list.v1", { path: "sales" });
let sum = 0;
for (const e of entries) {
  const file = await read("files.read.v1", { path: e.path });
  sum += Number(file.preview.content.split("Total for the week: ")[1].split("\\n")[0]);
}
change("files.write.v1", { path: "sales/total.txt", content: String(sum) });
return { sum };`;
function* addUp(m: Moves): Turn {
  const done = yield* m.script("Add up the weekly totals", ADD_UP, ["files.list.v1", "files.read.v1", "files.write.v1"]);
  yield* m.say(`The twelve weeks come to ${yield* m.read(done, /"sum":(\d+)/, "sum")}.`);
}

it("a script takes a few steps however many items there are, for a fraction of the cost", async () => {
  const rows: [string, Score][] = [];
  const go = async (name: string, task: EvalTask, play: (m: Moves) => Turn) => {
    const s = await runTask({ ...task, options: { ...task.options, maxSteps: 200 } }, { play });
    expect(s.missed, name).toEqual([]);
    rows.push([name, s]);
    return s;
  };
  for (const n of [5, 12, 50]) {
    const one = await go(`${n} changes, one at a time`, fares(n), byHand(n, 1));
    const side = await go(`${n} changes, ten at a time`, fares(n), byHand(n, 10));
    const script = await go(`${n} changes, a script`, fares(n), byScript);
    expect(script.modelCalls).toBeLessThanOrEqual(4);
    expect(script.usd).toBeLessThan(one.usd);
    if (n < 12) continue;
    expect(script.modelCalls).toBeLessThanOrEqual(side.modelCalls);
    expect(script.usd).toBeLessThan(side.usd);
    expect(seconds(script)).toBeLessThan(seconds(side));
  }
  const read = await go("12 files added up, one at a time", weeks, weeks.play[0]);
  const looked = await go("12 files added up, a script", weeks, addUp);
  expect(looked.usd).toBeLessThan(read.usd / 2);
  if (!process.env.EVAL_REPORT) return;
  const line = ([name, s]: [string, Score]) => [name, s.modelCalls, s.toolCalls, s.sent, s.output, `$${s.usd.toFixed(3)}`, `${seconds(s).toFixed(0)} s`, `${s.ms} ms`].join(" | ");
  console.log(["what | model steps | tool calls | tokens sent | tokens written | cost | model time | Mini's own time", ...rows.map(line)].join("\n"));
}, 60_000);
