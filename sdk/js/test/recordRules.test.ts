// What a record does by itself in a made app (sdk/types/recordRules.ts): the declaration, what a change sets, and the way back.
import { describe, expect, it } from "vitest";
import { type RecordRule, readRules, RULE_LIMITS, type RuleField, rulesText, ruleTools } from "@mini/types/recordRules";

const FIELDS: RuleField[] = [
  { name: "title", type: "text", required: true }, { name: "stage", type: "choice", options: ["New", "Talking", "Won", "Lost"], was: { Closed: "Won" } }, { name: "paid", type: "yesno" },
  { name: "owner", type: "text" }, { name: "askedBy", type: "text" }, { name: "followUp", type: "date" }, { name: "meet", type: "datetime" }, { name: "due", type: "date" }, { name: "note", type: "long" },
  { name: "score", type: "number" }, { name: "code", type: "text", unique: true }, { name: "tags", type: "list" }, { name: "total", type: "number", works: {} }, { name: "room", type: "link", table: "rooms" }, { name: "next", type: "link", table: "rooms" },
];
const read = (raw: unknown, hidden: string[] = [], fixed: string[] = []) => readRules(raw, "deals", FIELDS, new Set(hidden), fixed);
const rules = (raw: unknown): RecordRule[] => { const r = read(raw); expect(r.problems).toEqual([]); return r.rules; };
const types = Object.fromEntries(FIELDS.map((f) => [f.name, f.type]));
const deal = (o: object = {}): Record<string, unknown> => ({ id: "a", title: "Roof", stage: "New", paid: false, owner: "", askedBy: "Asha", followUp: null, meet: null, due: null, note: "", score: null, code: "", tags: [], room: null, next: null, ...o });
/** A Friday. */
const NOW = new Date(2030, 0, 4, 15, 20);
const later = (ms: number) => new Date(NOW.getTime() + ms);
const tools = ruleTools();
const go = (r: RecordRule[], from: Record<string, unknown>, patch: object, me = "Priya", now = NOW) => tools.act(r, types, from, { ...from, ...patch }, me, [], now);

