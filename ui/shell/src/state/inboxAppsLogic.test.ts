// What a made app may send to the inbox: the choice as it is kept, whose a row is, what is kept back, and the rows of "everything".
import { expect, it } from "vitest";
import type { OrgNotification } from "@mini/types";
import type { CoreEntry } from "@mini/types/coreRoom";
import { appOfRow, besidePortal, choiceKey, holdApps, keptWords, levelOf, MADE_DAYS, parseChoices, parseRead, rowsMade, withLevel, withRead, type AppChoice, type MadeFrom } from "./inboxAppsLogic";
import { madeOf, toItems, waitsOnMe } from "./inboxLogic";

const NOW = Date.parse("2026-03-04T10:00:00Z"), MIN = 60_000, APP = "local.leads", TEAM = "k3y9k3y9", KEY = "record:leads:r1";
const from = { team: TEAM, tables: [{ table: "leads", one: "lead", many: "leads", names: ["name", "company"] }] };
const choice = (level: AppChoice["level"], over: Partial<AppChoice> = {}): AppChoice => ({ account: "a", org: "a/org", app: APP, name: "Leads", level, at: NOW - 60 * MIN, from, ...over });
const said = (id: string, over: object = {}) => ({ id, kind: "message", conversationId: "cnv_1", messageId: `m_${id}`, title: `comments:${APP}:${KEY}`, sender: "Ben", body: "@{user:me} look", workspaceId: "ws", projectId: null, createdAt: NOW, readAt: null, ...over }) as OrgNotification;
const items = (...n: OrgNotification[]) => toItems("a", "a/org", "Acme", n);
const entry = (id: string, value: object, over: Partial<CoreEntry> = {}): CoreEntry => ({ id, value, seq: 1, by: "ben", at: NOW - 5 * MIN, ...over });
const lead = (id: string, name: string, over: Partial<CoreEntry> = {}, value: object = {}) => entry(id, { name, createdAt: over.at ?? NOW - 5 * MIN, addedBy: "Ben Ode", addedById: over.by ?? "ben", ...value }, over);
const comment = (id: string, text: string, over: Partial<CoreEntry> = {}) => entry(id, { t: "leads", r: "r1", text, by: "Ben Ode" }, over);
const made = (records: CoreEntry[], comments: CoreEntry[] = [], over: Partial<MadeFrom> = {}) =>
  rowsMade({ account: "a", org: "a/org", orgName: "Acme", workspace: "ws", app: APP, name: "Leads", since: NOW - 60 * MIN, me: "me", from, comments, records: new Map([["leads", records]]), people: new Map([["ben", "Ben Ode"], ["priya", "Priya Shah"]]), ...over }, NOW);
const names = (rows: ReturnType<typeof made>) => rows.map((r) => `${"sender" in r.note ? r.note.sender : ""} ${madeOf(r.note)?.what} ${madeOf(r.note)?.name}`);

it("keeps each app once for an organisation, and only choices that differ from how Mini comes", () => {
  const all = withLevel([], choice("all"), "all");
  expect(levelOf(all, { account: "a", org: "org", app: APP })).toBe("all"); // the id with or without its account is one organisation
  expect(levelOf(all, { account: "b", org: "org", app: APP })).toBe("mine");
  const none = withLevel(all, choice("all", { at: NOW }), "none");
  expect(none.map((c) => c.level)).toEqual(["none"]);
  expect(withLevel(none, choice("none"), "mine")).toEqual([]);
});

it("reads back what it kept, and leaves out what is no choice", () => {
  const good = choice("all");
  expect(parseChoices(JSON.parse(JSON.stringify([good])))).toEqual([good]);
  expect(parseChoices([{ ...good, level: "mine" }, { ...good, app: "dev.mini.tasks" }, { ...good, at: "x" }, null, 4])).toEqual([]);
  expect(parseChoices("x")).toEqual([]);
  expect(parseChoices([{ ...good, from: { team: "../x", tables: [] } }])[0]?.from).toBeUndefined();
  expect(parseRead({ k: ["a", 1, "b"], j: 3 })).toEqual({ k: ["a", "b"] });
});

it("knows whose a row is, and never takes a message to the person for an app's", () => {
  expect(appOfRow(said("n1"))).toBe(APP);
  expect(appOfRow(said("n2", { title: "comments:dev.mini.tasks:t1" }))).toBeNull();
  expect(appOfRow(said("n3", { title: "general" }))).toBeNull();
  expect(appOfRow(said("n4", { title: null, body: "lunch?" }))).toBeNull();
});

