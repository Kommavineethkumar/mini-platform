// Pinned results: what a copy holds, and what is made of what comes back from a room.
import { describe, expect, it } from "vitest";
import { copyOf, cutSaid, drawn, entryOf, PIN_MOST, pinKey, pinProblem, pinsOf, secretIn, type PinEntry } from "../src/core/pins";
import { Session } from "../src/core/session";
import { entryBytes } from "../src/core/teamPages";
import { bars, code, graph, line, list, table, text, tree, treemap, type ViewSpec } from "../src/core/views";

const session = new Session();
const draw = (value: unknown, printed: string[] = []) => drawn(session.views.viewsFor(value), value, printed);
const pinned = (value: unknown, by = "Kim"): PinEntry => ({ ...entryOf(value as ViewSpec, "src"), by });
const entry = (value: unknown, o: { person?: string; by?: string; part?: string; at?: number } = {}) =>
  ({ id: pinKey(o.person ?? "usr_kim", "w_1", o.part ?? "s_1"), value: value as PinEntry, by: o.by ?? "usr_kim", at: o.at ?? 1 });
const SECRET = "ghp_abcdefghijklmnopqrstuvwxyz0123456789";

describe("what a pin draws", () => {
  it("is what the result shows under the script, or its parts, or its words", async () => {
    expect(await draw([{ a: 1 }, { a: 2 }])).toMatchObject({ kind: "table", columns: ["a"] });
    expect(await draw({ open: 3, done: 4 })).toMatchObject({ kind: "bars" });
    expect(await draw(line([1, 2, 3]))).toMatchObject({ kind: "line" });
    expect(await draw("two\nlines")).toEqual({ kind: "text", text: "two\nlines" });
    expect(await draw(42)).toEqual({ kind: "text", text: "42" });
    expect(await draw("")).toEqual({ kind: "text", text: '""' });
    expect(await draw([])).toMatchObject({ kind: "text", text: "Array(0)" });
    expect(await draw(undefined, ["one", "two"])).toEqual({ kind: "text", text: "one\ntwo" });
    expect(copyOf(await draw({ name: "Ada", at: { city: "Paris" } }))).toEqual({ spec: { kind: "text", text: 'name: "Ada"\nat: { city }\n  city: "Paris"' } });
  });
  it("falls back when the view fails", async () => {
    const views = [{ id: "x", title: "x", priority: 1, origin: "tool" as const, when: () => true, build: () => { throw new Error("no"); } }];
    expect(await drawn(views, 42, [])).toEqual({ kind: "text", text: "42" });
  });
});

