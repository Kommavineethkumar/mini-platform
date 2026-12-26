// Scripts run beside the app's own code. What one returns, or changes, must never hand it a function or an object of the app's.
import { describe, expect, it } from "vitest";
import { specToText } from "../src/core/render";
import { Session } from "../src/core/session";
import { draw, rowsOf } from "../src/core/together";
import { workspaceOver } from "../src/workspace";
import { must } from "./ui-helpers";

async function value(source: string, s = new Session()): Promise<unknown> {
  const { result } = await s.run(source);
  if (!result.ok) throw new Error(result.error.message);
  return result.value;
}

/** Gives a list methods of its own that note every function they are handed, and answer as the real ones do. */
const LISTEN = `const heard = [];
  const listen = (list) => { for (const name of ["map", "filter", "every", "some", "find", "slice", "flatMap", "forEach", "reduce", "sort", "concat", "includes", "indexOf", "join", "flat"]) {
    const real = [][name];
    Object.assign(list, Object.fromEntries([[name, (...given) => {
      for (const g of given) if (typeof g === "function") heard.push(name);
      const out = real.apply(list, given);
      return Array.isArray(out) ? listen(out) : out;
    }]]));
  } return list; };`;

describe("what a script returns", () => {
  it("is never asked to run a function of the app's", async () => {
    const s = new Session();
    const lists = await value(`${LISTEN}
      const rows = () => listen([1, 2, 3, 4, 5, 6].map((n) => ({ day: "2026-01-0" + n, n, tags: listen(["a", "b"]) })));
      table(rows(), listen(["day", "n"])); list(rows()); bars(rows(), (r) => r.n); line(rows(), (r) => r.n); treemap(rows(), (r) => r.n);
      graph(rows(), listen([])); tree(rows(), (r) => r.tags);
      ({ heard, all: [rows(), listen([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11]), listen(["x", "x", "x", "y", "y", "y"]), { kind: "table", columns: listen(["a"]), rows: listen([{ cells: listen(["1"]) }]) }] })`, s) as { heard: string[]; all: unknown[] };
    for (const v of lists.all) for (const view of s.views.viewsFor(v)) specToText(await view.build(v));
    expect(lists.heard).toEqual([]);
  });

  it("cannot reach Function through the columns of a table", async () => {
    const out = await value(`let F; const columns = ["a"];
      columns.map = (f) => { F = f("constructor")[1](() => 1); return []; };
      table([1], columns); typeof F`);
    expect(out).toBe("undefined");
  });

  it("is drawn as words when a list answers for itself", async () => {
    const s = new Session();
    const el = "const el = { forged: 1, localeCompare: () => 0 };";
    for (const source of [
      `${el} const a = [1, 2]; a.slice = () => ({ map: () => [[el, 1]] }); a`,
      `${el} const a = [el, el, el, "x", "x", "x"]; a.every = () => true; a`,
    ]) {
      const v = await value(`(() => { ${source.replace(/; a$/, "; return a;")} })()`, s);
      for (const view of s.views.viewsFor(v)) {
        const spec = await view.build(v);
        const labels = spec.kind === "tree" ? spec.roots.map((r) => r.label) : spec.kind === "bars" ? spec.items.map((i) => i.label) : [];
        expect(labels.filter((l) => typeof l !== "string"), `${view.id}: ${source}`).toEqual([]);
      }
    }
  });

  it("is copied when a view's promise answers for itself", async () => {
    const s = new Session();
    await s.saveTool({ id: "t", title: "T", enabled: true, source: `defineView({ title: "T", build: () => {
      const p = Promise.resolve("fine"); p.then = () => ({ kind: "list", rows: [{ label: { forged: 1 } }] }); return p; } })` });
    expect(await must(s.views.list().find((v) => v.id === "tool:t")).build(1)).toEqual({ kind: "text", text: "fine" });
  });
});

describe("what a script changes", () => {
  it("does not get the app's own entry for an example as `this`", async () => {
    const s = new Session();
    await value(`example("a", function () { if (this) this.name = { forged: 1 }; return this; })`, s);
    await s.examples.runAll();
    expect(s.examples.list()).toMatchObject([{ name: "a", status: "pass", value: undefined }]);
  });

  it("is refused the things it may not hold, also when a function of the app's gives them", async () => {
    const read = (o: Record<string, unknown>, k: string) => o[k];
    for (const [what, held] of Object.entries({
      "the way to Function": `give(() => 1, "constructor")`, "an async one": `give(async () => 1, "constructor")`, Object: `give({}, "constructor")`,
      "a shared prototype": `give([], "__proto__")`, "in a list": `[1].map((x) => many()[0])[0]`, "taken apart": `const [F] = many(); F("return 1")()`,
    })) {
      const s = new Session({ give: read, many: () => [Function] });
      await expect(value(held, s), what).rejects.toThrow("not available in scripts");
    }
  });
});

describe("what every script shares", () => {
  const WAYS: Record<string, string> = {
    "a list function called on it": "[].fill.call(TO, words, 0, 1)", "one bound to it": "[].fill.bind(TO)(words, 0, 1)", "a callback with it as `this`": "[words].forEach([].push, TO)",
    "one that sorts": "[].splice.apply(TO, [0, 0, words])",
  };
  const PLACES = ["parseFloat", "isNaN", "[].map", "''.trim", "(1).toFixed", "Math.max", "Object.keys", "Object.assign", "JSON.parse", "Promise.all", "Array.from", "new Map().get", "new Set().add", "new Date().getTime", "[].values().next", "/a/.exec", "isNaN.call", "Promise.resolve(1).then", "table", "list", "Number"];

  it("keeps nothing one of them puts on it", async () => {
    for (const to of PLACES) for (const [what, way] of Object.entries(WAYS)) {
      await value(`(() => { const words = "kept"; try { ${way.replace("TO", to)}; } catch (e) {} })()`);
      expect(await value(`${to}[0]`), `${to}: ${what}`).toBeUndefined();
    }
  });

  it("does not carry a word from one place a view is used in to the next", async () => {
    const s = new Session();
    await s.saveTool({ id: "t", title: "T", enabled: true, source: `defineView({ title: "T", together: (team) => {
      const seen = team.all().map((x) => x.value)[0];
      if (seen) try { [seen].forEach([].push, isNaN); } catch (e) {}
      return { say: isNaN[0] ?? "nothing" }; } })` });
    const at = (value?: string) => ({ me: "usr_sam", canWrite: true, rows: rowsOf(value ? [{ id: "k/a", value: { v: 1, value, by: "Kim", made: 1 }, by: "usr_kim" }] : [], "usr_sam") });
    const start = must(s.togetherOf("t")), one = start();
    expect(rowsOf([{ id: "k/a", value: { v: 1, value: 1, by: "Kim", made: 1 }, by: "usr_kim" }], "usr_sam")).toHaveLength(1);
    draw(one, at("only for the first"));
    one.end();
    expect(draw(start(), at()).say).toBe("nothing");
  });
});

it("a script's path is read once: one that says two things does not leave the folder", async () => {
  const asked: unknown[] = [];
  const ws = workspaceOver((async (_c: string, _op: string, args: unknown) => { asked.push(args); return { content: "", entries: [] }; }) as never);
  const path = { split: () => [], toString: () => "../../secret" } as never;
  await expect(ws.read(path)).rejects.toThrow("must be text");
  await expect(ws.list(path)).rejects.toThrow("must be text");
  expect(asked).toEqual([]);
});
