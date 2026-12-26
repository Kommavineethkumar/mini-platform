import { describe, expect, it } from "vitest";
import { CATALOG, check, day, guide, KINDS, MAX, merge, picture, read, schema, shares, tidy } from "../src/index";
import type { BoardDoc } from "../src/index";
import { copy, fixtures, orders } from "./boards";

describe("check", () => {
  it.each(fixtures)("accepts the board $name as the agent wrote it", ({ board }) => { expect(check(board)).toEqual([]); });
  it.each(fixtures)("accepts $name after the agent's change", ({ board, change }) => { expect(check(merge(board as unknown as BoardDoc, change))).toEqual([]); });
  it("refuses a field that only Mini sets", () => {
    const b = orders(); b.picture.parts[0].made = { run: "r1", at: 1 };
    expect(check(b).join()).toContain('has "made", which isn\'t used here');
  });
  it("asks for the same facts on every option", () => {
    const b = orders(); b.picture.parts = [{ id: "a", kind: "option", title: "A", facts: { Rent: "$5" } }, { id: "b", kind: "pick", title: "B", facts: { Desks: "4" } }]; b.picture.links = [];
    expect(check(b)).toEqual([expect.stringContaining('"a" has no "Desks"'), expect.stringContaining('"b" has no "Rent"')]);
  });
  it("answers something that is no board at all", () => { for (const v of [null, 3, "x", []]) expect(check(v)).toEqual(["The board must be one JSON object."]); });
});

/** [what went wrong, the text sent, what the answer must say; no third entry: put right without a word back] */
// biome-ignore lint/suspicious/noExplicitAny: a board with mistakes put into it on purpose
type Loose = any;
type Slip = [string, (b: Loose) => unknown, RegExp?];
const with_ = (f: (b: Loose) => void) => (b: Loose) => { f(b); return b; };
const slips: Slip[] = [
  ["a code block around it", (b) => `Here is the board:\n\`\`\`json\n${JSON.stringify(b)}\n\`\`\`\nTell me if it helps.`],
  ["a comma too many", (b) => JSON.stringify(b).replace(/\}$/, ",}")],
  ["a number as text", with_((b) => { const o = b.picture.parts.find((p: Loose) => p.object?.count).object; o.count = String(o.count); })],
  ["a percentage as text", with_((b) => { const o = b.checks.items.find((c: Loose) => c.object?.is === "dial").object; o.value = `${o.value}%`; })],
  ["status for state", with_((b) => { for (const s of b.steps) { s.status = s.state; delete s.state; } })],
  ["In progress for doing", with_((b) => { b.steps[0].state = "In progress"; b.steps[1].state = "completed"; })],
  ["links as objects", with_((b) => { b.picture.links = b.picture.links.map((l: string[]) => ({ from: l[0], to: l[1] })); })],
  ["nodes and edges", with_((b) => { b.picture = { title: b.picture.title, nodes: b.picture.parts, edges: b.picture.links }; })],
  ["an object as a word", with_((b) => { b.picture.parts[0].object = "store"; })],
  ["type for is", with_((b) => { const o = b.picture.parts[0].object; b.picture.parts[0].object = { type: o.is }; })],
  ["a kind in capitals", with_((b) => { b.picture.parts[0].kind = "Store"; })],
  ["description for note", with_((b) => { for (const p of b.picture.parts) { p.description = p.note; delete p.note; } })],
  ["numbers as ids", with_((b) => { const was = b.picture.parts[0].id; b.picture.parts[0].id = 1; b.picture.links = b.picture.links.map((l: unknown[]) => l.map((x) => (x === was ? 1 : x))); })],
  ["checks as a list", with_((b) => { b.checks = b.checks.items; })],
  ["due for when", with_((b) => { b.steps[0].due = "2027-03-14"; })],
  ["facts as a list", with_((b) => { b.picture.parts[0].facts = [{ name: "Rows", value: 84 }]; })],
  ["an unknown object", with_((b) => { b.picture.parts[0].object = { is: "database_cluster" }; }), /no object called/],
  ["a misspelled object", with_((b) => { b.picture.parts[0].object = { is: "stroe" }; }), /Did you mean "store"/],
  ["a note that is too long", with_((b) => { b.picture.parts[0].note = "x".repeat(200); }), /200 characters/],
  ["a link to nothing", with_((b) => { b.picture.links.push(["nowhere", b.picture.parts[0].id]); }), /names "nowhere"/],
  ["an id used twice", with_((b) => { b.picture.parts[1].id = b.picture.parts[0].id; }), /used twice/],
  ["no goal", with_((b) => { delete b.goal; }), /needs a goal/],
  ["thirty parts too many", with_((b) => { for (let i = 0; i < 30; i++) b.picture.parts.push({ id: `z${i}`, kind: "part", title: "Z" }); }), /Keep it to 14/],
  ["positions", with_((b) => { b.picture.parts[0].x = 40; }), /isn't used here/],
  ["a day that does not exist", with_((b) => { b.steps[0].when = "2027-02-30"; }), /real date/],
  ["an id with a space", with_((b) => { b.steps[0].id = "step one"; }), /no spaces/],
  ["a made-up state", with_((b) => { b.steps[0].state = "maybe"; }), /has the state/],
  ["a number out of range", with_((b) => { b.picture.parts.find((p: Loose) => p.object?.is === "ports").object.count = 99; }), /0 to 20/],
  ["a split with no shares", with_((b) => { b.picture.parts[0].object = { is: "split" }; }), /at least 2 facts/],
];
describe("slips", () => {
  it.each(slips)("%s", (_name, put, answer) => {
    const sent = put(orders()), problems = check(read(typeof sent === "string" ? sent : JSON.stringify(sent)).board);
    if (answer) expect(problems.join("\n")).toMatch(answer); else expect(problems).toEqual([]);
  });
  it("says what it put right", () => { const b = orders(); b.steps[0].state = "In progress"; expect(tidy(b).fixed).toEqual(['the state "In progress" was read as "doing"']); });
  it("does not change what it was given", () => { const b = orders(); b.steps[0].state = "In progress"; const was = copy(b); tidy(b); expect(b).toEqual(was); });
  it("throws on text with no JSON, or JSON that was cut off", () => { expect(() => read("I will draw it now.")).toThrow(); expect(() => read(JSON.stringify(orders()).slice(0, 900))).toThrow(); });
});

