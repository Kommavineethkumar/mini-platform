// A record of an app the team made, as a card (things.ts `record`, recordMove.ts, thingReads.ts): what is kept, what is said, who may
// change it. The one place where it is played whole is things.ui.test.tsx.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Looked, RecordCard } from "@mini/types/recordCard";
import { itemLink } from "@mini/types/itemLink";

const shared = vi.hoisted(() => ({ look: undefined as unknown, find: undefined as unknown, set: undefined as unknown }));
vi.mock("@mini/sdk", async (actual) => ({ ...(await actual<typeof import("@mini/sdk")>()), mini: { get shared() { return shared; } } }));
import { lookedState, NotSet, recordNow, recordThing, recordTo, setStatus } from "../src/recordMove";
import { findThings, offeredKinds, readThings } from "../src/thingReads";
import { linkedThings, settleThings } from "../src/thingsIn";
import { keptOn, nextState, readThing, splitThings, thingCards, thingFace, thingKey, thingName, thingOf, wentPlain, whereFrom, type KnownThing, type RecordThing, type ThingState } from "../src/things";
import type { DocOp, ShapeId } from "../src/model";

const APP = "dev.mini.sales", KEY = "record:leads:r1", HERE = { workspace: "acc/ws_1" }, NOW = new Date("2026-12-28T10:00").getTime();
const LEAD: RecordThing = { kind: "record", app: APP, key: KEY, from: "Sales", title: "Acme" };
const status = (o: Partial<NonNullable<RecordCard["status"]>> = {}) => ({ field: "status", value: "New", label: "New", done: false, choices: [{ label: "New", value: "New", done: false }, { label: "Won", value: "Won", done: true }], ...o });
const record = (o: Partial<RecordCard> = {}): RecordCard => ({ app: APP, key: KEY, appName: "Sales", title: "Acme", kind: "Lead", dates: [{ label: "Call", day: "2026-12-30" }], status: status(), ...o });
const known = (s: ThingState | undefined): KnownThing => { if (s?.is !== "known") throw new Error("not known"); return s; };
beforeEach(() => { shared.look = vi.fn(async (items: { app: string; key: string }[]): Promise<Looked[]> => items.map((i) => ({ ...i, is: "here", record: record(i) }))); shared.find = vi.fn(async () => ({ records: [record()], missed: false })); });
afterEach(() => { shared.look = shared.find = shared.set = undefined; });

describe("what is kept on the board", () => {
  it("is the app and the record's key, read strictly; an item kept before this kind came is one too", () => {
    expect(readThing({ ...LEAD, notes: "x" })).toEqual(LEAD);
    for (const bad of [{ app: "https://x" }, { key: "task:1" }, { key: "record:Leads!:1" }, { key: 4 }]) expect(readThing({ ...LEAD, ...bad }), JSON.stringify(bad)).toBeNull();
    expect(readThing({ ...LEAD, from: 4 })).toEqual({ kind: "record", app: APP, key: KEY, title: "Acme" });
    expect(readThing({ kind: "item", app: APP, id: KEY, shared: true, title: "Acme" })).toEqual({ kind: "record", app: APP, key: KEY, title: "Acme" });
  });
  it("stays on a shared board of its workspace, whatever project, and of no other", () => {
    const put = (t: RecordThing): DocOp => ({ op: "create", id: "c:1" as ShapeId, shape: [...thingCards([t]).doc.values()][0] as never }), project = { workspace: "ws_1", project: "p2" };
    for (const t of [LEAD, { ...LEAD, place: HERE }]) { const ops = [put(t)]; expect(splitThings(ops, project)).toBe(ops); }
    const away = put({ ...LEAD, place: { workspace: "acc/ws_2" } });
    expect(splitThings([away], project)[0]).not.toHaveProperty("shape.thing");
    expect(wentPlain([(away as unknown as { shape: never }).shape], project)).toBe("Only records from this workspace can stay live here, so this was added as a plain box.");
    expect([whereFrom(LEAD, HERE), whereFrom({ ...LEAD, place: HERE }, project)]).toEqual(["here", "here"]);
    expect(thingOf([...thingCards([LEAD]).doc.values()][0], true)).toEqual(LEAD);
  });
  it("names it on the workspace's board, and on a project's only its app: not everyone there is in the workspace", () => {
    expect(recordThing(record(), HERE, { workspace: "ws_1" })).toEqual({ ...LEAD, place: HERE });
    expect(recordThing(record(), HERE, { workspace: "ws_1", project: "p" }).title).toBe("A record in Sales");
    // Nor does everyone in the workspace see it: the board keeps no name.
    expect(recordThing({ ...record(), limited: true }, HERE, { workspace: "ws_1" }).title).toBe("A record in Sales");
    expect(keptOn({ kind: "task", id: "t", title: "Fix" }, { workspace: "ws_1", project: "p" }).title).toBe("Fix");
    // The Agent and a copy read what is kept.
    expect(thingName(LEAD)).toBe("Record: Acme, in Sales");
  });
});

