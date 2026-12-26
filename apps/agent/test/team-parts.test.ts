// Who does which part of a shared chat's checklist: what a room may hold, whose word counts, and that only one person has a part.
import { afterEach, beforeEach, expect, it } from "vitest";
import type { CopyRoom, OpenRoom } from "../src/core/team/copy";
import { type DeviceKv, deviceFor } from "../src/core/team/device";
import { clearParts, type Desk, finishPart, givePart, type ListRoom, shareChat, stopSharing, suggest, sweepParts, takePart } from "../src/core/team/jobs";
import { checkPart, type Helper, helpersOf, leaveIt, type Part, partId, PARTS_ROOM, partsOf, staleParts } from "../src/core/team/parts";
import { chatRows, CHATS_ROOM, checkChat, newToken, type Row, type SharedChat } from "../src/core/team/shared";
import { checkTip, TIPS_ROOM, WAITING_EACH } from "../src/core/team/tips";
import { type Person, teamRooms } from "./teamRooms";

let team: ReturnType<typeof teamRooms>, amy: Person, ben: Person;
const rooms: ListRoom[] = [];
interface Seat { desk: Desk; tips: ListRoom; parts: ListRoom; seen: (chat: string, text?: string) => Part | undefined }
async function seat(who: Person): Promise<Seat> {
  const open: OpenRoom = async (name, check) => await who.collab.room(name, { validate: check }) as unknown as CopyRoom;
  const list = await open(CHATS_ROOM, checkChat) as ListRoom, tips = await open(TIPS_ROOM, checkTip) as ListRoom, parts = await open(PARTS_ROOM, checkPart) as ListRoom;
  rooms.push(list, tips, parts);
  const desk: Desk = { open, list, device: deviceFor(who.kv as unknown as DeviceKv, who.scope.workspaceId, who.scope.key), scopeKey: who.scope.key, me: { id: who.id, name: who.name }, signal: new AbortController().signal };
  return { desk, tips, parts, seen: (chat, text = HALL) => partsOf(parts.entries() as Row[], chatRows(list.entries() as Row[])).get(partId(chat, text)) };
}
const HALL = "Book the hall";
const calm = () => new Promise((resolve) => setTimeout(resolve, 40));
const shared = (s: Seat) => shareChat(s.desk, { title: "Launch plan", note: "", turns: [{ who: "person", text: "Is Tuesday right?" }], mine: { chat: "c1", sent: ["t0"], kept: [] } });

beforeEach(() => { team = teamRooms(); amy = team.person("usr_amy", "Amy"); ben = team.person("usr_ben", "Ben"); });
afterEach(() => { for (const room of rooms.splice(0)) room.close(); });

it("takes only what this app writes, and counts only a person's own word about a chat someone else shares", () => {
  const chat = { id: "c".repeat(20), by: { id: "usr_amy", name: "Amy" } } as SharedChat, id = partId(chat.id, HALL);
  const part: Part = { v: 1, id, by: { id: "usr_ben", name: "Ben" }, at: 1000, is: "on" };
  expect(checkPart(id, part)).toBeNull();
  for (const bad of [{ ...part, is: "yes" }, { ...part, text: HALL }, { ...part, id: "x" }, { ...part, v: 2 }, { ...part, by: { id: "usr_ben", name: "" } }, { ...part, at: 0 }, null, []]) expect(checkPart(id, bad)).not.toBeNull();
  expect(checkPart("../x-abc", { ...part, id: "../x-abc" })).not.toBeNull();
  expect(partId(chat.id, "Book the hall ")).not.toBe(id);
  const row: Row = { id, value: part, by: "usr_ben", at: 2000 };
  expect(partsOf([row], [chat]).get(id)).toMatchObject({ is: "on", at: 2000 });
  expect(partsOf([{ ...row, by: "usr_mal" }], [chat]).size).toBe(0);
  expect(partsOf([{ ...row, by: "usr_amy", value: { ...part, by: chat.by } }], [chat]).size).toBe(0);
  expect(partsOf([row], []).size).toBe(0);
  expect(staleParts([row], [], "usr_ben")).toEqual([id]);
  expect(staleParts([row], [], "usr_amy")).toEqual([]);
  expect(staleParts([row], [chat], "usr_ben")).toEqual([]);
});

