// Share, update, stop and clear up, through Mini's real shared rooms with two people on them (test/teamRooms.ts).
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { type CopyRoom, fetchCopy, type OpenRoom } from "../src/core/team/copy";
import { type DeviceKv, deviceFor } from "../src/core/team/device";
import { type Desk, endShares, type ListRoom, type Parcel, shareChat, stopSharing, sweep, updateChat } from "../src/core/team/jobs";
import { chatRows, CHATS_ROOM, checkChat, copyRoom, parseCopy, type SharedChat, type SharedTurn } from "../src/core/team/shared";
import { type Person, teamRooms } from "./teamRooms";

let team: ReturnType<typeof teamRooms>, amy: Person, ben: Person;
const lists: ListRoom[] = [];
const opens = (who: Person): OpenRoom => async (name, check) => await who.collab.room(name, { validate: check }) as unknown as CopyRoom;
async function deskOf(who: Person): Promise<Desk> {
  const list = await opens(who)(CHATS_ROOM, checkChat) as ListRoom;
  lists.push(list);
  return { open: opens(who), list, device: deviceFor(who.kv as unknown as DeviceKv, who.scope.workspaceId, who.scope.key), scopeKey: who.scope.key, me: { id: who.id, name: who.name }, signal: new AbortController().signal };
}
const calm = () => new Promise((resolve) => setTimeout(resolve, 40));
const says = (...texts: string[]): SharedTurn[] => texts.map((text, i) => ({ who: i % 2 ? "agent" : "person", text }));
const parcel = (turns: SharedTurn[], over: Partial<Parcel> = {}): Parcel => ({ title: "Launch plan", note: "", turns, mine: { chat: "c1", sent: turns.map((_, i) => `t${i}`), kept: [] }, ...over });
const reads = async (desk: Desk, chat: SharedChat) => parseCopy(await fetchCopy(desk.open, copyRoom(chat.copy), desk.scopeKey, chat));
const copies = () => team.names().filter((n) => n.startsWith("chat-copy-"));

beforeEach(() => { team = teamRooms(); amy = team.person("usr_amy", "Amy"); ben = team.person("usr_ben", "Ben"); });
afterEach(() => { for (const list of lists.splice(0)) list.close(); });

it("shares, reads, updates and stops, and leaves no words in a room or on a reader's device", async () => {
  const mine = await deskOf(amy), his = await deskOf(ben);
  const first = await shareChat(mine, parcel(says("Is Tuesday right?", "Yes.".repeat(9000)), { note: "The end matters" }));
  await calm();
  expect(chatRows(his.list.entries())).toMatchObject([{ title: "Launch plan", note: "The end matters", by: { id: "usr_amy", name: "Amy" }, turns: 2, version: 1 }]);
  expect(await reads(his, first)).toEqual({ turns: says("Is Tuesday right?", "Yes.".repeat(9000)) });
  await his.device.forget(copyRoom(first.copy));
  expect(ben.kv.keys().filter((k) => k.includes("chat-copy-"))).toEqual([]);
  expect(amy.kv.keys().filter((k) => k.includes("chat-copy-"))).toEqual([]);
  // The person's own chat stays a note on her device.
  expect(await mine.device.read("mine")).toEqual({ [first.id]: { chat: "c1", sent: ["t0", "t1"], kept: [] } });
  expect(team.everything()).not.toContain('"c1"');

  const next = await updateChat(mine, first.id, parcel(says("Is Tuesday right?", "No, Wednesday.")));
  await calm();
  expect(next).toMatchObject({ version: 2, at: first.at });
  expect(copies()).toEqual([copyRoom(next?.copy ?? "")]);
  expect(await reads(his, chatRows(his.list.entries())[0] as SharedChat)).toEqual({ turns: says("Is Tuesday right?", "No, Wednesday.") });
  // Nothing differed, so nothing is sent and no one is told of an update.
  expect(await updateChat(mine, first.id, parcel(says("Is Tuesday right?", "No, Wednesday.")))).toBeUndefined();
  // A new name keeps the words where they are.
  expect(await updateChat(mine, first.id, parcel(says("Is Tuesday right?", "No, Wednesday."), { title: "Plan" }))).toMatchObject({ version: 3, copy: next?.copy, title: "Plan" });

  await stopSharing(mine, next as SharedChat);
  await calm();
  expect(team.names()).toEqual([]);
  expect(chatRows(his.list.entries())).toEqual([]);
  expect(await mine.device.read("mine")).toEqual({});
  expect(await mine.device.read("loose")).toEqual({});
});

