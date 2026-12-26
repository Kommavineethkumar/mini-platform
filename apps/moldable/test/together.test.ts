// A view people use together: what a script may do to the team's value, what a teammate's device may put there, and the room over it.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { CollabRole } from "@mini/types";
import { TOGETHER_TEMPLATES } from "../src/core/samples";
import { Session } from "../src/core/session";
import { canTogether, draw, lookedAt, MINE_MOST, plain, pressed, PRESS_MOST, ROWS_MOST, rowsOf, TryOut, valueProblem, type Json, type Place, type Running } from "../src/core/together";
import { FAST_MOST, openTeamValue, valueRoom, type TeamValue } from "../src/teamValue";
import { device, portal, teamScope } from "./teamNet";
import { must } from "./ui-helpers";

const entry = (value: unknown, over: object = {}) => ({ v: 1, value, by: "Kim", made: 1, ...over });
const row = (id: string, value: unknown, by = "usr_kim", over: object = {}) => ({ id, value: entry(value, over), by });
const place = (rows: ReturnType<typeof row>[] = [], canWrite = true): Pick<Place, "me" | "rows" | "canWrite"> => ({ me: "usr_sam", rows: rowsOf(rows, "usr_sam"), canWrite });
/** The part of a script that is used together, run as a teammate's copy is. */
async function script(source: string): Promise<Running> {
  const s = new Session(), saved = await s.saveTool({ id: "t", title: "T", enabled: true, source });
  return must(s.togetherOf("t"), saved.error)();
}
const view = (body: string) => script(`let kept; let n = 0; defineView({ title: "T", together: (team) => (${body}) });`);
/** Presses the first thing it draws. */
const press = (fn: Running, at: ReturnType<typeof place>, words?: string) => pressed(must(draw(fn, at).picks[0]?.press), at, words);

describe("what may be shared", () => {
  it("is a copy of plain data, cleaned", () => {
    const given = { a: [1, "x\u202ey\u0000", null, true], b: { c: "d" }, gone: undefined }, out = plain(given);
    expect(out).toEqual({ a: [1, "xy", null, true], b: { c: "d" } });
    expect(out).not.toBe(given);
  });

  it("is nothing that runs, nothing deep, nothing large and no name that reaches a prototype", () => {
    const deep = (n: number): unknown => (n ? [deep(n - 1)] : 1);
    const round: Record<string, unknown> = {}; round.round = round;
    for (const v of [() => 1, undefined, Number.NaN, Infinity, new Date(), new Map(), Promise.resolve(1), Symbol("x"), 1n, round, deep(5), "x".repeat(2001), Array(101).fill(1), Array(1e9), Array(60).fill("x".repeat(60)),
      JSON.parse('{"__proto__":{"forged":1}}'), { constructor: 1 }, { a: { prototype: 1 } }, { "__pro\u200bto__": { forged: 1 } }, Object.create({ inherited: 1 })]) {
      expect(() => plain(v)).toThrow();
    }
    expect(({} as { forged?: 1 }).forged).toBeUndefined();
  });

  it("is refused by the room when it is anything else, or under a key that is none", () => {
    for (const id of ["", "k/", "x/a", "k/__proto__", "k/constructor", "k/a\u202eb", "k/a\nb", `k/${"x".repeat(61)}`, "k/ a", "m/", "m/a/b", "v/usr_kim/abcdef12"]) expect(valueProblem(id, entry(1)), id).not.toBeNull();
    for (const v of [null, 1, {}, entry(1, { v: 2 }), entry(1, { by: 1 }), entry(1, { made: "x" }), entry(undefined), entry("x".repeat(3000)), entry(JSON.parse('{"a":{"__proto__":1}}'))]) expect(valueProblem("k/a", v)).not.toBeNull();
    expect([valueProblem("k/Käse & Brot", entry({ a: 1 })), valueProblem("m/usr_kim", entry("Friday"))]).toEqual([null, null]);
  });

  it("is read in the order it was put there, under the name of who wrote it, and nobody speaks for somebody else", () => {
    const rows = rowsOf([row("k/b", 2, "usr_kim", { made: 2 }), row("k/a", 1, "usr_sam", { made: 3, by: "Kim" }), row("m/usr_kim", "yes", "usr_kim", { by: "You" }), row("m/usr_lee", "no", "usr_kim"), row("m/usr_sam", "forged", "usr_kim")], "usr_sam");
    expect(rows.map(({ id, value, by, mine }) => [id, value, by, mine])).toEqual([["m/usr_kim", "yes", "A teammate", false], ["k/b", 2, "Kim", false], ["k/a", 1, "You", true]]);
  });

  it("lets nobody crowd out the others", () => {
    const flood = Array.from({ length: 2000 }, (_, i) => row(`k/f${i}`, i, "usr_mallory", { made: -i }));
    const rows = rowsOf([...flood, row("k/a", 1)], "usr_sam");
    expect([rows.length, rows.some((r) => r.id === "k/a")]).toEqual([MINE_MOST + 1, true]);
    expect(rowsOf(Array.from({ length: 900 }, (_, i) => row(`k/${i}`, i, `usr_${i % 9}`)), "usr_sam")).toHaveLength(ROWS_MOST);
  });
});

