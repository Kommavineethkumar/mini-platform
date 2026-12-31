import { expect, it } from "vitest";
import { stdlib } from "../src/builtins";
import { Interpreter } from "../src/interp";

const val = async (src: string): Promise<unknown> => { const r = await new Interpreter(stdlib()).run(src); if (!r.ok) throw new Error(r.error.message); return r.value; };

it("groups a list, as sums over a table begin", async () => {
  expect(await val("const by = Object.groupBy([{ c: 'Oslo', n: 2 }, { c: 'Rome', n: 3 }, { c: 'Oslo', n: 5 }], (r) => r.c); Object.entries(by).map(([c, rows]) => [c, rows.reduce((s, r) => s + r.n, 0)])")).toEqual([["Oslo", 7], ["Rome", 3]]);
  expect(await val("Object.keys(Object.groupBy(['a'], () => '__proto__'))")).toEqual(["__proto__"]);
});