describe("the declaration", () => {
  it("reads what a field becomes, whatever the case, and writes it back the same", () => {
    const said = { "stage: won": { owner: "me", followUp: "In 3 days", meet: "2 weeks after due", "note?": "Send the contract", score: 5, tags: "" }, "paid: yes": { due: "a month before followUp", title: "same as askedBy", next: "same as room", stage: "talking" }, "stage:Closed ": {} };
    const { "stage:Closed ": _c, ...ok } = said, got = rules(ok);
    expect(got).toEqual([
      { field: "stage", is: "Won", set: [{ field: "owner", to: { me: true } }, { field: "followUp", to: { day: { n: 3, unit: "day" } } }, { field: "meet", to: { day: { n: 2, unit: "week", of: "due" } } }, { field: "note", empty: true, to: { value: "Send the contract" } }, { field: "score", to: { value: 5 } }, { field: "tags", to: { value: "" } }] },
      { field: "paid", is: true, set: [{ field: "due", to: { day: { n: -1, unit: "month", of: "followUp" } } }, { field: "title", to: { same: "askedBy" } }, { field: "next", to: { same: "room" } }, { field: "stage", to: { value: "Talking" } }] },
    ]);
    expect(rules(rulesText(got))).toEqual(got);
    expect(rules({ "stage: Closed": { owner: "Ben" } })[0]?.is).toBe("Won");
    expect(rulesText(rules({ "stage: Won": { followUp: "in 2 working days", due: "today", meet: "1 year" } }))).toEqual({ "stage: Won": { followUp: "in 2 working days", due: "today", meet: "in 12 months" } });
  });
  it("says what does not fit, by rule and field", () => {
    const wrong = (raw: unknown) => read(raw).problems.join(" ");
    expect(wrong([])).toMatch(/must be one object/);
    expect(wrong({ "stage: Gone": { owner: "me" } })).toMatch(/never is\. It is one of "New", "Talking", "Won", "Lost"/);
    expect(wrong({ "owner: Ben": { stage: "Won" } })).toMatch(/must start with a choice or yesno field/);
    expect(wrong({ "stage: Won": "me" })).toMatch(/which fields to set/);
    expect(wrong({ "stage: Won": { nope: 1 } })).toMatch(/"nope", which is not a field/);
    expect(wrong({ "stage: Won": { total: 1 } })).toMatch(/not a field that is kept/);
    expect(wrong({ "stage: Won": { stage: "Lost" } })).toMatch(/the field it goes by/);
    expect(wrong({ "stage: Won": { followUp: "soon" } })).toMatch(/is a date: say "today"/);
    expect(wrong({ "stage: Won": { followUp: "2 days after owner" } })).toMatch(/not a date field/);
    expect(wrong({ "stage: Won": { code: "A1" } })).toMatch(/unique/);
    expect(wrong({ "stage: Won": { title: "" } })).toMatch(/cannot be emptied/);
    expect(wrong({ "stage: Won": { score: "many" } })).toMatch(/is a number/);
    expect(wrong({ "stage: Won": { room: "Blue" } })).toMatch(/only empty it/);
    expect(wrong({ "stage: Won": { owner: "me" }, "stage: won": { note: "x" } })).toMatch(/there twice/);
    expect(wrong({ "stage: Won": { note: "x".repeat(RULE_LIMITS.text + 1) } })).toMatch(/longer than/);
    expect(read({ "stage: Won": { due: "today" } }, [], ["due"]).problems.join()).toMatch(/when the next one comes/);
  });
  it("passes over a field that a person took away, and says nothing of it", () => {
    expect(read({ "stage: Won": { owner: "me", followUp: "today" } }, ["owner"])).toEqual({ rules: [{ field: "stage", is: "Won", set: [{ field: "followUp", to: { day: { n: 0, unit: "day" } } }] }], problems: [] });
    expect(read({ "stage: Won": { owner: "same as askedBy" } }, ["askedBy"])).toEqual({ rules: [], problems: [] });
    expect(read({ "stage: Won": { owner: "me" } }, ["stage"])).toEqual({ rules: [], problems: [] });
  });
});