describe("how it is now", () => {
  it("says its kind and dates, and its status as a pill; someone who may only look has nothing to choose from", () => {
    const now = recordNow(record(), NOW);
    expect(thingFace(LEAD, now)).toMatchObject({ title: "Acme", line: `Lead · Call ${new Date("2026-12-30T00:00").toLocaleDateString(undefined, { day: "numeric", month: "short" })}`, app: "Sales", pill: { text: "New", done: false } });
    expect(thingName(LEAD, now)).toBe("Lead: Acme, New, in Sales");
    expect(now.moves).toMatchObject({ at: '"New"', columns: [{ name: "New" }, { name: "Won", done: true }] });
    expect(recordNow(record({ status: status({ choices: [] }) }), NOW)).not.toHaveProperty("moves");
    expect(recordNow(record({ status: undefined }), NOW)).not.toHaveProperty("state");
  });
  it("says in words why it can't be read, keeps what was last known only while it is still this person's to read", () => {
    const was = recordNow(record({ title: "Acme Ltd" }), NOW), at = { app: APP, key: KEY }, say = (l: Looked) => nextState(was, lookedState(LEAD, l, NOW));
    expect(thingFace(LEAD, say({ ...at, is: "gone" }))).toMatchObject({ title: "Acme Ltd", line: "No longer in Sales", gone: true });
    expect(thingFace(LEAD, say({ ...at, is: "away", record: record() }))).toMatchObject({ title: "Acme", line: "Was New. Can't be read now" });
    expect(say({ ...at, is: "noApp" })).toMatchObject({ why: "Sales is off or not installed", off: true });
    const shut = say({ ...at, is: "closed" });
    expect(thingFace(LEAD, shut)).toMatchObject({ title: "Acme", line: "Not shared with you now" });
    expect(shut).not.toHaveProperty("was");
  });
  it("is read by Mini as the person, many at once, and one no answer came for can't be read now", async () => {
    const many = Array.from({ length: 70 }, (_, i): RecordThing => ({ ...LEAD, key: `record:leads:r${i}` })), read = await readThings(many, { here: HERE, offered: null, now: NOW });
    expect(shared.look).toHaveBeenCalledTimes(2);
    expect(many.every((t) => read.get(thingKey(t))?.is === "known")).toBe(true);
    shared.look = async () => null;
    expect((await readThings([LEAD], { here: HERE, offered: new Set(), now: NOW })).get(thingKey(LEAD))).toEqual({ is: "unread", why: "This record can't be read now" });
    shared.look = undefined;
    expect((await readThings([LEAD], { here: HERE, offered: new Set(), now: NOW })).get(thingKey(LEAD))).toEqual({ is: "unread", why: "This record can't be read now" });
  });
});

describe("adding one", () => {
  it("is offered on every board where Mini can list them", async () => {
    expect([offeredKinds(new Set(), true), offeredKinds(new Set(), false)]).toEqual([["record"], ["record"]]);
    expect(await findThings("record", "ac", { here: HERE, offered: null, now: NOW })).toEqual({ rows: [{ thing: { ...LEAD, place: HERE }, sub: "Lead in Sales · New" }] });
    shared.find = async () => ({ records: [], missed: true });
    expect((await findThings("record", "ac", { here: HERE, offered: null, now: NOW })).note).toContain("can't be read now");
    shared.look = undefined;
    expect(offeredKinds(new Set(), true)).toEqual([]);
  });
  it("comes of a pasted link, of any project here, with the name it has now", async () => {
    const link = itemLink({ app: APP, key: KEY, workspace: "ws_1", project: "p9" }) as string, things = linkedThings(link, { here: HERE, shared: true });
    expect(things).toEqual([{ kind: "record", app: APP, key: KEY, title: "A record in Sales", place: HERE }]);
    expect(linkedThings(link.replace("ws_1", "ws_2"), { here: HERE, shared: true })).toBeNull();
    const ask = vi.fn(), names = async () => new Map([[`${APP} ${KEY}`, record({ title: "Acme Ltd" })]]);
    expect(await settleThings(things ?? [], { shared: true, team: true, ask, names })).toEqual({ things: [{ ...LEAD, title: "Acme Ltd", place: HERE }] });
    expect(await settleThings(things ?? [], { shared: true, team: true, ask, names: async () => new Map() })).toEqual({ things });
    expect(ask).not.toHaveBeenCalled();
  });
});

describe("changing its status", () => {
  it("sends the value with the one it had, and says Mini's words when it was not taken", async () => {
    const set = vi.fn(async (): Promise<object> => ({ ok: true, was: {} }));
    shared.set = set;
    await setStatus(LEAD, "status", '"Won"', '"New"');
    await setStatus(LEAD, "won", "true", "null");
    expect(set.mock.calls).toEqual([[{ app: APP, key: KEY, fields: { status: "Won" }, expect: { status: "New" } }], [{ app: APP, key: KEY, fields: { won: true }, expect: { won: null } }]]);
    set.mockResolvedValue({ ok: false, why: "You can look at this and not change it." });
    await expect(setStatus(LEAD, "status", '"Won"', '"New"')).rejects.toEqual(new NotSet("You can look at this and not change it.", false));
  });
  it("shows the new one until it is read again, and nothing once it was taken back to none", () => {
    const won = recordTo(recordNow(record(), NOW), { id: '"Won"', name: "Won", done: true });
    expect(known(won)).toMatchObject({ state: "Won", done: true, moves: { at: '"Won"' }, record: { status: { value: "Won" } } });
    expect(recordTo(won, { id: "null", name: "" })).not.toHaveProperty("state");
  });
});
