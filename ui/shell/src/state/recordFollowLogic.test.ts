// "Tell me what is new" on a record of a made app: the choice as it is kept, and the rows it makes of what teammates did.
import { expect, it } from "vitest";
import type { CoreEntry } from "@mini/types/coreRoom";
import { group, madeOf } from "./inboxLogic";
import { rowsMade } from "./inboxAppsLogic";
import { changedIn, changedWords, FOLLOWS_MAX, followKey, followRowsOf, NO_FOLLOWS, overFor, parseFollows, parsePast, pastOf, removedIn, together, withFollow, withoutFollows, type Follow, type FollowTable, type Past } from "./recordFollowLogic";

const NOW = Date.parse("2026-03-04T10:00:00Z"), MIN = 60_000, DAY = 86_400_000, APP = "local.leads", TEAM = "k3y9k3y9";
const table: FollowTable = { team: TEAM, table: "leads", one: "lead", many: "leads", title: "name", fields: [
  { name: "name", words: "name", type: "text" }, { name: "stage", words: "stage", type: "choice" }, { name: "due", words: "due date", type: "date" }, { name: "notes", words: "notes", type: "long" }, { name: "won", words: "won", type: "yesno" }, { name: "value", words: "value", type: "number" }, { name: "tags", words: "tags", type: "list" },
] };
const follow = (over: Partial<Follow> = {}): Follow => ({ account: "a", org: "org", workspace: "ws", app: APP, appName: "Leads", table: "leads", id: "r1", name: "Acme", at: NOW - 60 * MIN, ...over });
const change = (over: object = {}) => ({ id: "r1", seq: 5, kind: "edit", by: "ben", began: NOW - 5 * MIN, at: NOW - 4 * MIN, before: { name: "Acme", stage: "New" }, after: { name: "Acme", stage: "Won" }, ...over });
const past = (changes: object[], now: object | null = { name: "Acme", stage: "Won" }): Past => parsePast({ changes, names: { ben: "Ben Ode", gone: "Gil Moss" }, ...(now ? { now: { id: "r1", value: now, seq: 5 } } : {}) }, "r1");
const comment = (id: string, over: Partial<CoreEntry> = {}, value: object = {}): CoreEntry => ({ id, value: { t: "leads", r: "r1", text: "They called", by: "Ben Ode", ...value }, seq: 9, by: "ben", at: NOW - 3 * MIN, ...over });
const rows = (p: Past, comments: CoreEntry[] = [], f = follow()) => followRowsOf(f, table, { orgName: "Acme Ltd", me: "me", past: p, comments, people: new Map([["ben", "Ben Ode"]]) }, NOW);
const words = (r: ReturnType<typeof rows>) => r.map((x) => `${"sender" in x.note ? x.note.sender : ""} ${madeOf(x.note)?.what} ${madeOf(x.note)?.name}${"body" in x.note && x.note.body ? `: ${x.note.body}` : ""}`);

it("says who changed the record and what it holds now, and never a change of one's own or from before it was followed", () => {
  expect(words(rows(past([change(), change({ seq: 4, by: "me", began: NOW - 9 * MIN }), change({ seq: 3, began: NOW - 90 * MIN, at: NOW - 80 * MIN }), change({ seq: 2, kind: "add", before: null })])))).toEqual(["Ben Ode changed Acme in Leads: Stage: Won"]);
  expect(rows(past([change({ at: NOW - 20 * DAY, began: NOW - 20 * DAY })]), [], follow({ at: NOW - 30 * DAY }))).toEqual([]);
  // Somebody who left is still named by the Portal; one nobody can name is a teammate.
  expect(words(rows(past([change({ by: "gone" }), change({ seq: 4, by: "nobody", began: NOW - 30 * MIN, at: NOW - 30 * MIN })])))).toEqual(["Gil Moss changed Acme in Leads: Stage: Won", "A teammate changed Acme in Leads: Stage: Won"]);
});

it("says in one row what two teammates did, what was said before what was changed", () => {
  const two = past([change(), change({ seq: 4, by: "gone", began: NOW - 9 * MIN, at: NOW - 8 * MIN, before: { due: "" }, after: { value: 40 } })]);
  const row = (r: ReturnType<typeof rows>) => group(null, r, NOW)[0]?.items[0];
  expect(row(rows(two))).toMatchObject({ who: "Ben Ode", said: "Stage: Won", also: { who: "Gil Moss", words: "Value: 40" }, count: 2 });
  expect(row(rows(two))?.label).toContain("Gil Moss: Value: 40.");
  expect(row(rows(past([change({ at: NOW - MIN }), change({ seq: 4, by: "gone", began: NOW - 2 * MIN, at: NOW - 2 * MIN })]), [comment("c1", { at: NOW - 9 * MIN })]))?.also).toEqual({ who: "Ben Ode", words: "They called" });
  // One change says itself, and what was read already is told no more.
  expect(row(rows(past([change()])))?.also).toBeUndefined();
  expect(row(rows(two).map((i, n) => (n ? { ...i, note: { ...i.note, readAt: NOW } } : i)))?.also).toBeUndefined();
});

