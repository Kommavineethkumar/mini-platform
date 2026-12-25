// Messages teammates suggest for a shared chat: what a room may hold, what is shown from it, and who can do what.
import { afterEach, beforeEach, expect, it } from "vitest";
import type { CopyRoom, OpenRoom } from "../src/core/team/copy";
import { type DeviceKv, deviceFor } from "../src/core/team/device";
import { clearTips, type Desk, dropTip, type ListRoom, markUsed, shareChat, stopSharing, suggest, sweepTips } from "../src/core/team/jobs";
import { chatRows, CHATS_ROOM, checkChat, newToken, type Row, type SharedChat } from "../src/core/team/shared";
import { answerId, checkTip, staleTips, type Tip, TIP_CHARS, TIPS_ROOM, tipsOf, USED_MS, WAITING_EACH } from "../src/core/team/tips";
import { type Person, teamRooms } from "./teamRooms";

let team: ReturnType<typeof teamRooms>, amy: Person, ben: Person;
const rooms: ListRoom[] = [];
interface Seat { desk: Desk; tips: ListRoom; chats: () => SharedChat[]; seen: (chat: string) => ReturnType<typeof tipsOf> extends Map<string, infer T> ? T | undefined : never }
async function seat(who: Person): Promise<Seat> {
  const open: OpenRoom = async (name, check) => await who.collab.room(name, { validate: check }) as unknown as CopyRoom;
  const list = await open(CHATS_ROOM, checkChat) as ListRoom, tips = await open(TIPS_ROOM, checkTip) as ListRoom;
  rooms.push(list, tips);
  const desk: Desk = { open, list, device: deviceFor(who.kv as unknown as DeviceKv, who.scope.workspaceId, who.scope.key), scopeKey: who.scope.key, me: { id: who.id, name: who.name }, signal: new AbortController().signal };
  const chats = () => chatRows(list.entries());
  return { desk, tips, chats, seen: (chat) => tipsOf(tips.entries(), chats()).get(chat) };
}
const calm = () => new Promise((resolve) => setTimeout(resolve, 40));
const shared = (s: Seat) => shareChat(s.desk, { title: "Launch plan", note: "", turns: [{ who: "person", text: "Is Tuesday right?" }], mine: { chat: "c1", sent: ["t0"], kept: [] } });
const tipRow = (o: Partial<Tip> & { by?: Tip["by"] } = {}, row: Partial<Row> = {}): Row => {
  const id = o.id ?? `t${newToken()}`, value: Tip = { v: 1, id, chat: "c".repeat(20), by: { id: "usr_ben", name: "Ben" }, at: 1000, text: "Ask about Wednesday", ...o };
  return { id, value, by: value.by.id, at: value.at, ...row };
};

beforeEach(() => { team = teamRooms(); amy = team.person("usr_amy", "Amy"); ben = team.person("usr_ben", "Ben"); });
afterEach(() => { for (const room of rooms.splice(0)) room.close(); });

it("takes only what this app writes", () => {
  const { id, value } = tipRow(), tip = value as Tip;
  expect(checkTip(id, tip)).toBeNull();
  for (const bad of [{ ...tip, text: "" }, { ...tip, text: "x".repeat(TIP_CHARS + 1) }, { ...tip, text: "a\u202eb" }, { ...tip, run: true }, { ...tip, chat: "../x" }, { ...tip, by: { id: "usr_ben", name: "" } }, { ...tip, v: 2 }, null, "x"]) expect(checkTip(id, bad)).not.toBeNull();
  const used = { v: 1, id: answerId(id), by: { id: "usr_amy", name: "Amy" }, at: 5, used: true };
  expect(checkTip(used.id, used)).toBeNull();
  expect(checkTip(used.id, { ...used, used: false })).not.toBeNull();
  expect(checkTip(id, used)).not.toBeNull();
});