describe("the copy", () => {
  it("holds only what is drawn: no live value, no path, no id of a graph's node", () => {
    const secretly = { a: "shown", home: "/Users/sam/private.csv", f: () => 1 };
    const specs: ViewSpec[] = [
      table([secretly], ["a"]), list([secretly], (x) => x.a), bars([secretly], () => 2, (x) => x.a), line([secretly], () => 2, (x) => x.a),
      { kind: "treemap", items: [{ label: "shown", size: 1, value: secretly, path: secretly.home }] },
      { kind: "graph", nodes: [{ id: secretly.home, label: "shown", value: secretly }, { id: "b", label: "b", value: 1 }], edges: [{ from: secretly.home, to: "b" }] },
      tree([secretly], () => undefined, (x) => x.a),
    ];
    for (const spec of specs) {
      const sent = JSON.stringify(entryOf(spec, "src"));
      expect(sent).toContain("shown");
      expect(sent).not.toMatch(/Users|private|value"/);
    }
    expect(entryOf(graph(["a", "b"], () => ["b"]), "src").spec).toMatchObject({ edges: [{ from: "n0", to: "n1" }, { from: "n1", to: "n1" }] });
  });

  it("is cut to a size it says in words", () => {
    const wide = Object.fromEntries(Array.from({ length: 20 }, (_, i) => [`c${i}`, i]));
    const cut = copyOf(table(Array.from({ length: 1240 }, () => wide)));
    expect(cut.spec).toMatchObject({ rows: { length: 50 }, columns: { length: 12 } });
    expect(cutSaid(cut)).toBe("First 50 of 1,240 rows and first 12 of 20 columns");
    expect(cutSaid(copyOf(text("x".repeat(9000))))).toBe("First 4,000 of 9,000 characters");
    expect(cutSaid(copyOf(line(Array.from({ length: 201 }, (_, i) => i))))).toBe("First 200 of 201 points");
    expect(cutSaid(copyOf(code("a\nb")))).toBe("");
    const roots = Array.from({ length: 80 }, (_, i) => i);
    expect((copyOf(tree(roots, () => undefined)).spec as { text: string }).text.split("\n").slice(-2)).toEqual(["49", "…"]);
  });

  it("always fits, whatever the letters, and reads back as it was sent", () => {
    const words = (c: string) => Object.fromEntries(Array.from({ length: 14 }, (_, i) => [`${c.repeat(300)}${i}`, c.repeat(900)]));
    for (const c of ["a", "文", "😀", '"', "\\"]) {
      const rows = Array.from({ length: 90 }, () => words(c));
      const specs = [table(rows), list(rows, () => c.repeat(900), () => c.repeat(900)), text(c.repeat(20_000)), bars(rows, () => 1 / 3, () => c.repeat(900)), treemap(rows, () => 1, () => c.repeat(900)),
        line(rows, Object.fromEntries(Array.from({ length: 9 }, (_, i) => [c.repeat(300) + i, () => 1 / 3])), () => c.repeat(900)), graph(rows, () => rows, () => c.repeat(900))];
      for (const spec of specs) {
        const value = pinned(spec), key = pinKey("usr_kim", "w_1", "s_1");
        expect(entryBytes(value)).toBeLessThanOrEqual(PIN_MOST);
        expect(pinProblem(key, value)).toBeNull();
        const [back] = pinsOf([entry(value)], undefined);
        expect(JSON.parse(JSON.stringify(back?.spec))).toEqual(value.spec);
        expect([back?.of, back?.wide]).toEqual([value.of, value.wide]);
      }
    }
  });

  it("stops at what looks like a secret, and says where", () => {
    expect(secretIn(text(`fine\nkey ${SECRET}`))).toBe("Line 2 looks like a secret, so this result cannot be pinned.");
    expect(secretIn(table([{ user: "sam", password: "hunter22" }]))).toContain("Row 1 looks like a secret");
    expect(secretIn(table([{ name: "a", value: 1 }, { name: "api token", value: "tango-9-fox" }]))).toContain("Row 2 looks like");
    expect(secretIn(list([1], () => "password", () => "hunter22"))).toContain("Row 1");
    expect(secretIn(bars([1], () => 1, () => SECRET))).toContain("Row 1");
    expect(secretIn(treemap([1], () => 1, () => SECRET))).toContain("Row 1");
    expect(secretIn(line([1, 2], { [SECRET]: () => 1 }))).toContain("A name in it");
    expect(secretIn(graph([SECRET], () => []))).toContain("A name in it");
    expect(secretIn(bars([1], () => 1, () => "a", SECRET))).toContain("A name in it");
    expect(secretIn(line([1, 2], (x) => x, () => "a", SECRET))).toContain("A name in it");
    // A text that is cut in the middle of one, and one that stands after the cut and does not go.
    expect(secretIn(text(`${"x ".repeat(1995)}${SECRET}`))).toContain("Line 1");
    expect(secretIn(text(`${"x ".repeat(2100)}\n${SECRET}`))).toBeNull();
    // A word that is cut in the middle of one.
    expect(secretIn(list([`${"x ".repeat(94)}${SECRET}`]))).toContain("Row 1");
    expect(secretIn(tree(["a"], () => undefined, () => `password: hunter22`))).toContain("Line 1");
    expect(secretIn(table([{ city: "Paris", tokens: 512, n: 3 }]))).toBeNull();
  });
});

describe("what comes back from a room", () => {
  it("is read once: a change to one pin does not work out the others again", () => {
    const value = { ...entryOf(table([{ a: 1 }]), "x"), by: "Kim" };
    const [first] = pinsOf([entry(value)], undefined), [again] = pinsOf([entry(value)], undefined), [other] = pinsOf([entry({ ...value })], undefined);
    expect(first).toEqual(other);
    expect(again?.spec).toBe(first?.spec);
    expect(other?.spec).not.toBe(first?.spec);
  });

  it("counts only under its owner's name, newest first", () => {
    const ok = pinned(text("x"));
    const pins = pinsOf([entry(ok), entry(ok, { person: "usr_lee", by: "usr_mallory" }), entry({ ...ok, by: "You" }, { person: "usr_lee", by: "usr_lee", at: 5 })], "usr_kim");
    expect(pins.map((p) => [p.by, p.mine, p.part])).toEqual([["A teammate", false, "s_1"], ["Kim", true, "s_1"]]);
  });
  it("leaves out what is no pin", () => {
    const ok = pinned(text("x")), key = pinKey("usr_kim", "w_1", "s_1");
    for (const v of [null, 1, "x", {}, { ...ok, v: 2 }, { ...ok, mark: 1 }, { ...ok, spec: null }, { ...ok, spec: { kind: "toString" } }, { ...ok, spec: { kind: "tree", roots: [] } }, { ...ok, spec: { kind: "text", text: "x".repeat(PIN_MOST) } }]) {
      expect(pinProblem(key, v)).not.toBeNull();
      expect(pinsOf([entry(v)], undefined)).toEqual([]);
    }
    expect(pinProblem("s/w_1/s_1", ok)).not.toBeNull();
    expect(pinProblem(pinKey("usr_kim", "p_1", "s_1"), ok)).not.toBeNull();
  });
  it("is made of words and numbers, cleaned, with counts that make sense", () => {
    const [pin] = pinsOf([entry({ v: 1, mark: "m", by: "K\u202eim", of: -4, wide: "many", spec: { kind: "table", columns: ["a\u202eb", { type: "script" }], rows: [{ cells: [{ props: {} }, "x\u0000y"], value: { live: 1 }, tone: "url(x)" }, null] } })], undefined);
    expect(pin).toMatchObject({ by: "Kim", spec: { columns: ["ab", "{ type }"], rows: [{ cells: ["{ props }", "xy"], value: undefined }, { cells: [] }] } });
    expect(pin).not.toHaveProperty("of");
    expect(pin).not.toHaveProperty("wide");
    expect(JSON.stringify(pin)).not.toMatch(/live|url/);
  });
});