it("keeps back what an app that sends nothing sent, work for the person too, and leaves what was read", () => {
  const [a, b, c, read] = items(said("n1"), said("n2", { body: "well" }), said("n3", { title: "general" }), said("n4", { readAt: NOW }));
  const { heard, held } = holdApps([a, b, c, read], [choice("none")]);
  expect(heard).toEqual([c, read]);
  const kept = held.get(choiceKey(choice("none"))) ?? [];
  expect(kept).toEqual([a, b]);
  const waits = kept.filter((i) => waitsOnMe(i.note, "me")).length;
  expect(keptWords(kept, () => "me")).toBe(waits ? `2 updates, ${waits} waits on you` : "2 updates");
  expect(keptWords([], () => "me")).toBe("Nothing new");
  expect(holdApps([a], [choice("all")]).heard).toEqual([a]);
  expect(holdApps([a], [choice("none", { org: "other" })]).heard).toEqual([a]);
});

it("makes a row for each new record and comment of a teammate, and none for one's own or an older one", () => {
  const rows = made(
    [lead("r1", "Acme"), lead("r2", "Mine", { by: "me" }), lead("r3", "Old", { at: NOW - 90 * MIN }), lead("r4", "Changed today", {}, { createdAt: NOW - 90 * MIN })],
    [comment("c-1", "Call them", { by: "priya", at: NOW - MIN }), comment("c-2", "Me", { by: "me" }), comment("c-3", "Before", { at: NOW - 61 * MIN })],
  );
  expect(names(rows)).toEqual(["Priya Shah said Acme in Leads", "Ben Ode added Acme in Leads"]);
  expect(rows[0].note).toMatchObject({ title: `comments:${APP}:${KEY}`, workspaceId: "ws", readAt: null });
  expect(rows.every((r) => !waitsOnMe(r.note, "me"))).toBe(true);
});

it("goes back only so far, however long ago it was chosen", () => {
  expect(made([lead("r1", "Acme", { at: NOW - (MADE_DAYS + 1) * 86_400_000 })], [], { since: 0 })).toEqual([]);
});

it("says many of one kind by one person in one row, and says it again when more come", () => {
  const some = (n: number) => Array.from({ length: n }, (_, i) => lead(`x${i}`, `L${i}`, { at: NOW - (30 - i) * MIN }));
  expect(names(made(some(3)))).toHaveLength(3);
  const five = made(some(5)), six = made(some(6));
  expect(names(five)).toEqual(["Ben Ode added 5 leads in Leads"]);
  expect(madeOf(five[0].note)?.key).toBeUndefined();
  expect(six[0].key).not.toBe(five[0].key);
});

it("names a record by its title now or before, and one without a name plainly", () => {
  expect(names(made([lead("r1", "", {}, { company: "Old Ltd" }), lead("r2", " ", { at: NOW - 6 * MIN })]))).toEqual(["Ben Ode added Old Ltd in Leads", "Ben Ode added Lead without a name in Leads"]);
});

it("leaves to the Portal's row what the Portal told, wherever it was written, and joins the rest to it", () => {
  const rows = made([lead("r1", "Acme")], [comment("m-m_n1", "From the inbox", { at: NOW - 30 * MIN }), comment("c-1", "@Me look at it"), comment("c-2", "Another")]);
  const portal = items(said("n1", { body: "x" }), said("n2", { sender: "Ben Ode", body: "@{user:me} look at it", createdAt: NOW - 4 * MIN }));
  const left = besidePortal(rows, portal);
  expect(left.map((r) => ("body" in r.note ? r.note.body : ""))).toEqual(["", "Another"]);
  expect(left.every((r) => r.note.kind === "message" && r.note.conversationId === "cnv_1")).toBe(true);
  // With no row of the Portal's, the record's discussion says which conversation it is.
  expect(besidePortal(rows, [], () => "cnv_9").every((r) => r.note.kind === "message" && r.note.conversationId === "cnv_9")).toBe(true);
});

it("keeps what was read by its app, once", () => {
  const rows = made([lead("r1", "Acme")]), once = withRead({}, rows);
  expect(Object.keys(once)).toEqual([choiceKey(choice("all"))]);
  expect(withRead(once, [...rows, ...items(said("n1"))])).toEqual(once);
});
