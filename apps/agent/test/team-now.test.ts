// Whether a shared chat is being worked on: what a room may hold, whose word counts, how long, and how it is turned off.
import { afterEach, beforeEach, expect, it } from "vitest";
import type { CopyRoom, OpenRoom } from "../src/core/team/copy";
import { type DeviceKv, deviceFor } from "../src/core/team/device";
import { type Desk, type ListRoom, say, shareChat, stopSharing, sweepDoing, tell, updateChat } from "../src/core/team/jobs";
import { checkDoing, type Doing, doingOf, type DoingState, FINISHED_MS, NOW_ROOM, QUIET_MS, staleDoing } from "../src/core/team/now";
import { chatRows, CHATS_ROOM, checkChat, type Row, type SharedChat } from "../src/core/team/shared";
import { type Person, teamRooms } from "./teamRooms";

const ID = "c".repeat(20), chat = { id: ID, by: { id: "usr_amy", name: "Amy" }, updatedAt: 1000 } as SharedChat;
const row = (is: DoingState, at: number, o: Partial<Row> = {}): Row => ({ id: ID, value: { v: 1, id: ID, by: chat.by, at, is } satisfies Doing, by: "usr_amy", at, ...o });
const rooms: ListRoom[] = [];
let team: ReturnType<typeof teamRooms>;
async function seat(who: Person) {
  const open: OpenRoom = async (name, check) => await who.collab.room(name, { validate: check }) as unknown as CopyRoom;
  const list = await open(CHATS_ROOM, checkChat) as ListRoom, now = await open(NOW_ROOM, checkDoing) as ListRoom;
  rooms.push(list, now);
  const desk: Desk = { open, list, device: deviceFor(who.kv as unknown as DeviceKv, who.scope.workspaceId, who.scope.key), scopeKey: who.scope.key, me: { id: who.id, name: who.name }, signal: new AbortController().signal };
  return { desk, now, doing: () => doingOf(now.entries(), chatRows(list.entries())) };
}
const parcel = (text: string) => ({ title: "Launch plan", note: "", turns: [{ who: "person" as const, text }], mine: { chat: "c1", sent: ["t0"], kept: [] } });
const calm = () => new Promise((resolve) => setTimeout(resolve, 40));

beforeEach(() => { team = teamRooms(); });
afterEach(() => { for (const room of rooms.splice(0)) room.close(); });

it("holds a state and nothing else", () => {
  const good = row("working", 5).value as Doing;
  expect(checkDoing(ID, good)).toBeNull();
  for (const bad of [{ ...good, is: "asleep" }, { ...good, text: "words" }, { ...good, by: { id: "usr_amy" } }, { ...good, at: 0 }, { ...good, id: "d".repeat(20) }, null, []]) expect(checkDoing(ID, bad)).not.toBeNull();
});

it("believes only the chat's owner, and only for a while", () => {
  const is = (r: Row, now: number) => doingOf([r], [chat], now).get(ID)?.is;
  expect(is(row("working", 2000), 3000)).toBe("working");
  expect(is(row("waiting", 2000), 2000 + QUIET_MS)).toBeUndefined();
  expect(is(row("working", 2000, { by: "usr_mal" }), 3000)).toBeUndefined();
  expect(doingOf([row("working", 2000)], [{ ...chat, id: "d".repeat(20) }], 3000).size).toBe(0);
  // Finished says something only when it came after the copy that teammates read.
  expect(is(row("finished", 2000), 2000 + QUIET_MS)).toBe("finished");
  expect(is(row("finished", 900), 3000)).toBeUndefined();
  expect(is(row("finished", 2000), 2000 + FINISHED_MS)).toBeUndefined();
  expect(staleDoing([row("finished", 2000)], [chat], "usr_amy", 3000)).toEqual([]);
  expect(staleDoing([row("finished", 2000)], [], "usr_amy", 3000)).toEqual([ID]);
  expect(staleDoing([row("finished", 2000)], [], "usr_ben", 3000)).toEqual([]);
});

it("is turned on and off by the owner on the device that shared it, stays on over an update, and leaves with the chat", async () => {
  const amy = await seat(team.person("usr_amy", "Amy")), ben = await seat(team.person("usr_ben", "Ben"));
  const made = await shareChat(amy.desk, parcel("Is Tuesday right?"));
  await calm();
  await expect(tell(ben.desk, ben.now, made.id, true)).rejects.toThrow("Only the person who shared this chat");
  await tell(amy.desk, amy.now, made.id, true);
  expect((await amy.desk.device.read("mine"))[made.id]?.tells).toBe(true);
  expect(amy.now.entries()).toEqual([]);
  await say(amy.now, amy.desk.me, made.id, "working");
  await calm();
  expect(ben.doing().get(made.id)?.is).toBe("working");
  await updateChat(amy.desk, made.id, parcel("Is Wednesday right?"));
  expect((await amy.desk.device.read("mine"))[made.id]?.tells).toBe(true);
  await tell(amy.desk, amy.now, made.id, false);
  await calm();
  expect((await amy.desk.device.read("mine"))[made.id]?.tells).toBeUndefined();
  expect(ben.now.entries()).toEqual([]);

  await say(amy.now, amy.desk.me, made.id, "finished");
  await stopSharing(amy.desk, made);
  await calm();
  await sweepDoing(ben.desk, ben.now);
  expect(ben.now.entries()).toHaveLength(1);
  await sweepDoing(amy.desk, amy.now);
  await calm();
  expect(ben.now.entries()).toEqual([]);
});
