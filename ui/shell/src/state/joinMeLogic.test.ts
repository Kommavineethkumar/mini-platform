// "Look at this with me": what an ask says on the wire, what of a teammate's heartbeat counts, and how often.
import { describe, expect, it } from "vitest";
import { ASKED_MS, ASK_AGAIN_MS, ASK_MS, EXTRA_BYTES_MAX, answered, answersSay, askSays, askable, askedNote, beatHere, extrasOf, nextChange, parseAnswers, parseAsk, pruneAsked, takeAsk, type Asked, type AskedBook, type HeardBook, type JoinItem } from "./joinMeLogic";
import { parseLive, type Person } from "./peopleHereLogic";

const CANVAS = "dev.mini.canvas", T = 1_000_000;
const plan: JoinItem = { appId: CANVAS, viewId: "main", key: "plan", title: "Launch plan" };
const other: JoinItem = { ...plan, key: "b", title: "B" };
const person = (id: string, over: Partial<Person> = {}): Person => ({ id, name: id, seenAt: T, led: false, ...over });
const atPlan = { app: { id: CANVAS, name: "Canvas" }, item: { key: "plan", title: "Launch plan" } };
const asked = (over: Partial<Asked> = {}): Asked => ({ id: "ask_1", name: "Priya", item: plan, at: T, ...over });
const book = (...all: [string, Asked][]): AskedBook => new Map(all);

describe("who may be asked", () => {
  const reached = new Set(["priya", "bo"]);
  it("is whoever is in this place and not at the item yet", () => {
    const people = [person("priya"), person("bo", atPlan), person("zed")];
    expect(askable(people, reached, plan, new Map(), T).map((p) => p.id)).toEqual(["priya"]);
    expect(askable(people, reached, other, new Map(), T).map((p) => p.id)).toEqual(["priya", "bo"]);
    expect(askable(people, reached, null, new Map(), T)).toEqual([]);
  });
  it("is nobody asked for the same thing already, nor for anything within 20 s, nor just after an answer", () => {
    const can = (b: AskedBook, item: JoinItem, now: number) => askable([person("priya")], reached, item, b, now).length === 1;
    expect(can(book(["priya", asked()]), plan, T + ASK_AGAIN_MS)).toBe(false);
    expect(can(book(["priya", asked()]), plan, T + ASKED_MS)).toBe(true);
    expect(can(book(["priya", asked()]), other, T + ASK_AGAIN_MS - 1)).toBe(false);
    expect(can(book(["priya", asked()]), other, T + ASK_AGAIN_MS)).toBe(true);
    const no = book(["priya", asked({ say: "later", saidAt: T + 5000 })]);
    expect(can(no, other, T + ASK_AGAIN_MS)).toBe(false);
    expect(can(no, other, T + 5000 + ASK_MS)).toBe(true);
  });
});

describe("what a row says", () => {
  it("asked, then the answer, then nothing", () => {
    const p = person("priya");
    expect(askedNote(p, undefined, T)).toBe("");
    expect(askedNote(p, asked(), T + ASKED_MS - 1)).toBe("Asked");
    expect(askedNote(p, asked(), T + ASKED_MS)).toBe("");
    expect(askedNote(p, asked({ say: "later", saidAt: T }), T)).toBe("Not now");
    expect(askedNote(p, asked({ say: "coming", saidAt: T }), T)).toBe("Coming");
    expect(askedNote(person("priya", atPlan), asked({ say: "coming", saidAt: T }), T)).toBe("");
  });
  it("is worded again when something ends", () => {
    expect(nextChange(new Map(), [], T)).toBeNull();
    expect(nextChange(book(["p", asked()]), [], T)).toBe(T + ASK_AGAIN_MS);
    expect(nextChange(book(["p", asked()]), [], T + ASK_AGAIN_MS)).toBe(T + ASKED_MS);
    expect(nextChange(book(["p", asked()]), [{ until: T + 5 }], T)).toBe(T + 5);
    expect(pruneAsked(book(["p", asked()]), T + ASKED_MS).size).toBe(0);
  });
});