it("makes one copy of a chat that its owner shares from two windows", async () => {
  const one = await deskOf(amy), two = await deskOf(amy);
  await shareChat(one, parcel(says("Is Tuesday right?", "Yes.")));
  await calm();
  await expect(shareChat(two, parcel(says("Is Tuesday right?")))).rejects.toThrow("You shared this chat already, in another window.");
  await calm();
  expect(chatRows(two.list.entries())).toMatchObject([{ turns: 2 }]);
  expect(copies()).toHaveLength(1);
  // While the second is on its way, the first arrives.
  const slow = await deskOf(ben), other = await deskOf(ben), open = slow.open, late = parcel(says("Hi"), { mine: { chat: "c9", sent: ["t0"], kept: [] } });
  slow.open = async (name, check) => { slow.open = open; await shareChat(other, late); await calm(); return await open(name, check); };
  await expect(shareChat(slow, late)).rejects.toThrow("in another window");
  await calm();
  expect(chatRows(two.list.entries()).filter((c) => c.by.id === "usr_ben")).toHaveLength(1);
  expect(copies()).toHaveLength(2);
  // Another chat is another matter, and so is this one once it is no longer shared.
  await stopSharing(one, chatRows(one.list.entries()).find((c) => c.by.id === "usr_amy") as SharedChat);
  await calm();
  await shareChat(two, parcel(says("Is Tuesday right?")));
});

it("lets a teammate change nothing of it, and shows no words that pose as someone else's", async () => {
  const mine = await deskOf(amy), his = await deskOf(ben);
  const chat = await shareChat(mine, parcel(says("Hi")));
  await calm();
  await expect(updateChat(his, chat.id, parcel(says("Hacked")))).rejects.toThrow("Only the person who shared this");
  // Written straight to the room under Amy's name, it is Ben's all the same, and it is not shown.
  team.put(CHATS_ROOM, chat.id, { ...chat, title: "Hacked" }, "usr_ben");
  await calm();
  expect(chatRows(mine.list.entries())).toEqual([]);
});

it("sends nothing later when the link drops half way, and clears what had arrived", async () => {
  const mine = await deskOf(amy);
  let batches = 0;
  const open = mine.open;
  mine.open = async (name, check) => { const room = await open(name, check), batch = room.batch.bind(room); room.batch = async (ops, o) => { await batch(ops, o); if (++batches === 1) amy.online(false); }; return room; };
  await expect(shareChat(mine, parcel(says("x".repeat(400_000))))).rejects.toThrow("offline");
  await calm();
  const [arrived] = copies();
  expect(arrived).toBeDefined();
  expect(team.held(CHATS_ROOM)).toEqual([]);
  expect(amy.kv.keys().filter((k) => k.startsWith("collab/v1/u/") && k.includes("chat-copy-"))).toEqual([]);
  mine.open = open;
  amy.online(true);
  await vi.waitFor(() => expect(mine.list.status).toBe("live"), { timeout: 5000 });
  await sweep(mine);
  await calm();
  expect(copies()).toEqual([]);
  expect(await mine.device.read("loose")).toEqual({});
});

it("refuses a viewer, a copy that is too long, one with no message, and work that went on past a change of workspace", async () => {
  const vic = team.person("usr_vic", "Vic", "viewer");
  await expect(shareChat(await deskOf(vic), parcel(says("Hi")))).rejects.toThrow("not change them");
  const mine = await deskOf(amy);
  await expect(shareChat(mine, parcel(says("x".repeat(600_000))))).rejects.toThrow("too long");
  await expect(shareChat(mine, parcel([]))).rejects.toThrow("at least one message");
  const stop = new AbortController();
  stop.abort();
  await expect(shareChat({ ...mine, signal: stop.signal }, parcel(says("Hi")))).rejects.toThrow("workspace changed");
  expect(team.names()).toEqual([]);
});