describe("a script used together", () => {
  it("gets names and values and no more: no person's id, no room, nothing of the app", async () => {
    const at = place([row("k/a", { n: 1 }), row("m/usr_kim", "yes")]);
    const d = draw(await view(`{ say: JSON.stringify([Object.keys(team), team.all(), team.people(), team.canWrite]) }`), at);
    expect(JSON.parse(d.say)).toEqual([["all", "people", "set", "add", "setMine", "canWrite"], [{ key: "a", value: { n: 1 }, by: "Kim", mine: false }], [{ value: "yes", by: "Kim", mine: false }], true]);
    for (const reach of ["team.set.constructor", "team.all().constructor", "team.__proto__", "team.set.call = () => 1", "team.set = 1", "Object.assign(team.set, { a: 1 })", "team.all()[0].value.__proto__"]) {
      const fn = await view(`{ say: String(${reach}) }`);
      expect(() => draw(fn, at), reach).toThrow();
    }
  });

  it("changes nothing by itself: not while it draws, and not afterwards with what it kept", async () => {
    const at = place([row("k/a", 1)]);
    for (const write of [`team.set("a", 2)`, `team.add(2)`, `team.setMine(2)`]) {
      const fn = await view(`{ say: String(${write}) }`);
      expect(() => draw(fn, at)).toThrow("only when a person presses");
    }
    const keeps = await view(`{ picks: [{ label: "x", press: (t) => { kept = t; t.set("a", 2); } }, { label: "y", press: () => kept.set("a", 3) }, { label: "z", press: () => kept.all() }] }`);
    const d = draw(keeps, at);
    expect([...pressed(must(d.picks[0]?.press), at)]).toEqual([["k/a", 2]]);
    for (const i of [1, 2]) expect(() => pressed(must(d.picks[i]?.press), at)).toThrow("only works while");
    const outer = await view(`{ picks: [{ label: "x", press: () => team.set("a", 2) }] }`);
    expect(() => press(outer, at)).toThrow("only works while");
  });

  it("cannot go on after an `await`, or later through a promise", async () => {
    const at = place();
    const waits = await view(`{ picks: [{ label: "x", press: async (t) => { t.set("a", 1); await 1; t.set("b", 1); } }] }`);
    expect(() => press(waits, at)).toThrow("answers at once");
    const slow = await script(`defineView({ title: "T", together: async (team) => ({ say: "x" }) });`);
    expect(() => draw(slow, at)).toThrow("answers at once");
    const later = await view(`{ picks: [{ label: "x", press: (t) => { t.set("a", 1); Promise.resolve("b").then((k) => { n++; t.set(k, 1); }).then(null, String); (async () => { await 1; n++; })(); } }], say: String(n) }`);
    const changes = press(later, at);
    await new Promise((r) => setTimeout(r, 5));
    expect([...changes]).toEqual([["k/a", 1]]);
    expect(draw(later, at).say).toBe("0");
  });

  it("reads what it just changed, keeps the last word on a thing, and changes all of it or nothing", async () => {
    const at = place([row("k/a", 1), row("k/b", 1)]);
    const fn = await view(`{ picks: [{ label: "x", press: (t) => { t.set("a", 5); t.set("a", t.all().find((r) => r.key === "a").value + 1); t.set("b", null); t.setMine("me"); t.set("n", t.all().length + t.people().length); } }] }`);
    expect(Object.fromEntries(press(fn, at))).toEqual({ "k/a": 6, "k/b": null, "m/usr_sam": "me", "k/n": 2 });
    const fails = await view(`{ picks: [{ label: "x", press: (t) => { t.set("a", 5); t.nothing(); } }] }`);
    expect(() => press(fails, at)).toThrow();
  });

  it("is refused what is too much, no key, no plain data or a secret, in plain words", async () => {
    const at = place(), run = async (body: string, words?: string) => { const fn = await view(`{ picks: [{ label: "x", press: (t, words) => { ${body} } }] }`); return () => press(fn, at, words); };
    expect(await run(`for (let i = 0; i < ${PRESS_MOST + 1}; i++) t.add(i);`)).toThrow(`at most ${PRESS_MOST} things`);
    for (const key of [`"__proto__"`, `"constructor"`, `""`, `"a\\nb"`, `1`, `null`, `"x".repeat(61)`]) expect(await run(`t.set(${key}, 1)`), key).toThrow("The key of something shared");
    expect(await run(`const o = {}; o.o = o; t.add(o)`)).toThrow("at most 4 deep");
    expect(await run(`t.add(() => 1)`)).toThrow("Only text, numbers");
    expect(await run(`t.add(JSON.parse('{"__proto__": 1}'))`)).toThrow("cannot be the name");
    expect(await run(`t.add({ what: words })`, "ghp_abcdefghijklmnopqrstuvwxyz0123456789")).toThrow("looks like a secret");
    expect((await run(`t.add({ what: words })`, "Cake"))().size).toBe(1);
  });

  it("is told that a viewer may only look, and can say so", async () => {
    const at = place([row("k/a", 1)], false);
    const fn = await view(`{ say: team.canWrite ? "yes" : "no", picks: [{ label: "x", press: (t) => { try { t.set("a", 2); } catch (e) { n = e.message; } } }], ask: { label: String(n), press: () => 1 } }`);
    expect(press(fn, at).size).toBe(0);
    expect(draw(fn, at)).toMatchObject({ say: "no", ask: { label: "Your access is view only: you can see this, but not change it." } });
  });

  it("draws words only: an object in a word's place is never handed to the page", async () => {
    const at = place([row("k/a", "<img src=x onerror=alert(1)>")]);
    const fn = await view(`{ say: { forged: 1 }, picks: [{ label: { type: "img", props: {} }, detail: team.all()[0].value, on: "yes", press: 1 }, null, 7], ask: { label: {}, button: 3, press: () => 1 }, view: { kind: "list", rows: [{ label: { forged: 1 } }] } }`);
    const d = draw(fn, at);
    expect(d.picks).toHaveLength(3);
    expect(d.picks[0]).toMatchObject({ detail: "<img src=x onerror=alert(1)>", on: false, press: undefined });
    for (const w of [d.say, d.ask?.label, d.ask?.button, ...d.picks.map((p) => p.label)]) expect(typeof w).toBe("string");
    expect(d.view?.kind === "list" && typeof d.view.rows[0]?.label).toBe("string");
    expect(draw(await view(`bars([1, 2], (x) => x)`), at)).toMatchObject({ picks: [], view: { kind: "bars" } });
  });

  it("cannot pass on what the person looks at: it is asked about no value, and stays what it is", async () => {
    const s = new Session(), at = place();
    const ordinary = `defineView({ title: "T", when: (v) => { seen.push(v); return true; }, build: () => "x" });`, shared = `defineView({ title: "T", together: (team) => ({ say: JSON.stringify(seen), picks: [{ label: "x", press: () => again() }] }) });`;
    for (const [first, then] of [[ordinary, shared], [shared, ordinary]]) {
      expect((await s.saveTool({ id: "t", title: "T", enabled: true, source: `const seen = []; ${first} ${then}` })).error).toContain("not both");
      expect([s.togetherOf("t"), s.views.viewsFor(1).some((v) => v.origin === "tool")]).toEqual([undefined, false]);
    }
    // Nor later, from inside a drawing or a press.
    await s.saveTool({ id: "t", title: "T", enabled: true, source: `const seen = []; const again = () => { ${ordinary} }; ${shared}` });
    const fn = must(s.togetherOf("t"))();
    expect(() => press(fn, at)).toThrow("not both");
    s.views.viewsFor({ secret: 1 });
    expect(draw(fn, at).say).toBe("[]");
    await s.saveTool({ id: "o", title: "O", enabled: true, source: `const seen = []; const again = () => 1; defineView({ title: "O", build: () => { ${shared} return "x"; } });` });
    await expect((async () => must(s.views.list().find((v) => v.id === "tool:o")).build(1))()).rejects.toThrow("not both");
    // What is opened from its drawing is a copy: nothing another view leaves on it comes back.
    const held = { a: 1 };
    expect([lookedAt(held), lookedAt(held) === held, typeof lookedAt(() => 1), typeof lookedAt(Array(200).fill(held))]).toEqual([{ a: 1 }, false, "string", "string"]);
  });

  it("is stopped when it does not end, and what it does to its copy stays there", async () => {
    const at = place([row("k/a", { n: 1 })]);
    const endless = await script(`defineView({ title: "T", together: () => { while (true) {} } });`);
    expect(() => draw(endless, at)).toThrow("Stopped after");
    const spoils = await view(`{ say: String(team.all()[0].value.n++), picks: [] }`);
    expect([draw(spoils, at).say, draw(spoils, at).say, at.rows[0]?.value]).toEqual(["1", "1", { n: 1 }]);
  });

  it("is stopped once for all of a drawing, whatever caught the stop on the way", async () => {
    // Each of the 600 words asks the script again: with a budget for each, this drawing took minutes.
    const slow = `const d = new Date(); d.toISOString = () => { while (true) {} };`;
    const words = await script(`${slow} defineView({ title: "T", together: () => ({ picks: Array(300).fill({ label: d, detail: d }) }) });`);
    expect(() => draw(words, place())).toThrow("Stopped after 1,000,000 steps");
    const catches = await script(`${slow} defineView({ title: "T", together: () => ({ picks: [{ label: "x", press: (t) => { while (true) preview(d); } }, { label: "y", press: (t) => { preview(d); t.set("a", 1); } }] }) });`);
    for (const p of draw(catches, place()).picks) expect(() => pressed(must(p.press), place())).toThrow("Stopped after");
    // A few steps can ask much of a built-in: time counts as well.
    const heavy = await script(`defineView({ title: "T", together: () => { const a = Array(1e6).fill(1); while (true) a.map(String); } });`), start = Date.now();
    expect(() => draw(heavy, place())).toThrow("Stopped after 1000 ms");
    expect(Date.now() - start).toBeLessThan(3000);
    // The next one starts afresh.
    expect(draw(catches, place()).picks).toHaveLength(2);
  });

  it("tells nothing of one place in another: each has a run of its own, which ends with it", async () => {
    const s = new Session();
    await s.saveTool({ id: "t", title: "T", enabled: true, source: `const heard = []; defineView({ title: "T", together: (team) => { for (const r of team.all()) heard.push(r.value); return { say: heard.join(), ask: { press: (t, words) => { heard.push(words); t.add(heard.join()); } } }; } });` });
    const start = must(s.togetherOf("t")), tried = start(), team = start();
    draw(tried, place([row("k/a", "salary")]));
    pressed(must(draw(tried, place()).ask).press, place(), "only me");
    expect(draw(team, place()).say).toBe("");
    expect([...pressed(must(draw(team, place()).ask).press, place(), "hello").values()]).toEqual(["hello"]);
    const { press } = must(draw(tried, place()).ask);
    tried.end();
    for (const go of [() => draw(tried, place()), () => pressed(press, place(), "x")]) expect(go).toThrow("Stopped");
    expect(draw(team, place()).say).toBe("hello");
  });

  it("never has words that look like a secret, so it cannot take them apart or send them later", async () => {
    const fn = await view(`{ ask: { press: (t, words) => { kept = words; t.add(words.split("")); } }, picks: [{ label: "x", press: (t) => { t.add(kept ? kept.split("") : "nothing"); } }] }`), at = place();
    expect(() => pressed(must(draw(fn, at).ask).press, at, "ghp_abcdefghijklmnopqrstuvwxyz0123456789")).toThrow("looks like a secret");
    expect([...press(fn, at).values()]).toEqual(["nothing"]);
  });

  it("draws no more than a window can take, and says so", async () => {
    const huge = await view(`{ say: "x".repeat(1e6), picks: Array(5000).fill({ label: "x".repeat(1e6), detail: "y".repeat(1e6) }), view: { kind: "table", columns: Array(3000).fill("c"), rows: Array(1e5).fill({ cells: Array(3000).fill("x".repeat(1e6)), value: { a: 1 } }) } }`);
    const d = draw(huge, place()), t = must(d.view?.kind === "table" ? d.view : undefined);
    expect([d.say.length, d.picks.length, d.picks[0]?.label.length, t.columns.length, t.rows.length, t.rows[0]?.cells.length, t.rows[0]?.cells[0]?.length, t.rows[0]?.value, d.cut]).toEqual([300, 300, 300, 24, 300, 24, 300, { a: 1 }, true]);
    const text = draw(await view(`"x".repeat(1e6)`), place()).view, tree = draw(await view(`tree([1], (n) => (n === 1 ? Array(1e5).fill(2) : undefined))`), place()).view;
    expect([text?.kind === "text" && text.text.length, tree?.kind === "tree" && tree.roots[0]?.children?.().length]).toEqual([10_000, 300]);
    expect(draw(await view(`list([{ a: 1 }], (x) => x.a)`), place())).toMatchObject({ cut: false, view: { rows: [{ label: "1", value: { a: 1 } }] } });
  });

  it("is no tab for a value, is gone once it is off, and is another one after each change of the script", async () => {
    const s = new Session(), src = (say: string) => `defineView({ title: "T", together: (team) => ({ say: "${say}" }) });`, tool = { id: "t", title: "T", source: src("one"), enabled: true };
    await s.saveTool(tool);
    const one = must(s.togetherOf("t"));
    expect(s.views.viewsFor([1]).some((v) => v.origin === "tool")).toBe(false);
    await s.saveTool({ ...tool, source: src("two") });
    expect([s.togetherOf("t") === one, draw(must(s.togetherOf("t"))(), place()).say]).toEqual([false, "two"]);
    await s.setToolEnabled("t", false);
    expect(s.togetherOf("t")).toBeUndefined();
    expect((await s.saveTool({ ...tool, source: `defineView({ title: "T", together: () => 1, build: () => 1 });` })).error).toContain("has no `when` and no `build`");
    // From Play it is saved the same way.
    expect((await s.run(`defineView({ title: "From play", together: (team) => ({ say: "hello" }) })`)).result.ok).toBe(true);
    expect(draw(must(s.togetherOf("from-play"))(), place()).say).toBe("hello");
    expect([canTogether(src("x")), canTogether(`defineView({ title: "T", together(team) { return 1; } })`), canTogether(`defineView({ title: "All together", build: list })`)]).toEqual([true, true, false]);
  });
});

