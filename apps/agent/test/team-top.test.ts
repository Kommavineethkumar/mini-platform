// What a team keeps at the top of its shared chats: what a room may hold, whose word counts, how many, and what is cleared.
import { afterEach, beforeEach, expect, it } from "vitest";
import type { CopyRoom, OpenRoom } from "../src/core/team/copy";
import { type DeviceKv, deviceFor } from "../src/core/team/device";
import { type Desk, dropTop, keepTop, type ListRoom, shareChat, stopSharing, sweepTop } from "../src/core/team/jobs";
import { chatRows, CHATS_ROOM, checkChat, type Row, type SharedChat } from "../src/core/team/shared";
import { checkTop, MAX_TOP, staleTop, type Top, TOP_ROOM, topOf } from "../src/core/team/top";
import { type Person, teamRooms } from "./teamRooms";

let team: ReturnType<typeof teamRooms>, amy: Person, ben: Person;
const rooms: ListRoom[] = [];
async function seat(who: Person) {
  const open: OpenRoom = async (name, check) => await who.collab.room(name, { validate: check }) as unknown as CopyRoom;
  const list = await open(CHATS_ROOM, checkChat) as ListRoom, top = await open(TOP_ROOM, checkTop) as ListRoom;
  rooms.push(list, top);
  const desk: Desk = { open, list, device: deviceFor(who.kv as unknown as DeviceKv, who.scope.workspaceId, who.scope.key), scopeKey: who.scope.key, me: { id: who.id, name: who.name }, signal: new AbortController().signal };
  return { desk, top, seen: () => [...topOf(top.entries() as Row[], chatRows(list.entries() as Row[])).keys()] };
}
const calm = () => new Promise((resolve) => setTimeout(resolve, 40));
let chats = 0;
const share = (s: Awaited<ReturnType<typeof seat>>, title = "Launch plan") => shareChat(s.desk, { title, note: "", turns: [{ who: "person", text: "Is Tuesday right?" }], mine: { chat: `c${++chats}`, sent: ["t0"], kept: [] } });

beforeEach(() => { team = teamRooms(); amy = team.person("usr_amy", "Amy"); ben = team.person("usr_ben", "Ben"); });
afterEach(() => { for (const room of rooms.splice(0)) room.close(); });

it("takes only what this app writes, and counts only a person's own word about a chat on the list", () => {
  const id = "c".repeat(20), chat = { id, by: { id: "usr_amy", name: "Amy" } } as SharedChat;
  const top: Top = { v: 1, id, by: { id: "usr_ben", name: "Ben" }, at: 1000 };
  expect(checkTop(id, top)).toBeNull();
  for (const bad of [{ ...top, title: "Launch plan" }, { ...top, id: "x" }, { ...top, v: 2 }, { ...top, by: { id: "usr_ben", name: "" } }, { ...top, at: 0 }, null, []]) expect(checkTop(id, bad)).not.toBeNull();
  expect(checkTop("../x", { ...top, id: "../x" })).not.toBeNull();
  const row: Row = { id, value: top, by: "usr_ben", at: 2000 };
  expect(topOf([row], [chat]).get(id)).toMatchObject({ at: 2000, by: { name: "Ben" } });
  expect(topOf([{ ...row, by: "usr_mal" }], [chat]).size).toBe(0);
  expect(topOf([row], []).size).toBe(0);
  expect(staleTop([row], [], "usr_ben")).toEqual([id]);
  expect(staleTop([row], [], "usr_amy")).toEqual([]);
  expect(staleTop([row], [chat], "usr_ben")).toEqual([]);
});

it("is the same for everyone, the last one put there first, and anyone who can write takes it off", async () => {
  const a = await seat(amy), b = await seat(ben), one = await share(a), two = await share(a, "Offsite");
  await calm();
  await keepTop(b.desk, b.top, one.id);
  await calm();
  await keepTop(a.desk, a.top, two.id);
  await keepTop(a.desk, a.top, one.id); // there already
  await calm();
  expect(a.seen()).toEqual([two.id, one.id]);
  expect(b.seen()).toEqual([two.id, one.id]);
  expect(JSON.stringify(team.held(TOP_ROOM))).not.toMatch(/Launch|Offsite/);
  await dropTop(a.desk, a.top, one.id);
  await dropTop(a.desk, a.top, one.id);
  await calm();
  expect(b.seen()).toEqual([two.id]);
});

it("ends well when two people put the same chat there at once", async () => {
  const a = await seat(amy), b = await seat(ben), one = await share(a);
  await calm();
  await Promise.all([keepTop(a.desk, a.top, one.id), keepTop(b.desk, b.top, one.id)]);
  await calm();
  expect(a.seen()).toEqual([one.id]);
  expect(b.seen()).toEqual([one.id]);
});

it("stays where a teammate put it while the connection of somebody else who tried was gone", async () => {
  const a = await seat(amy), b = await seat(ben), one = await share(a);
  await calm();
  ben.online(false);
  await expect(keepTop(b.desk, b.top, one.id)).rejects.toThrow();
  await keepTop(a.desk, a.top, one.id);
  ben.online(true);
  await expect.poll(() => b.seen()).toEqual([one.id]);
  await calm();
  expect(a.seen()).toEqual([one.id]);
  expect(team.held(TOP_ROOM).map((e) => e.by)).toEqual([amy.id]);
});

it("holds a few, and says so when it is full", async () => {
  const a = await seat(amy), ids: string[] = [];
  for (let i = 0; i <= MAX_TOP; i++) ids.push((await share(a, `Chat ${i}`)).id);
  for (const id of ids.slice(0, MAX_TOP)) await keepTop(a.desk, a.top, id);
  const [first = "", last = ""] = [ids[0], ids[MAX_TOP]];
  await expect(keepTop(a.desk, a.top, last)).rejects.toThrow("5 chats are at the top already. Take one of them off first.");
  await dropTop(a.desk, a.top, first);
  await keepTop(a.desk, a.top, last);
  expect(a.seen()).toHaveLength(MAX_TOP);
});

it("does not outlive the chat, and refuses who can only look or is offline", async () => {
  const a = await seat(amy), b = await seat(ben), one = await share(a), zoe = await seat(team.person("usr_zoe", "Zoe", "viewer"));
  await calm();
  await expect(keepTop(zoe.desk, zoe.top, one.id)).rejects.toThrow();
  await keepTop(b.desk, b.top, one.id);
  await calm();
  await expect(dropTop(zoe.desk, zoe.top, one.id)).rejects.toThrow();
  for (const chat of chatRows(a.desk.list.entries() as Row[])) await stopSharing(a.desk, chat);
  await calm();
  expect(b.seen()).toEqual([]);
  await expect(keepTop(b.desk, b.top, one.id)).rejects.toThrow("no longer shared");
  await sweepTop(a.desk, a.top);
  expect(team.held(TOP_ROOM)).toHaveLength(1);
  await sweepTop(b.desk, b.top);
  await calm();
  expect(team.held(TOP_ROOM)).toEqual([]);
});