it("goes to the first who takes it, and only they or the chat's owner can let it go", async () => {
  const a = await seat(amy), b = await seat(ben), c = await seat(team.person("usr_cy", "Cy")), chat = await shared(a);
  await calm();
  await expect(takePart(a.desk, a.parts, chat.id, HALL)).rejects.toThrow("your own chat");
  const both = await Promise.allSettled([takePart(b.desk, b.parts, chat.id, HALL), takePart(c.desk, c.parts, chat.id, HALL)]);
  expect(both.map((r) => r.status).sort()).toEqual(["fulfilled", "rejected"]);
  expect(String((both.find((r) => r.status === "rejected") as PromiseRejectedResult).reason)).toContain("Someone took this");
  await calm();
  const part = a.seen(chat.id) as Part, [has, not] = part.by.id === "usr_ben" ? [b, c] : [c, b];
  await expect(takePart(not.desk, not.parts, chat.id, HALL)).rejects.toThrow("Someone took this");
  await expect(givePart(not.desk, not.parts, part)).rejects.toThrow("Only the person who took this");
  await expect(finishPart(not.desk, not.parts, not.tips, part, HALL, "")).rejects.toThrow("no longer have this part");
  await givePart(has.desk, has.parts, part);
  await calm();
  expect(a.seen(chat.id)).toBeUndefined();
  await takePart(not.desk, not.parts, chat.id, HALL);
  await calm();
  await givePart(a.desk, a.parts, a.seen(chat.id) as Part);
  await calm();
  expect(not.seen(chat.id)).toBeUndefined();
  // What the owner clears is what they see: a teammate may have taken it since.
  await takePart(has.desk, has.parts, chat.id, HALL);
  await calm();
  const seen = a.seen(chat.id) as Part;
  await givePart(has.desk, has.parts, seen);
  await calm();
  await takePart(not.desk, not.parts, chat.id, HALL);
  await calm();
  await givePart(a.desk, a.parts, seen);
  await calm();
  expect(a.seen(chat.id)?.by.id).toBe(not.desk.me.id);
  const v = await seat(team.person("usr_vi", "Vi", "viewer"));
  await expect(takePart(v.desk, v.parts, chat.id, HALL)).rejects.toThrow("not change them");
});

it("stays with the teammate who took it while the connection of somebody else who tried was gone", async () => {
  const a = await seat(amy), b = await seat(ben), c = await seat(team.person("usr_cy", "Cy")), chat = await shared(a);
  await calm();
  ben.online(false);
  await expect(takePart(b.desk, b.parts, chat.id, HALL)).rejects.toThrow();
  expect(b.seen(chat.id)).toBeUndefined();
  await takePart(c.desk, c.parts, chat.id, HALL);
  ben.online(true);
  await expect.poll(() => b.seen(chat.id)?.by.name).toBe("Cy");
  await calm();
  expect([a, b, c].map((s) => s.seen(chat.id)?.by.name)).toEqual(["Cy", "Cy", "Cy"]);
  // And with nobody else there, what didn't work doesn't happen later by itself.
  ben.online(false);
  await expect(takePart(b.desk, b.parts, chat.id, "Print the badges")).rejects.toThrow();
  ben.online(true);
  await expect.poll(() => b.parts.status).toBe("live");
  await calm();
  expect(team.held(PARTS_ROOM)).toHaveLength(1);
});

it("tells the owner when it is done, once, and stays theirs when that can't be told", async () => {
  const a = await seat(amy), b = await seat(ben), chat = await shared(a);
  await calm();
  await takePart(b.desk, b.parts, chat.id, HALL);
  const part = b.seen(chat.id) as Part;
  for (let i = 0; i < WAITING_EACH; i++) await suggest(b.desk, b.tips, chat.id, `Idea ${i}`);
  await expect(finishPart(b.desk, b.parts, b.tips, part, HALL, "")).rejects.toThrow("Take one back");
  expect(b.seen(chat.id)?.is).toBe("on");
  await b.tips.batch(b.tips.entries().map((e) => ({ op: "del" as const, id: e.id })));
  await finishPart(b.desk, b.parts, b.tips, part, HALL, " The small one. ");
  await calm();
  expect(a.seen(chat.id)).toMatchObject({ is: "done", by: { name: "Ben" } });
  expect(a.tips.entries().map((e) => (e.value as { text: string }).text)).toEqual(["“Book the hall” is done.\n\nThe small one."]);
  expect(JSON.stringify(team.held(PARTS_ROOM))).not.toMatch(/hall|small/);
  await givePart(b.desk, b.parts, b.seen(chat.id) as Part);
  expect(b.seen(chat.id)?.is).toBe("on");
});