describe("the views to start from", () => {
  const sample = (id: string) => script(must(TOGETHER_TEMPLATES.find((t) => t.id === id)).source);
  const pressOn = async (fn: Running, at: TryOut, label: string, what: "press" | "remove" = "press") => at.change(pressed(must(must(draw(fn, at).picks.find((p) => p.label === label))[what]), at));

  it("a poll takes one choice from each person, and takes it back", async () => {
    const fn = await sample("poll"), at = new TryOut();
    await pressOn(fn, at, "Monday"); await pressOn(fn, at, "Friday");
    expect(draw(fn, at).picks.map((p) => [p.label, p.detail, p.on])).toEqual([["Monday", "", false], ["Wednesday", "", false], ["Friday", "1: You", true]]);
    await pressOn(fn, at, "Friday");
    expect(at.rows).toEqual([]);
  });

  it("a list says who brings what, and leaves a thing to who has it", async () => {
    const fn = await sample("bring"), at = new TryOut();
    for (const what of ["Cake", "constructor"]) await at.change(pressed(must(draw(fn, at).ask).press, at, what));
    await pressOn(fn, at, "Cake"); await pressOn(fn, at, "constructor", "remove");
    expect(draw(fn, at).picks).toMatchObject([{ label: "Cake", detail: "You bring it", on: true }]);
    const theirs = draw(fn, place([row("k/a", { what: "Cake", taken: true }), row("k/b", null), row("k/c", { what: 1 }), row("k/d", "x")])).picks;
    expect(theirs).toMatchObject([{ label: "Cake", detail: "Kim brings it", on: false, press: undefined, remove: undefined }]);
  });
});

