// @vitest-environment happy-dom
// Leaving a workspace and coming back while a read of what is new was under way: the core rooms' stores start from nothing then,
// and the answer to that read holds only the newest entry. Each reads the whole room again and ends with all of it.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { MiniEvent } from "@mini/types";
import type { CoreDoc, CoreEntry } from "./coreRooms";
import { shelfValue } from "./teamShelfLogic";
import { activityId } from "./teamActivityLogic";
import { discussionEntryId } from "@mini/types/itemDiscussion";
import { must } from "../testSupport";

const portal = vi.hoisted(() => ({ entries: [] as unknown[], asked: [] as number[], held: null as null | { go(ok: boolean): void } }));
vi.mock("./coreRooms", async (orig) => ({
  ...(await orig<Record<string, unknown>>()),
  readCoreRoom: vi.fn(async (_s: unknown, _room: string, since = 0): Promise<CoreDoc> => {
    portal.asked.push(since);
    const all = portal.entries as CoreEntry[], doc = { head: all.length, whole: since === 0, gone: [], entries: all.filter((e) => e.seq > since) } as unknown as CoreDoc;
    if (since > 0) await new Promise<void>((yes, no) => { portal.held = { go: (ok) => (ok ? yes() : no(new Error("no answer"))) }; });
    return doc;
  }),
}));

import { indexOf, loadIndex, activeTeamScope, resetDiscussionsForTests, wireDiscussions } from "./itemDiscussions";
import { contexts, eventTaps } from "./store";
import { activityOf, loadActivity, resetActivityForTests, wireActivity } from "./teamActivity";
import { loadShelf, resetShelfForTests, shelfOf, wireShelf } from "./teamShelf";
import { resetStatusForTests, statusOf, wireStatus } from "./teamStatus";
import { statusEntryId } from "./teamStatusLogic";

const APP = "dev.mini.notes", by = { id: "u_leo", name: "Leo" };
const at = (ws: string) => { contexts.value = { active: ws === "mine" ? { workspace: "mine" } : { account: "acc", org: "org", workspace: ws }, local: [{ id: "mine", name: "Mine" }], accounts: [{ id: "acc", status: "online", user: { id: "u_me", name: "Ana" }, orgs: [{ id: "org", name: "Org", role: "member", workspaces: [{ id: "acc/ws", name: "Design", role: "member", projects: [] }] }] }] } as never; };
const settle = async () => { for (let i = 0; i < 20; i++) await Promise.resolve(); };
const resync = () => { for (const t of [...eventTaps]) t({ type: "portal.resync", account: "acc" } as unknown as MiniEvent); };
const kinds = {
  shelf: { wire: wireShelf, load: loadShelf, size: () => shelfOf(must(activeTeamScope.peek()))?.entries.size, status: () => shelfOf(must(activeTeamScope.peek()))?.status,
    entry: (key: string, seq: number) => ({ id: discussionEntryId(APP, key), seq, by: by.id, at: 1, value: shelfValue({ id: "", app: APP, view: "main", key, title: key, by, at: 1, pos: seq, seq }) }) },
  items: { wire: wireDiscussions, load: loadIndex, size: () => indexOf(must(activeTeamScope.peek()))?.entries.size, status: () => indexOf(must(activeTeamScope.peek()))?.status,
    entry: (key: string, seq: number) => ({ id: discussionEntryId(APP, key), seq, by: by.id, at: 1, value: { v: 1, app: APP, view: "main", key, title: key, conversation: `c-${key}`, count: 1, lastSeq: 1, lastAt: 1, lastBy: by.id, lastByName: by.name } }) },
  activity: { wire: wireActivity, load: loadActivity, size: () => activityOf(must(activeTeamScope.peek()))?.slots.size, status: () => activityOf(must(activeTeamScope.peek()))?.status,
    entry: (key: string, seq: number) => ({ id: activityId(APP, key, by.id), seq, by: by.id, at: 1, value: { v: 1, app: APP, view: "main", key, title: key, by: by.id, byName: by.name } }) },
};

beforeEach(() => { Object.assign(portal, { entries: [], asked: [], held: null }); });
afterEach(async () => { contexts.value = null; await settle(); resetStatusForTests(); resetActivityForTests(); resetShelfForTests(); resetDiscussionsForTests(); });

describe.each(Object.entries(kinds))("the room %s", (_name, k) => {
  it.each([true, false])("is whole again after leaving and coming back in the middle of a read (answered: %s)", async (answered) => {
    portal.entries = [k.entry("a", 1), k.entry("b", 2)];
    k.wire(); at("acc/ws");
    const scope = must(activeTeamScope.peek());
    await k.load(scope); await settle();
    expect([k.status(), k.size()]).toEqual(["ready", 2]);
    portal.entries = [...portal.entries, k.entry("c", 3)];
    const under = k.load(scope);
    await settle();
    expect(portal.asked.at(-1)).toBe(2);
    at("mine"); await settle();
    at("acc/ws"); await settle();
    must(portal.held).go(answered);
    await under; await settle();
    expect(portal.asked.at(-1)).toBe(0);
    expect([k.status(), k.size()]).toEqual(["ready", 3]);
  });
});

it("statuses are whole again too", async () => {
  const says = (who: string, seq: number) => ({ id: statusEntryId(who), seq, by: who, at: 1, value: { v: 1, at: Date.now(), text: `I am ${who}` } });
  portal.entries = [says("u_leo", 1), says("u_bo", 2)];
  at("acc/ws"); wireStatus(); await settle();
  expect(statusOf("u_leo")?.text).toBe("I am u_leo");
  portal.entries = [...portal.entries, says("u_cy", 3)];
  resync(); await settle();
  at("mine"); await settle();
  at("acc/ws"); await settle();
  must(portal.held).go(true); await settle();
  expect(["u_leo", "u_bo", "u_cy"].map((id) => statusOf(id)?.text)).toEqual(["I am u_leo", "I am u_bo", "I am u_cy"]);
});