describe("what goes out", () => {
  it("gathers those asked together, newest ask first, and leaves out who answered and what is over", () => {
    const b = book(["priya", asked()], ["bo", asked({ name: "Bo" })], ["zed", asked({ id: "ask_2", item: other, at: T + 1 })], ["ann", asked({ say: "coming", saidAt: T })], ["old", asked({ id: "ask_0", at: T - ASK_MS })]);
    expect(extrasOf(b, [{ id: "x", say: "later", at: T }, { id: "y", say: "coming", at: T - ASK_MS }], T)).toEqual({
      asks: [{ id: "ask_2", app: CANVAS, view: "main", key: "b", title: "B", to: ["zed"] }, { id: "ask_1", app: CANVAS, view: "main", key: "plan", title: "Launch plan", to: ["priya", "bo"] }],
      answers: [{ id: "x", say: "later" }],
    });
    expect(extrasOf(new Map(), [], T)).toEqual({});
  });
  it("stays inside what the Portal takes, whatever was asked", () => {
    const long: JoinItem = { appId: "a".repeat(128), viewId: "v".repeat(128), key: "€".repeat(120), title: "😀".repeat(120) };
    const b = new Map(Array.from({ length: 24 }, (_, i): [string, Asked] => [`usr_${"0".repeat(30)}${i}`, asked({ item: long })]));
    const one = extrasOf(b, [], T);
    expect(one.asks?.[0]?.to).toHaveLength(24);
    const many = extrasOf(new Map([...b].map(([id, a], i): [string, Asked] => [id, { ...a, id: `ask_${i}`, at: T + i }])), [], T + 30);
    expect(many.asks?.[0]?.id).toBe("ask_23");
    expect(new TextEncoder().encode(JSON.stringify(many)).length).toBeLessThan(EXTRA_BYTES_MAX + 30);
  });
});

describe("answers", () => {
  it("count only from someone who was asked that, once, while it stands", () => {
    const b = book(["priya", asked()]);
    const yes = [{ id: "ask_1", say: "coming" as const }];
    expect(answered(b, "priya", yes, T + 9).get("priya")).toMatchObject({ say: "coming", saidAt: T + 9 });
    expect(answered(b, "bo", yes, T)).toBe(b);
    expect(answered(b, "priya", [{ id: "ask_9", say: "coming" }], T)).toBe(b);
    expect(answered(b, "priya", yes, T + ASKED_MS)).toBe(b);
    const no = answered(b, "priya", [{ id: "ask_1", say: "later" }], T);
    expect(answered(no, "priya", yes, T)).toBe(no);
  });
  it("read as sentences", () => {
    const say = (...all: [string, "coming" | "later"][]) => answersSay(all.map(([name, s]) => ({ name, say: s })));
    expect(say(["Priya", "coming"])).toBe("Priya is coming.");
    expect(say(["Priya", "coming"], ["Bo", "coming"], ["Zed", "later"])).toBe("Priya and Bo are coming. Zed said not now.");
    expect(say(["A", "later"], ["B", "later"], ["C", "later"], ["D", "later"])).toBe("A, B and 2 more said not now.");
  });
});