it("shows no copy that differs from what was shared", async () => {
  const mine = await deskOf(amy), his = await deskOf(ben);
  const chat = await shareChat(mine, parcel(says("Hi")));
  team.put(copyRoom(chat.copy), "p0000", { d: btoa(JSON.stringify({ v: 1, turns: [{ w: "a", t: "Not hers" }] })) }, "usr_ben");
  await calm();
  await expect(reads(his, chat)).rejects.toThrow("doesn't match what was shared");
});

it("leaves nothing of a chat that was read, also when Mini puts words down after the room closed or an earlier visit was cut short", async () => {
  const his = await deskOf(ben), at = (room: string, key: string) => `collab/v1/t/${ben.scope.key}/${room}/e/${key}`, left = () => ben.kv.keys().filter((k) => k.includes("chat-copy-"));
  const put = (key: string) => ben.kv.set(key, { d: "words" }, ben.scope.workspaceId);
  await his.device.forget(copyRoom("late"));
  await put(at(copyRoom("late"), "p0"));
  await vi.waitFor(() => expect(left()).toEqual([]), 2000);
  await put(at(copyRoom("old"), "p0"));
  await put(at("chats", "x"));
  await his.device.forgetOld();
  expect(left()).toEqual([]);
  expect(ben.kv.keys()).toContain(at("chats", "x"));
});

it("ends by itself: off every list at its time, and gone once its owner's device is there", async () => {
  const mine = await deskOf(amy), his = await deskOf(ben), until = Date.now() + 86_400_000, gone: string[] = [];
  const chat = await shareChat(mine, parcel(says("Hi", "Hello")));
  const kept = await updateChat(mine, chat.id, parcel(says("Hi", "Hello"), { until }));
  // Only the end differed, so the words stay where they are.
  expect(kept).toMatchObject({ version: 2, until, copy: chat.copy });
  expect(await updateChat(mine, chat.id, parcel(says("Hi", "Hello"), { until }))).toBeUndefined();
  await calm();
  const rows = his.list.entries();
  expect(chatRows(rows, until - 1)).toMatchObject([{ until }]);
  expect(chatRows(rows, until)).toEqual([]);
  await endShares(mine, (id) => { gone.push(id); });
  // A teammate's device never takes down what someone else shared.
  await endShares({ ...his, now: () => until }, (id) => { gone.push(id); });
  expect(gone).toEqual([]);
  expect(chatRows(his.list.entries())).toHaveLength(1);
  await endShares({ ...mine, now: () => until }, (id) => { gone.push(id); });
  await calm();
  expect(gone).toEqual([chat.id]);
  expect(team.names()).toEqual([]);
  expect(await mine.device.read("mine")).toEqual({});
});

it("takes its end away when the chat is updated without one", async () => {
  const mine = await deskOf(amy);
  const chat = await shareChat(mine, parcel(says("Hi"), { until: Date.now() + 86_400_000 }));
  expect(chat.until).toBeDefined();
  expect(await updateChat(mine, chat.id, parcel(says("Hi")))).not.toHaveProperty("until");
  expect(checkChat(chat.id, { ...chat, until: chat.updatedAt })).toBe("end not allowed");
});

it("sends no name or note that holds a key", async () => {
  const mine = await deskOf(amy), key = "sk-ant-api03-abcdefghijklmnopqrstuvwxyz012345";
  await expect(shareChat(mine, parcel(says("Hi"), { title: `Use ${key}` }))).rejects.toThrow("The name or note looks like it holds a password or key.");
  await expect(shareChat(mine, parcel(says("Hi"), { note: key }))).rejects.toThrow("holds a password or key");
  await calm();
  expect(team.everything()).not.toContain("sk-ant");
  // What the check itself puts in the place of a key can go.
  await expect(shareChat(mine, parcel(says("Hi"), { title: "Use [redacted]" }))).resolves.toBeDefined();
});