describe("a change", () => {
  const won = rules({ "stage: Won": { owner: "me", followUp: "in 3 days", "note?": "Send the contract" }, "stage: Lost": { followUp: "" }, "paid: yes": { due: "2 working days" } });
  it("sets what the rule says, by whoever made it, and keeps what was there", () => {
    const r = go(won, deal({ owner: "Ben" }), { stage: "Won" });
    expect(r).toMatchObject({ stage: "Won", owner: "Priya", followUp: "2030-01-07", note: "Send the contract" });
    expect(tools.live(r)).toEqual([{ field: "stage", from: "New", is: "Won", set: { owner: { was: "Ben", is: "Priya" }, followUp: { was: null, is: "2030-01-07" }, note: { was: "", is: "Send the contract" } } }]);
    expect({ ...r, ...tools.undo(r) }).toEqual({ ...deal({ owner: "Ben", stage: "Won" }), _auto: null });
  });
  it("leaves alone what was typed with it, what is filled in, and who it is where no name is known", () => {
    expect(go(won, deal({ note: "Mine" }), { stage: "Won", followUp: "2030-02-01" }, "")).toMatchObject({ followUp: "2030-02-01", note: "Mine", owner: "" });
    const same = deal({ stage: "Won" });
    expect(go(won, same, { title: "Roofs" })).not.toHaveProperty("_auto");
    expect(go(won, deal(), { stage: "Talking" })).not.toHaveProperty("_auto");
  });
  it("counts working days over a weekend, months to their last day, and from a date of the record", () => {
    expect(go(won, deal(), { paid: true })).toMatchObject({ due: "2030-01-08" });
    const r = rules({ "stage: Won": { due: "1 month after followUp", meet: "3 days before followUp" } });
    expect(go(r, deal({ followUp: "2030-01-31" }), { stage: "Won" })).toMatchObject({ due: "2030-02-28", meet: "2030-01-28T09:00" });
    expect(go(r, deal(), { stage: "Won" })).toMatchObject({ due: null, meet: null });
    expect(go(rules({ "stage: Won": { meet: "today", followUp: "same as meet" } }), deal({ meet: "2030-03-01T10:00" }), { stage: "Won" })).toMatchObject({ meet: "2030-01-04T15:20", followUp: "2030-03-01" });
  });
  it("starts no other rule with what it sets", () => {
    const r = rules({ "paid: yes": { stage: "Won" }, "stage: Won": { owner: "Ben" } });
    expect(go(r, deal(), { paid: true })).toMatchObject({ stage: "Won", owner: "" });
  });
  it("taken back at once, takes back what it set; later the change is one like any other", () => {
    const at = go(won, deal({ owner: "Ben", followUp: "2030-05-05" }), { stage: "Won" });
    expect(go(won, at, { stage: "New" }, "Priya", later(20_000))).toEqual({ ...deal({ owner: "Ben", followUp: "2030-05-05" }), _auto: null });
    // Changed by hand since: that stays.
    expect(go(won, { ...at, owner: "Chen" }, { stage: "New" }, "Priya", later(20_000))).toMatchObject({ owner: "Chen", followUp: "2030-05-05" });
    expect(go(won, at, { stage: "New" }, "Priya", later(600_000))).toMatchObject({ owner: "Priya", followUp: "2030-01-07" });
  });
  it("goes round and round where stages do, and a quick way back starts nothing", () => {
    const loans = rules({ "stage: Won": { owner: "me" }, "stage: New": { owner: "" } });
    const out = go(loans, deal(), { stage: "Won" });
    const back = go(loans, out, { stage: "New" }, "Priya", later(600_000));
    expect(back).toMatchObject({ owner: "" });
    expect(go(loans, back, { stage: "Won" }, "Chen", later(610_000))).toMatchObject({ owner: "Priya", _auto: null });
    // From a stage without a rule into one with it, and back: the rule of the first does not start.
    const only = rules({ "stage: New": { owner: "Desk" } }), left = go(only, deal({ owner: "Ben" }), { stage: "Won" });
    expect(go(only, left, { stage: "New" }, "Priya", later(5_000))).toMatchObject({ owner: "Ben" });
    expect(go(only, left, { stage: "New" }, "Priya", later(90_000))).toMatchObject({ owner: "Desk" });
  });
  it("tells no reason that no longer holds", () => {
    const at = go(won, deal(), { stage: "Won" });
    expect(tools.live({ ...at, owner: "Chen", followUp: null })).toEqual([expect.objectContaining({ set: { note: { was: "", is: "Send the contract" } } })]);
    expect(tools.live({ ...at, stage: "Talking" })).toEqual([]);
    for (const bad of [null, 1, {}, { at: 1, did: [null] }, { at: "x", did: [] }]) expect(tools.live({ ...at, _auto: bad })).toEqual([]);
    expect(tools.quiet(at, { ...at, title: "Roofs" })).toHaveProperty("_auto.did");
    expect(tools.quiet(at, { ...at, owner: "" })).toMatchObject({ _auto: null });
  });
  it("on a new one sets only what nobody filled in", () => {
    const r = rules({ "stage: New": { owner: "me", followUp: "in 1 week", paid: true } }), add = (o: object, given: string[] = Object.keys(o)) => tools.act(r, types, null, deal(o), "Priya", given, NOW);
    expect(add({})).toMatchObject({ owner: "Priya", followUp: "2030-01-11", paid: true });
    expect(add({ owner: "Ben", paid: false })).toMatchObject({ owner: "Ben", paid: false, followUp: "2030-01-11" });
    expect(tools.live(add({}))[0]?.from).toBeNull();
  });
  it("writes over nothing that is too long to keep twice", () => {
    expect(go(rules({ "stage: Won": { note: "x" } }), deal({ note: "y".repeat(5000) }), { stage: "Won" }).note).toHaveLength(5000);
  });
});