it("names what changed in words: values that are short, only the name of what is long, and at most four", () => {
  const all = changedIn(table, { name: "Acme" }, { name: "Acme", stage: "Won", due: "2027-01-05", notes: "a long story", won: true, value: 1200, tags: ["vip", "eu"] });
  expect(all.map((x) => x.field.name)).toEqual(["stage", "due", "notes", "won", "value", "tags"]);
  expect(changedWords(all)).toMatch(/^Stage: Won; Due date: .*2027.*; Notes; Won: yes; 2 more$/);
  expect(changedWords(changedIn(table, { tags: ["vip"], stage: "Won" }, { tags: ["vip", "eu"], stage: "" }))).toBe("Stage: empty; Tags: vip, eu");
  expect(changedWords(changedIn(table, { stage: "New" }, { stage: "@{user:me} hi" }))).not.toContain("@{");
});

it("tells what was written since, also in a change that began before the record was asked for", () => {
  // The Portal makes one change of what somebody writes on end: Ben added Acme at 3, Sara asked for it at 5, and Ben went on with it to 8.
  const f = follow({ seq: 5 }), added = change({ kind: "add", seq: 8, began: NOW - 70 * MIN, at: NOW - MIN, before: null, after: { name: "Acme", stage: "Won", due: "2027-01-05" } });
  const at = (fieldVersions: object, changes: object[]) => parsePast({ changes, names: {}, now: { id: "r1", value: { name: "Acme", stage: "Won", due: "2027-01-05" }, seq: 9, fieldVersions } }, "r1");
  expect(words(rows(at({ name: 3, stage: 8, due: 4, order: 8 }, [added]), [], f))).toEqual(["Ben Ode changed Acme in Leads: Stage: Won"]);
  expect(rows(at({ name: 3, stage: 5, order: 8 }, [added]), [], f)).toEqual([]);
  expect(rows(at({ name: 3, stage: 5 }, [{ ...added, seq: 5 }]), [], f)).toEqual([]);
  // Going on with a change that began before: what was written before is not told again. One that another person wrote over since is told by theirs.
  const went = change({ seq: 8, began: NOW - 70 * MIN, at: NOW - MIN, before: { name: "Acme" }, after: { name: "Acme", stage: "Won", due: "2027-01-05" } });
  expect(words(rows(at({ name: 3, stage: 4, due: 8 }, [went]), [], f))[0]).toMatch(/^Ben Ode changed Acme in Leads: Due date: .*2027$/);
  expect(words(rows(at({ name: 3, stage: 9 }, [went]), [], f))).toEqual(["Ben Ode changed Acme in Leads"]);
  // The number counts, not the clock of this computer; without one, the time does.
  expect(rows(past([change({ seq: 6, began: NOW - 90 * MIN, at: NOW - 80 * MIN })]), [], f)).toHaveLength(1);
  expect(words(rows(past([added]), [], follow()))).toEqual(["Ben Ode changed Acme in Leads"]);
});

it("makes nothing of a change no field shows: the app's own marks, and a field a new version added empty", () => {
  expect(rows(past([change({ after: { name: "Acme", stage: "New", "~~x": "1", order: 4, won: false, notes: "" } })]))).toEqual([]);
});

it("reads a field under the name it has now", () => {
  const t: FollowTable = { ...table, moved: { stage: ["status"] } };
  expect(changedIn(t, { name: "Acme", status: "New" }, { name: "Acme", status: "Won" }).map((x) => [x.field.name, x.value])).toEqual([["stage", "Won"]]);
});

it("is one row while somebody types on, and a new one once another field changes", () => {
  const id = (over: object) => rows(past([change(over)]))[0]?.note.id;
  expect(id({ at: NOW - MIN, seq: 8, after: { name: "Acme", stage: "Lost" } })).toBe(id({}));
  expect(id({ after: { name: "Acme", stage: "Won", won: true } })).not.toBe(id({}));
});