it("shows no suggestion that poses as someone else's, is the owner's own, floods a chat or has no chat, and only the owner's word counts as used", () => {
  const chat = { id: "c".repeat(20), by: { id: "usr_amy", name: "Amy" } } as SharedChat, now = 10_000;
  const good = tipRow({ at: 2000 });
  const from = (rows: Row[]) => tipsOf(rows, [chat], now).get(chat.id);
  expect(from([good])?.waiting).toMatchObject([{ text: "Ask about Wednesday", at: 2000 }]);
  expect(from([tipRow({}, { by: "usr_mal" })])).toBeUndefined();
  expect(from([tipRow({ by: chat.by })])).toBeUndefined();
  expect(from([tipRow({ chat: "d".repeat(20) })])).toBeUndefined();
  expect(from(Array.from({ length: 9 }, (_, i) => tipRow({ at: 100 + i })))?.waiting).toHaveLength(WAITING_EACH);
  const answer = (by: string): Row => ({ id: answerId(good.id), value: { v: 1, id: answerId(good.id), by: { id: by, name: "N" }, at: 3000, used: true }, by, at: 3000 });
  expect(from([good, answer("usr_ben")])).toMatchObject({ waiting: [{ id: good.id }], used: [] });
  expect(from([good, answer("usr_amy")])).toMatchObject({ waiting: [], used: [{ id: good.id, usedAt: 3000 }] });
  // An old one goes, and only from the devices of the two it is between.
  const late = 3000 + USED_MS;
  expect(tipsOf([good, answer("usr_amy")], [chat], late).get(chat.id)).toEqual({ waiting: [], used: [] });
  expect(staleTips([good, answer("usr_amy")], [chat], "usr_ben", late)).toEqual([good.id, answerId(good.id)]);
  expect(staleTips([good, answer("usr_amy")], [chat], "usr_cy", late)).toEqual([]);
  expect(staleTips([good], [chat], "usr_ben", late)).toEqual([]);
  expect(staleTips([good], [], "usr_ben", now)).toEqual([good.id]);
  expect(staleTips([good], [], "usr_amy", now)).toEqual([]);
});

it("goes from Ben to Amy, says when she used it, and can be taken back or dismissed", async () => {
  const a = await seat(amy), b = await seat(ben), chat = await shared(a);
  await calm();
  await suggest(b.desk, b.tips, chat.id, "  Ask about Wednesday\r\ntoo ");
  await suggest(b.desk, b.tips, chat.id, "Second");
  await suggest(b.desk, b.tips, chat.id, "Third");
  await calm();
  const waiting = a.seen(chat.id)?.waiting ?? [];
  expect(waiting.map((t) => t.text).sort()).toEqual(["Ask about Wednesday\ntoo", "Second", "Third"]);
  const by = (text: string) => waiting.find((t) => t.text.startsWith(text)) as Tip;
  await expect(markUsed(b.desk, b.tips, by("Ask"))).rejects.toThrow("Only the person who shared this chat");
  await markUsed(a.desk, a.tips, by("Ask"));
  await dropTip(a.desk, a.tips, by("Second"));
  await calm();
  await dropTip(b.desk, b.tips, by("Third"));
  await calm();
  expect(b.seen(chat.id)).toMatchObject({ waiting: [], used: [{ text: "Ask about Wednesday\ntoo" }] });
  await expect(markUsed(a.desk, a.tips, by("Second"))).rejects.toThrow("no longer there");
  // It goes with the chat.
  await stopSharing(a.desk, chat);
  await clearTips(a.tips, chat.id);
  await calm();
  expect(team.names()).toEqual([]);
});

it("refuses an empty, long or sixth one, one for your own chat, one from someone who may only look, and one that can't go out now", async () => {
  const a = await seat(amy), b = await seat(ben), chat = await shared(a);
  await calm();
  await expect(suggest(b.desk, b.tips, chat.id, " \n ")).rejects.toThrow("Write a message first");
  await expect(suggest(b.desk, b.tips, chat.id, "x".repeat(TIP_CHARS + 1))).rejects.toThrow("too long");
  await expect(suggest(b.desk, b.tips, chat.id, "Use sk-ant-api03-abcdefghijklmnopqrstuvwxyz012345")).rejects.toThrow("holds a password or key");
  await expect(suggest(a.desk, a.tips, chat.id, "Mine")).rejects.toThrow("your own chat");
  await expect(suggest(b.desk, b.tips, newToken(), "Hi")).rejects.toThrow("no longer shared");
  for (let i = 0; i < WAITING_EACH; i++) await suggest(b.desk, b.tips, chat.id, `Idea ${i}`);
  await expect(suggest(b.desk, b.tips, chat.id, "One more")).rejects.toThrow("Take one back");
  const vic = team.person("usr_vic", "Vic", "viewer"), v = await seat(vic);
  await expect(suggest(v.desk, v.tips, chat.id, "Hi")).rejects.toThrow("not change them");
  const cy = team.person("usr_cy", "Cy"), c = await seat(cy);
  cy.online(false);
  await calm();
  await expect(suggest(c.desk, c.tips, chat.id, "Late words")).rejects.toThrow("offline");
  cy.online(true);
  await calm();
  expect(team.everything()).not.toContain("Late words");
});

it("clears a suggestion whose chat went, on its writer's next visit", async () => {
  const a = await seat(amy), b = await seat(ben), chat = await shared(a);
  await calm();
  await suggest(b.desk, b.tips, chat.id, "Ask about Wednesday");
  await sweepTips(b.desk, b.tips);
  expect(team.held(TIPS_ROOM)).toHaveLength(1);
  await stopSharing(a.desk, chat);
  await calm();
  await sweepTips(a.desk, a.tips);
  expect(team.held(TIPS_ROOM)).toHaveLength(1);
  await sweepTips(b.desk, b.tips);
  expect(team.held(TIPS_ROOM)).toEqual([]);
});
