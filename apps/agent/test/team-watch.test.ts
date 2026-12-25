// Who follows a shared chat: what a room may hold, whose word counts, and what is cleared.
import { afterEach, beforeEach, expect, it } from "vitest";
import type { CopyRoom, OpenRoom } from "../src/core/team/copy";
import { type DeviceKv, deviceFor } from "../src/core/team/device";
import { clearWatches, type Desk, type ListRoom, shareChat, stopSharing, sweepWatches, watchChat } from "../src/core/team/jobs";
import { chatRows, CHATS_ROOM, checkChat, type Row, type SharedChat } from "../src/core/team/shared";
import { checkWatch, staleWatches, type Watch, WATCH_ROOM, watchersOf, watchId } from "../src/core/team/watch";
import { type Person, teamRooms } from "./teamRooms";

let team: ReturnType<typeof teamRooms>, amy: Person, ben: Person, cat: Person;
const rooms: ListRoom[] = [];
async function seat(who: Person) {
  const open: OpenRoom = async (name, check) => await who.collab.room(name, { validate: check }) as unknown as CopyRoom;
  const list = await open(CHATS_ROOM, checkChat) as ListRoom, room = await open(WATCH_ROOM, checkWatch) as ListRoom;
  rooms.push(list, room);
  const desk: Desk = { open, list, device: deviceFor(who.kv as unknown as DeviceKv, who.scope.workspaceId, who.scope.key), scopeKey: who.scope.key, me: { id: who.id, name: who.name }, signal: new AbortController().signal };
  return { desk, room, who: (chat: SharedChat) => (watchersOf(room.entries() as Row[], chatRows(list.entries() as Row[])).get(chat.id) ?? []).map((w) => w.by.name) };
}
const calm = () => new Promise((resolve) => setTimeout(resolve, 40));
const share = (s: Awaited<ReturnType<typeof seat>>) => shareChat(s.desk, { title: "Launch plan", note: "", turns: [{ who: "person", text: "Is Tuesday right?" }], mine: { chat: "c1", sent: ["t0"], kept: [] } });

beforeEach(() => { team = teamRooms(); amy = team.person("usr_amy", "Amy"); ben = team.person("usr_ben", "Ben"); cat = team.person("usr_cat", "Cat"); });
afterEach(() => { for (const room of rooms.splice(0)) room.close(); });

it("takes only what this app writes, and counts only a person's own word about someone else's chat", () => {
  const chat = "c".repeat(20), id = watchId(chat, "usr_ben"), listed = { id: chat, by: { id: "usr_amy", name: "Amy" } } as SharedChat;
  const watch: Watch = { v: 1, id, by: { id: "usr_ben", name: "Ben" }, at: 1000 }, row: Row = { id, value: watch, by: "usr_ben", at: 2000 };
  expect(checkWatch(id, watch)).toBeNull();
  for (const bad of [{ ...watch, title: "Launch plan" }, { ...watch, v: 2 }, { ...watch, by: { id: "usr_cat", name: "Cat" } }, { ...watch, by: { id: "usr_ben", name: "" } }, { ...watch, at: 0 }, null, []]) expect(checkWatch(id, bad)).not.toBeNull();
  for (const odd of [chat, `x-${id.slice(21)}`, "-"]) expect(checkWatch(odd, { ...watch, id: odd })).not.toBeNull();
  expect(watchersOf([row], [listed]).get(chat)).toMatchObject([{ at: 2000, by: { name: "Ben" } }]);
  // Someone else can't sign a person up, the owner doesn't follow their own, and a chat off the list has nobody.
  expect(watchersOf([{ ...row, by: "usr_mal" }], [listed]).size).toBe(0);
  expect(watchersOf([row], [{ ...listed, by: { id: "usr_ben", name: "Ben" } }]).size).toBe(0);
  expect(watchersOf([row], []).size).toBe(0);
  expect(staleWatches([row], [], "usr_ben")).toEqual([id]);
  expect(staleWatches([row], [], "usr_amy")).toEqual([]);
  expect(staleWatches([row], [listed], "usr_ben")).toEqual([]);
  expect(staleWatches([row], [{ ...listed, by: { id: "usr_ben", name: "Ben" } }], "usr_ben")).toEqual([id]);
});

it("is each person's own, once, those who asked first in front, and says nothing of the chat", async () => {
  const a = await seat(amy), b = await seat(ben), c = await seat(cat), one = await share(a);
  await calm();
  await watchChat(c.desk, c.room, one.id, true);
  await calm();
  await watchChat(b.desk, b.room, one.id, true);
  await watchChat(b.desk, b.room, one.id, true);
  await calm();
  expect(a.who(one)).toEqual(["Cat", "Ben"]);
  expect(JSON.stringify(team.held(WATCH_ROOM))).not.toMatch(/Launch|Tuesday/);
  await expect(watchChat(a.desk, a.room, one.id, true)).rejects.toThrow("This is your own chat");
  await watchChat(c.desk, c.room, one.id, false);
  await watchChat(c.desk, c.room, one.id, false);
  await calm();
  expect(a.who(one)).toEqual(["Ben"]);
});

it("goes with the chat, whether its owner's device or the follower's clears it", async () => {
  const a = await seat(amy), b = await seat(ben), one = await share(a);
  await calm();
  await watchChat(b.desk, b.room, one.id, true);
  await calm();
  await sweepWatches(b.desk, b.room);
  expect(team.held(WATCH_ROOM)).toHaveLength(1);
  await stopSharing(a.desk, one);
  await calm();
  await sweepWatches(a.desk, a.room);
  expect(team.held(WATCH_ROOM)).toHaveLength(1);
  await sweepWatches(b.desk, b.room);
  await calm();
  expect(team.held(WATCH_ROOM)).toEqual([]);
  const two = await share(a);
  await calm();
  await watchChat(b.desk, b.room, two.id, true);
  await calm();
  await clearWatches(a.room, two.id);
  await calm();
  expect(team.held(WATCH_ROOM)).toEqual([]);
});

it("says so when it can't be saved, to someone who may only look too", async () => {
  const a = await seat(amy), z = await seat(team.person("usr_zoe", "Zoe", "viewer")), b = await seat(ben), one = await share(a);
  await calm();
  await expect(watchChat(z.desk, z.room, one.id, true)).rejects.toThrow();
  await expect(watchChat(b.desk, b.room, "c".repeat(20), true)).rejects.toThrow("no longer shared");
  expect(team.held(WATCH_ROOM)).toEqual([]);
});