it("tells the owner once when it is said to be done in two windows", async () => {
  const a = await seat(amy), b = await seat(ben), again = await seat(ben), chat = await shared(a);
  await calm();
  await takePart(b.desk, b.parts, chat.id, HALL);
  await calm();
  const part = again.seen(chat.id) as Part;
  await finishPart(b.desk, b.parts, b.tips, part, HALL, "The small one.");
  await calm();
  await expect(finishPart(again.desk, again.parts, again.tips, part, HALL, "")).rejects.toThrow("You said already that this is done.");
  await calm();
  expect(a.tips.entries()).toHaveLength(1);
});

it("tells which line of the owner's own checklist someone is on, by the words the team has", () => {
  const part = (name: string, is: Helper["is"]) => ({ name, is }), asked: string[] = [];
  const at = (chat: string, text: string) => { asked.push(text); return text === HALL ? part("Ben", chat === "two" ? "on" : "done") : text === "Tell Mia" ? part("Vic", "done") : undefined; };
  const key = "sk-ant-api03-abcdefghijklmnopqrstuvwxyz0123456789", list = [{ text: HALL, status: "pending" }, { text: "Tell Mia", status: "done" }, { text: " ", status: "pending" }, { text: `Try ${key}`, status: "blocked" }];
  expect([...helpersOf(list, ["one", "two"], at)]).toEqual([[HALL, { name: "Ben", is: "on", chat: "two" }]]);
  expect(helpersOf(list, ["one"], at).get(HALL)?.is).toBe("done");
  // Someone who was asked is said before someone who can't, and neither before one who has it.
  const said = (chat: string) => chat === "one" ? part("Vic", "no") : chat === "two" ? part("Ben", "asked") : part("Mia", "done");
  expect(helpersOf(list, ["one", "two"], said).get(HALL)).toEqual({ name: "Ben", is: "asked", chat: "two" });
  expect(helpersOf(list, ["one", "two", "six"], said).get(HALL)?.name).toBe("Mia");
  expect(helpersOf(list, [], at).size).toBe(0);
  expect(asked.join()).not.toContain(key);
  expect(leaveIt(HALL, "Ben")).toBe("Ben is doing “Book the hall” on the checklist. Leave that part to Ben and go on with the rest.");
  expect(leaveIt(HALL, "Ben", "plan")).toBe("Ben is doing “Book the hall” in the plan. Leave that part to Ben and go on with the rest.");
  expect(leaveIt(HALL, "Ben", "draft")).toBe("Ben is doing “Book the hall”. Take that step out of the plan and show me the plan again. Don't start it yet.");
});

it("goes with the chat, from the owner's device and from their own", async () => {
  const a = await seat(amy), b = await seat(ben), one = await shared(a), two = await shareChat(a.desk, { title: "Another", note: "", turns: [{ who: "person", text: "Hi" }], mine: { chat: "c2", sent: ["t0"], kept: [] } });
  await calm();
  for (const chat of [one, two]) await takePart(b.desk, b.parts, chat.id, HALL);
  await calm();
  await clearParts(a.parts, one.id);
  await calm();
  expect(team.held(PARTS_ROOM).map((e) => e.id)).toEqual([partId(two.id, HALL)]);
  await stopSharing(a.desk, two);
  await calm();
  await sweepParts(a.desk, a.parts);
  expect(team.held(PARTS_ROOM)).toHaveLength(1);
  await sweepParts(b.desk, b.parts);
  expect(team.held(PARTS_ROOM)).toEqual([]);
  await expect(takePart(b.desk, b.parts, newToken(), HALL)).rejects.toThrow("no longer shared");
});
