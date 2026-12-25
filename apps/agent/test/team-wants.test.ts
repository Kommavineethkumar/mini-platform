// Asking a teammate to take a line of a shared chat on: what a room may hold, whose word counts, and who can be asked.
import { afterEach, beforeEach, expect, it } from "vitest";
import type { CopyRoom, OpenRoom } from "../src/core/team/copy";
import { type DeviceKv, deviceFor } from "../src/core/team/device";
import { askMate, cantDo, type Desk, dropWant, hush, type ListRoom, shareChat, stopSharing, sweepWants } from "../src/core/team/jobs";
import type { Part } from "../src/core/team/parts";
import { chatRows, CHATS_ROOM, checkChat, type Row, type SharedChat } from "../src/core/team/shared";
import { askedOf, checkWant, matesIn, staleWants, type Want, wantId, WANTS_ROOM, wantsOf } from "../src/core/team/wants";
import { type Person, teamRooms } from "./teamRooms";

const HALL = "Book the hall", AMY = { id: "usr_amy", name: "Amy" }, BEN = { id: "usr_ben", name: "Ben" }, CY = { id: "usr_cy", name: "Cy" };
const chat = { id: "c".repeat(20), by: AMY } as SharedChat, id = wantId(chat.id, HALL), none = new Map<string, Part>();
const want: Want = { v: 1, id, by: AMY, at: 1000, is: "asked", to: BEN }, no: Want = { v: 1, id, by: BEN, at: 1000, is: "no" };

let team: ReturnType<typeof teamRooms>;
const rooms: ListRoom[] = [];
async function seat(who: Person) {
  const open: OpenRoom = async (name, check) => await who.collab.room(name, { validate: check }) as unknown as CopyRoom;
  const list = await open(CHATS_ROOM, checkChat) as ListRoom, wants = await open(WANTS_ROOM, checkWant) as ListRoom;
  rooms.push(list, wants);
  const desk: Desk = { open, list, device: deviceFor(who.kv as unknown as DeviceKv, who.scope.workspaceId, who.scope.key), scopeKey: who.scope.key, me: { id: who.id, name: who.name }, signal: new AbortController().signal };
  return { desk, wants, seen: (c: string) => wantsOf(wants.entries() as Row[], chatRows(list.entries() as Row[]), none).get(wantId(c, HALL)) };
}
const calm = () => new Promise((resolve) => setTimeout(resolve, 40));
beforeEach(() => { team = teamRooms(); });
afterEach(() => { for (const room of rooms.splice(0)) room.close(); });

it("takes only what this app writes", () => {
  expect(checkWant(id, want)).toBeNull();
  expect(checkWant(id, no)).toBeNull();
  for (const bad of [{ ...want, to: undefined }, { ...want, to: { id: "", name: "Ben" } }, { ...want, text: HALL }, { ...want, is: "done" }, { ...no, to: BEN }, { ...want, v: 2 }, { ...want, at: 0 }, { ...want, id: "x" }, null, []]) expect(checkWant(id, bad)).not.toBeNull();
});

it("counts an ask from the chat's owner alone, a no in one's own name, and neither once someone has the line", () => {
  const row = (value: Want, by: string): Row => ({ id, value, by, at: 2000 });
  expect(wantsOf([row(want, "usr_amy")], [chat], none).get(id)).toMatchObject({ is: "asked", at: 2000 });
  // Ben can't ask in Amy's name or his own, and nobody says no for him. She has no "no" to give herself.
  expect(wantsOf([row(want, "usr_ben")], [chat], none).size).toBe(0);
  expect(wantsOf([row({ ...want, by: BEN, to: CY } as Want, "usr_ben")], [chat], none).size).toBe(0);
  expect(wantsOf([row({ ...want, to: AMY } as Want, "usr_amy")], [chat], none).size).toBe(0);
  expect(wantsOf([row(no, "usr_ben")], [chat], none).size).toBe(1);
  expect(wantsOf([row(no, "usr_cy")], [chat], none).size).toBe(0);
  expect(wantsOf([row({ ...no, by: AMY }, "usr_amy")], [chat], none).size).toBe(0);
  expect(wantsOf([row(want, "usr_amy")], [], none).size).toBe(0);
  expect(wantsOf([row(want, "usr_amy")], [chat], new Map([[id, {} as Part]])).size).toBe(0);
  const all = wantsOf([row(want, "usr_amy")], [chat], none);
  expect(askedOf(all, "usr_ben")).toHaveLength(1);
  expect(askedOf(all, "usr_cy")).toEqual([]);
  expect(askedOf(all, undefined)).toEqual([]);
  expect(staleWants([row(want, "usr_amy")], [], "usr_amy")).toEqual([id]);
  expect(staleWants([row(want, "usr_amy")], [], "usr_ben")).toEqual([]);
  expect(staleWants([row(want, "usr_amy")], [chat], "usr_amy")).toEqual([]);
});