describe("merge", () => {
  const board = (): BoardDoc => ({ title: "t", goal: "g", picture: { parts: [{ id: "a", kind: "store", title: "A", why: "old", facts: { Rows: "1", Size: "2" } }, { id: "b", kind: "part", title: "B" }, { id: "c", kind: "part", title: "C" }], links: [["a", "b", "new"], ["b", "c"]] }, steps: [{ id: "s1", title: "1", state: "done" }, { id: "s2", title: "2", state: "todo" }, { id: "s3", title: "3", state: "todo" }] });
  it("changes only what was sent, and clears the last change's marks", () => {
    const m = merge(board(), { picture: { parts: [{ id: "b", value: "4", why: "you asked" }] } });
    expect(m.picture.parts[1]).toEqual({ id: "b", kind: "part", title: "B", value: "4", why: "you asked" });
    expect(m.picture.parts[0].why).toBeUndefined();
    expect(m.picture.links).toEqual([["a", "b"], ["b", "c"]]);
  });
  it("merges facts by name, and null clears", () => { expect(merge(board(), { picture: { parts: [{ id: "a", facts: { Rows: "9", Size: null } }] } }).picture.parts[0].facts).toEqual({ Rows: "9" }); });
  it("takes a card's links away with it", () => { const m = merge(board(), { picture: { parts: [{ id: "b", remove: true }] } }); expect(m.picture.parts.map((p) => p.id)).toEqual(["a", "c"]); expect(m.picture.links).toEqual([]); });
  it("reorders only the ones named, wherever the order was put", () => {
    expect(merge(board(), { order: ["s3", "s2"] }).steps?.map((s) => s.id)).toEqual(["s1", "s3", "s2"]);
    expect(merge(board(), { steps: { order: ["s3", "s2"] } }).steps?.map((s) => s.id)).toEqual(["s1", "s3", "s2"]);
  });
  it("keeps a field it does not know on a stored card", () => { const b = board(); (b.picture.parts[0] as unknown as Record<string, unknown>).later = { replay: 3 }; expect(merge(b, { goal: "h" }).picture.parts[0]).toMatchObject({ later: { replay: 3 } }); });
  it("does not change the board it was given, or anything outside it", () => {
    const b = board(), was = copy(b); merge(b, { goal: "h", picture: { parts: [{ id: "a", title: "Z" }] } }); expect(b).toEqual(was);
    merge(b, JSON.parse('{"__proto__":{"bad":1},"picture":{"parts":[{"id":"a","__proto__":{"bad":1}}]}}')); expect(({} as { bad?: number }).bad).toBeUndefined();
  });
});

describe("the catalog, the guide and the schema come from one list", () => {
  it("names every object, kind and limit in the guide", () => {
    const text = guide();
    for (const name of Object.keys(CATALOG)) expect(text).toContain(`\n- ${name}: `);
    for (const name of Object.keys(KINDS)) expect(text).toContain(`\n  - ${name}: `);
    expect(text).toContain(`goal ${MAX.goal}, title ${MAX.title}`);
    expect(text.length).toBeLessThan(11500);
  });
  it("offers every object in the schema", () => { const s = schema() as { $defs: { object: { anyOf: { properties: { is: { const: string } } }[] } } }; expect(s.$defs.object.anyOf.slice(0, -1).map((o) => o.properties.is.const)).toEqual(Object.keys(CATALOG)); expect(s.$defs.object.anyOf.at(-1)?.properties.is).toMatchObject({ not: { enum: Object.keys(CATALOG) } }); });
  it("draws every object, wide and square, with values or without", () => {
    for (const is of Object.keys(CATALOG)) for (const square of [false, true]) { const art = picture({ is }, square); expect(art).toMatch(/^</); expect(art).not.toMatch(/undefined|NaN/); }
  });
  it("draws a word where an object is unknown, as plain text", () => { expect(picture({ is: "<img>" }, false)).toContain("&lt;img&gt;"); });
});

describe("amounts and days", () => {
  it("reads shares out of facts", () => { expect(shares({ Stage: "$2,900", Food: "1800 USD" })).toEqual({ list: [2900, 1800], sum: 4700 }); });
  it("reads a day, with or without a time", () => { expect(day("2027-03-14 14:00")).toEqual({ at: Date.UTC(2027, 2, 14), time: "14:00" }); expect(day("2027-03-14")?.time).toBe(""); expect(day("After the trial")).toBeNull(); expect(day("2027-02-30")).toBeNull(); });
});

describe("a guide for an app that draws the steps itself", () => {
  it("does not ask for steps, and is the same in everything else", () => {
    const short = guide({ steps: false });
    expect(short).not.toMatch(/"steps"|States of a step/);
    expect(short).toContain("drawn from your plan or checklist");
    for (const name of Object.keys(CATALOG)) expect(short).toContain(`\n- ${name}: `);
    expect(guide()).toContain('"steps": [{"id": "s1"');
  });
});