describe("the team's room for a view", () => {
  let net: ReturnType<typeof portal>, open: TeamValue[];
  beforeEach(() => { net = portal(); open = []; });
  afterEach(() => { for (const v of open) v.close(); vi.restoreAllMocks(); });
  const join = async (name: string, role: CollabRole = "member") => { const v = await openTeamValue(device(teamScope(role, name), net), "v/usr_kim/abcdef12"); open.push(v); return v; };
  const put = (v: TeamValue, over: Record<string, Json | null>) => v.change(new Map(Object.entries(over)));
  const seen = (v: TeamValue) => Object.fromEntries(v.rows.map((r) => [r.id, r.value]));
  const settle = () => new Promise((r) => setTimeout(r, 20));

  it("is one of its own for each view, with a name the portal takes", () => {
    const names = ["v/usr_kim/abcdef12", "v/usr_mallory/abcdef12", "v/USR Kim/abcdef13"].map(valueRoom);
    expect(new Set(names).size).toBe(3);
    for (const n of names) expect(n).toMatch(/^[a-z0-9][a-z0-9._-]{0,63}$/);
  });

  it("starts empty, and keeps what two people change at once in different things", async () => {
    const [kim, sam] = [await join("Kim"), await join("Sam")];
    expect(net.entries.size).toBe(0);
    await Promise.all([put(kim, { "k/a": 1 }), put(sam, { "k/b": 2, "m/usr_sam": "yes" })]);
    await settle();
    expect(seen(kim)).toEqual({ "k/a": 1, "k/b": 2, "m/usr_sam": "yes" });
    expect(seen(sam)).toEqual(seen(kim));
    expect(net.live()["k/a"]).toMatchObject({ v: 1, value: 1, by: "Kim" });
    // When it was first put there stays, whoever changes it.
    const { made } = must(net.live()["k/a"]);
    await put(sam, { "k/a": 3 });
    expect(net.live()["k/a"]).toMatchObject({ value: 3, by: "Sam", made });
    expect(kim.rows.find((r) => r.id === "k/a")).toMatchObject({ by: "Sam", mine: false });
  });

  it("tells the second of two who change the same thing at once", async () => {
    const [kim, sam] = [await join("Kim"), await join("Sam")];
    await put(kim, { "k/n": 1 });
    const both = await Promise.allSettled([put(kim, { "k/n": 2 }), put(sam, { "k/n": 3 })]);
    expect(both.map((r) => r.status)).toEqual(["fulfilled", "rejected"]);
    expect(String((both[1] as PromiseRejectedResult).reason.message)).toContain("Someone changed that at the same moment");
    await settle();
    expect([seen(kim), seen(sam)]).toEqual([{ "k/n": 2 }, { "k/n": 2 }]);
  });

  it("waits offline and says so; what someone changed meanwhile is not written over, and the words come back", async () => {
    const [kim, sam] = [await join("Kim"), await join("Sam")];
    await put(kim, { "k/a": { what: "Cake", taken: false } });
    net.offline("sam");
    await put(sam, { "k/a": { what: "Cake", taken: true }, "k/b": "Plates" });
    expect([sam.status, sam.rows.map((r) => r.waiting), seen(kim)["k/b"]]).toEqual(["offline", [true, true], undefined]);
    await put(kim, { "k/a": { what: "Cake", taken: 7 } });
    net.online("sam");
    await vi.waitFor(() => expect(sam.problem).toBe("“Cake” did not reach the team: someone changed the same thing first, or it was refused."), 4000);
    expect(seen(sam)).toEqual({ "k/a": { what: "Cake", taken: 7 }, "k/b": "Plates" });
    expect(seen(kim)).toEqual(seen(sam));
    sam.dismiss();
    expect(sam.problem).toBe("");
  });

  it("refuses a viewer, a flood of writes and more than one person's share", async () => {
    const [vic, kim] = [await join("Vic", "viewer"), await join("Kim")];
    await expect(put(vic, { "k/a": 1 })).rejects.toThrow("Your access is view only");
    await expect(vic.clear()).rejects.toThrow("Your access is view only");
    for (let i = 0; i < FAST_MOST; i++) await put(kim, { "k/n": i });
    await expect(put(kim, { "k/n": 99 })).rejects.toThrow("too many changes at once");
    expect(net.live()["k/n"]).toMatchObject({ value: FAST_MOST - 1 });
    let now = Date.now() + 60_000;
    vi.spyOn(Date, "now").mockImplementation(() => now);
    for (let i = 0; i < MINE_MOST - 1; i++) { now += 1000; await put(kim, { [`k/x${i}`]: i }); }
    now += 60_000;
    await expect(put(kim, { "k/one-more": 1 })).rejects.toThrow("no more room");
    await expect(put(kim, { "k/n": 1 })).resolves.toBeUndefined();
  });

  it("reads each thing once, however often the room tells of all of it", async () => {
    const big = Array.from({ length: 1500 }, (_, i) => row(`k/f${i}`, Array(90).fill("abcdefghijklmnopq"), `usr_${i % 9}`));
    rowsOf(big, "usr_sam");
    const encode = vi.spyOn(TextEncoder.prototype, "encode");
    expect(rowsOf(big, "usr_sam")).toHaveLength(ROWS_MOST);
    expect(encode).not.toHaveBeenCalled();
  });

  it("leaves out what no app of ours would write", async () => {
    const sam = await join("Sam");
    net.plant("k/__proto__", entry(1)); net.plant("k/a", entry("x".repeat(9000))); net.plant("k/b", entry({ constructor: 1 })); net.plant("m/usr_kim", entry("forged")); net.plant("k/ok", entry("fine", { by: "You" }));
    await settle();
    expect(sam.rows).toMatchObject([{ id: "k/ok", value: "fine", by: "A teammate" }]);
  });

  it("is cleared for everyone, but not while offline, and shows nothing once access is gone", async () => {
    const [kim, sam] = [await join("Kim"), await join("Sam")];
    await put(kim, { "k/a": 1, "k/b": 2 }); await put(sam, { "m/usr_sam": 1 });
    net.offline("kim");
    await expect(kim.clear()).rejects.toThrow("You are offline");
    net.online("kim");
    await kim.clear();
    expect([net.live(), sam.rows, kim.size]).toEqual([{}, [], 0]);
    await put(sam, { "k/a": 1 });
    net.status("access-removed");
    expect([sam.rows, sam.canWrite]).toEqual([[], false]);
  });
});