it("lets the owner ask one after the other, and only the one who is asked say no", async () => {
  const a = await seat(team.person("usr_amy", "Amy")), b = await seat(team.person("usr_ben", "Ben")), c = await seat(team.person("usr_cy", "Cy"));
  const shared = await shareChat(a.desk, { title: "Launch plan", note: "", turns: [{ who: "person", text: "Is Tuesday right?" }], mine: { chat: "c1", sent: ["t0"], kept: [] } });
  await calm();
  await expect(askMate(b.desk, b.wants, shared.id, HALL, CY)).rejects.toThrow("Only the person who shared");
  await expect(askMate(a.desk, a.wants, shared.id, HALL, AMY)).rejects.toThrow("Pick a teammate");
  await askMate(a.desk, a.wants, shared.id, HALL, BEN);
  await calm();
  const asked = b.seen(shared.id);
  if (!asked) throw new Error("Ben sees nothing");
  await expect(cantDo(c.desk, c.wants, asked)).rejects.toThrow("no longer asked");
  await expect(dropWant(b.desk, b.wants, asked)).rejects.toThrow("Only the person who shared");
  await cantDo(b.desk, b.wants, asked);
  await calm();
  expect(a.seen(shared.id)).toMatchObject({ is: "no", by: BEN });
  // She still has the ask on her screen: what Ben said since is not thrown away unseen.
  await dropWant(a.desk, a.wants, asked);
  expect(a.seen(shared.id)).toMatchObject({ is: "no" });
  await askMate(a.desk, a.wants, shared.id, HALL, CY);
  await calm();
  await expect(cantDo(b.desk, b.wants, asked)).rejects.toThrow("no longer asked");
  expect(c.seen(shared.id)).toMatchObject({ is: "asked", to: CY });
  await stopSharing(a.desk, shared);
  await sweepWants(a.desk, a.wants);
  expect(team.held(WANTS_ROOM)).toEqual([]);
});

it("does not clear, once the connection is back, an ask the owner made in the meantime", async () => {
  const ben = team.person("usr_ben", "Ben"), a = await seat(team.person("usr_amy", "Amy")), b = await seat(ben), c = await seat(team.person("usr_cy", "Cy"));
  const shared = await shareChat(a.desk, { title: "Launch plan", note: "", turns: [{ who: "person", text: "Is Tuesday right?" }], mine: { chat: "c1", sent: ["t0"], kept: [] } });
  await calm();
  await askMate(a.desk, a.wants, shared.id, HALL, BEN);
  await calm();
  // Ben took it on, and what clears the ask waits on his device.
  ben.online(false);
  void hush(b.wants, [wantId(shared.id, HALL)]).catch(() => {});
  await calm();
  await askMate(a.desk, a.wants, shared.id, HALL, CY);
  ben.online(true);
  await calm(); await calm();
  expect(b.wants.status).toBe("live");
  expect(c.seen(shared.id)).toMatchObject({ is: "asked", to: CY });
  // One that nobody changed goes.
  await hush(b.wants, [wantId(shared.id, HALL)]);
  await calm();
  expect(team.held(WANTS_ROOM)).toEqual([]);
});

it("lists who can be asked: nobody who only looks, not the person, and people with one name apart", () => {
  const m = (userId: unknown, name: unknown, email: unknown, role = "member") => ({ userId, name, email, role });
  expect(matesIn({ members: [m("u1", "Zoe", "z@x.test"), m("u2", "sam", "s2@x.test"), m("u3", "Sam", "s3@x.test"), m("me", "Me", "me@x.test"), m("u4", "Vi", "v@x.test", "viewer"), m("u5", "Gil", "g@x.test", "guest"), m("u6", "", "n@x.test"), m(7, "Bad", ""), null] }, "me")).toEqual([
    { person: { id: "u6", name: "a teammate" }, label: "n@x.test" },
    { person: { id: "u2", name: "sam" }, label: "sam (s2@x.test)" },
    { person: { id: "u3", name: "Sam" }, label: "Sam (s3@x.test)" },
    { person: { id: "u1", name: "Zoe" }, label: "Zoe" },
  ]);
  expect(matesIn({}, "me")).toBeNull();
  expect(matesIn(undefined, "me")).toBeNull();
});