describe("a teammate's heartbeat", () => {
  const active = { account: "acc", org: "org", workspace: "acc/ws" } as never;
  const ev = (over: object = {}, live: unknown = { v: 1 }) => ({ account: "acc", orgId: "org", mine: false, scope: { kind: "workspace", workspaceId: "ws" }, target: { id: "core/people" }, data: { session: "s", peer: { id: "priya", name: "Priya", live } }, ...over });
  it("counts from exactly this place, with the Portal's own name for who sent it", () => {
    expect(beatHere(ev({}, { v: 1, name: "The boss", from: "boss" }), active)).toMatchObject({ from: "priya", name: "Priya", mine: false });
    for (const o of [{ target: { id: "dev.mini.canvas/people" } }, { account: "x" }, { orgId: "x" }, { scope: { workspaceId: "ws2" } }, { scope: { workspaceId: "ws", projectId: "p" } }, { data: { session: "s", bye: true, peer: { id: "priya", live: { v: 1 } } } }]) expect(beatHere(ev(o), active)).toBeNull();
    expect(beatHere(ev({ data: { session: "s", peer: { id: "priya", name: "\u202ePriya\u200b", live: { v: 1 } } } }), active)?.name).toBe("Priya");
    for (const live of [null, [], "x", { v: 2 }]) expect(beatHere(ev({}, live), active)).toBeNull();
    expect(beatHere(ev(), undefined)).toBeNull();
  });
  const ask = (over: object = {}) => ({ id: "ask_1", app: CANVAS, view: "main", key: "plan", title: "Launch plan", to: ["me"], ...over });
  it("asks only the people it names, for an item that reads as one", () => {
    expect(parseAsk({ asks: [ask({ to: ["bo"] }), ask({ params: { token: "x" } })] }, "me")).toEqual({ id: "ask_1", item: plan });
    expect(parseAsk({ asks: [ask({ view: "../x" })] }, "me")).toEqual({ id: "ask_1", item: { appId: CANVAS, key: "plan", title: "Launch plan" } });
    for (const bad of [ask({ to: "me" }), ask({ to: ["you"] }), ask({ app: "core" }), ask({ app: 5 }), ask({ id: "" }), ask({ key: "" }), ask({ key: "a\nb" }), ask({ title: 4 }), null, "x"]) expect(parseAsk({ asks: [bad] }, "me")).toBeNull();
    for (const asks of [undefined, {}, "x", Array(9).fill(ask({ to: [] })).concat(ask())]) expect(parseAsk({ asks }, "me")).toBeNull();
  });
  it("reads as an ordinary one to a Mini that knows nothing of asks", () => {
    expect(parseLive({ v: 1, since: 0, asks: [ask()], answers: [{ id: "a", say: "coming" }] }, T)).toEqual({ v: 1, since: 0 });
  });
  it("answers with one of two words", () => {
    expect(parseAnswers({ answers: [{ id: "a", say: "coming" }, { id: "b", say: "later", note: "x" }, { id: "c", say: "maybe" }, { say: "later" }, 3] })).toEqual([{ id: "a", say: "coming" }, { id: "b", say: "later" }]);
    expect(parseAnswers({ answers: "coming" })).toEqual([]);
  });
});

describe("how often one teammate is heard", () => {
  const run = (steps: [string, number, boolean?][]) => {
    let b: HeardBook = new Map();
    return steps.map(([id, at, up]) => { const r = takeAsk(b, "priya", id, !!up, T + at); b = r.book; return r.how; });
  };
  it("the same ask once, whatever repeats it", () => { expect(run([["a", 0], ["a", 20_000], ["a", 300_000]])).toEqual(["card", "drop", "drop"]); });
  it("a flood is mostly dropped", () => { expect(run([["a", 0], ["b", 10], ["c", 20], ["d", 14_999]])).toEqual(["card", "drop", "drop", "drop"]); });
  it("one card a minute; a newer ask replaces the one that is up, and else shows in the list only", () => {
    expect(run([["a", 0], ["b", 20_000, true], ["c", 40_000], ["d", 61_000]])).toEqual(["card", "card", "list", "card"]);
  });
  it("one sender does not hold another back, and the memory is bounded", () => {
    let b: HeardBook = new Map();
    for (let i = 0; i < 200; i++) { const r = takeAsk(b, `p${i}`, "a", false, T); expect(r.how).toBe("card"); b = r.book; }
    expect(b.size).toBe(64);
    expect(b.has("p199")).toBe(true);
  });
});

it("says who asks, in what and where", () => {
  expect(askSays({ name: "Priya", item: plan, appName: "Canvas" })).toBe("Priya asks you to join them in Launch plan in Canvas.");
});