it("says that the record was removed and put back, by its name", () => {
  const gone = change({ seq: 6, kind: "gone", began: NOW - 2 * MIN, at: NOW - 2 * MIN, before: { name: "Acme Two" }, after: null });
  expect(words(rows(past([gone], null), [comment("c1")]))).toEqual(["Ben Ode removed Acme Two in Leads"]);
  const back = change({ seq: 7, kind: "back", began: NOW - MIN, at: NOW - MIN, before: null, after: { name: "Acme Two" } });
  expect(words(rows(past([back, gone], { name: "Acme Two" }))).slice(0, 1)).toEqual(["Ben Ode back Acme Two in Leads"]);
  // Fields put back are a change to it.
  expect(words(rows(past([change({ kind: "back" })])))).toEqual(["Ben Ode changed Acme in Leads: Stage: Won"]);
  expect(overFor(past([gone], null), NOW)).toBe(false);
  expect(overFor(past([{ ...gone, at: NOW - 15 * DAY }], null), NOW)).toBe(true);
  expect(overFor(past([change({ at: NOW - 15 * DAY })]), NOW)).toBe(false);
});

it("brings what is said of this record, once, also for an app that sends everything", () => {
  const said = [comment("c1"), comment("c2", { by: "me" }), comment("c3", {}, { r: "r2" }), comment("c4", { at: NOW - 90 * MIN }), comment("c5", {}, { text: " " })];
  expect(words(rows(past([]), said))).toEqual(["Ben Ode said Acme in Leads: They called"]);
  const all = rowsMade({ account: "a", org: "org", orgName: "Acme Ltd", workspace: "ws", app: APP, name: "Leads", since: NOW - 60 * MIN, me: "me", from: { team: TEAM, tables: [{ table: "leads", one: "lead", many: "leads", names: ["name"] }] }, comments: [comment("c1")], records: new Map([["leads", [{ id: "r1", value: { name: "Acme" }, seq: 1, by: "ben", at: NOW - DAY }]]]), people: new Map() }, NOW);
  expect(all).toHaveLength(1);
  expect(together(all, rows(past([change()]), [comment("c1")])).map((i) => madeOf(i.note)?.what)).toEqual(["said", "changed"]);
});

it("knows from the room alone who changed or removed it, for a Portal that keeps no changes", () => {
  const now = pastOf({ id: "r1", value: { name: "Acme" }, seq: 5, by: "ben", at: NOW - MIN });
  expect(words(rows(now))).toEqual(["Ben Ode changed Acme in Leads"]);
  const raw = { head: 9, entries: { r1: { tomb: true, by: "ben", at: NOW - MIN, seq: 8 }, r2: { value: {}, seq: 1 } } };
  expect(words(rows(pastOf(undefined, removedIn(raw, "r1"))))).toEqual(["Ben Ode removed Acme in Leads"]);
  expect(rows(pastOf(undefined, removedIn({ entries: {} }, "r1")))).toEqual([]);
});

it("keeps each record once with what its table holds, lets go of a table nobody needs, and reads back only what is a choice", () => {
  const one = withFollow(NO_FOLLOWS, follow(), table), two = withFollow(one, follow({ at: NOW }), table), three = withFollow(two, follow({ id: "r2", name: "Bolt", at: NOW + 1 }), table);
  expect(two.list).toHaveLength(1);
  expect(three.list.map((f) => f.name)).toEqual(["Bolt", "Acme"]);
  expect(parseFollows(JSON.parse(JSON.stringify(three)))).toEqual(three);
  expect(withoutFollows(three, new Set(three.list.map(followKey)))).toEqual(NO_FOLLOWS);
  expect(parseFollows({ ...three, list: [follow({ seq: 7 })] }).list[0]?.seq).toBe(7);
  expect(followKey(follow({ org: "a/org", workspace: "a/ws" }))).toBe(followKey(follow()));
  const bad = (over: object) => parseFollows({ ...three, list: [{ ...follow(), ...over }] }).list;
  expect([bad({ app: "dev.mini.tasks" }), bad({ at: "x" }), bad({ table: "other" }), bad({ id: "" })]).toEqual([[], [], [], []]);
  for (const x of [undefined, null, "x", [], { list: {} }, { list: [follow()], tables: { [`${APP} leads`]: { ...table, team: "../x" } } }]) expect(parseFollows(x)).toEqual(NO_FOLLOWS);
  const many = parseFollows({ tables: three.tables, list: Array.from({ length: 80 }, (_, i) => follow({ id: `x${i}`, at: NOW + i })) });
  expect(many.list).toHaveLength(FOLLOWS_MAX);
  expect(many.list[0]?.id).toBe("x79");
});
