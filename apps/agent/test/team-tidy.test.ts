// What a device clears on opening the shared chats, when it was opened while the link to the team was down: nothing that still counts.
import { afterEach, expect, it } from "vitest";
import { checkCheck, CHECKS_ROOM } from "../src/core/team/checks";
import type { CopyRoom, OpenRoom } from "../src/core/team/copy";
import { type DeviceKv, deviceFor } from "../src/core/team/device";
import { checkAnswer, type Desk, follow, keepTop, type ListRoom, say, shareChat, stopSharing, suggest, sweep, sweepChecks, sweepDoing, sweepNext, sweepParts, sweepTips, sweepTop, sweepWants, sweepWatches, takePart, askMate, watchChat } from "../src/core/team/jobs";
import { checkNext, NEXT_ROOM } from "../src/core/team/next";
import { checkDoing, NOW_ROOM } from "../src/core/team/now";
import { checkPart, PARTS_ROOM } from "../src/core/team/parts";
import { CHATS_ROOM, checkChat } from "../src/core/team/shared";
import { checkTip, TIPS_ROOM } from "../src/core/team/tips";
import { checkTop, TOP_ROOM } from "../src/core/team/top";
import { checkWant, WANTS_ROOM } from "../src/core/team/wants";
import { checkWatch, WATCH_ROOM } from "../src/core/team/watch";
import { type Person, teamRooms } from "./teamRooms";

const ROOMS = { [TIPS_ROOM]: checkTip, [NOW_ROOM]: checkDoing, [NEXT_ROOM]: checkNext, [PARTS_ROOM]: checkPart, [WANTS_ROOM]: checkWant, [CHECKS_ROOM]: checkCheck, [TOP_ROOM]: checkTop, [WATCH_ROOM]: checkWatch };
const SWEEPS = { [TIPS_ROOM]: sweepTips, [NOW_ROOM]: sweepDoing, [NEXT_ROOM]: sweepNext, [PARTS_ROOM]: sweepParts, [WANTS_ROOM]: sweepWants, [CHECKS_ROOM]: sweepChecks, [TOP_ROOM]: sweepTop, [WATCH_ROOM]: sweepWatches };
const open: ListRoom[] = [];
afterEach(() => { for (const room of open.splice(0)) room.close(); });
const calm = () => new Promise((resolve) => setTimeout(resolve, 60));

/** `cut`: the link goes down before the list is opened, so the list is the last to know what it holds. */
async function seat(who: Person, cut = false) {
  const opener: OpenRoom = async (name, check) => await who.collab.room(name, { validate: check }) as unknown as CopyRoom, rooms: Record<string, ListRoom> = {};
  for (const [name, check] of Object.entries(ROOMS)) open.push(rooms[name] = await opener(name, check) as ListRoom);
  if (cut) who.online(false);
  const list = await opener(CHATS_ROOM, checkChat) as ListRoom;
  open.push(list);
  const desk: Desk = { open: opener, list, device: deviceFor(who.kv as unknown as DeviceKv, who.scope.workspaceId, who.scope.key), scopeKey: who.scope.key, me: { id: who.id, name: who.name }, signal: new AbortController().signal };
  return { desk, rooms };
}
const chat = (title: string) => ({ title, note: "", turns: [{ who: "person" as const, text: "Is Tuesday right?" }], mine: { chat: `c-${title}`, sent: ["t0"], kept: [] } });

async function busyTeam() {
  const team = teamRooms(), amy = team.person("usr_amy", "Amy"), ben = team.person("usr_ben", "Ben"), a = await seat(amy), b = await seat(ben);
  const hers = await shareChat(a.desk, chat("Launch plan")), his = await shareChat(b.desk, chat("Venue"));
  await calm();
  await suggest(b.desk, b.rooms[TIPS_ROOM], hers.id, "Ask Finance too");
  await say(b.rooms[NOW_ROOM], b.desk.me, his.id, "working");
  await follow(b.desk, b.rooms[NEXT_ROOM], his.id, hers.id);
  await takePart(b.desk, b.rooms[PARTS_ROOM], hers.id, "Book the hall");
  await askMate(b.desk, b.rooms[WANTS_ROOM], his.id, "Call the caterer", { id: "usr_amy", name: "Amy" });
  await checkAnswer(b.desk, b.rooms[CHECKS_ROOM], b.rooms[TIPS_ROOM], hers.id, "Tuesday is free.");
  await keepTop(b.desk, b.rooms[TOP_ROOM], hers.id);
  await watchChat(b.desk, b.rooms[WATCH_ROOM], hers.id, true);
  await calm();
  const held = () => Object.keys(ROOMS).map((name) => [name, team.held(name).length]);
  expect(held()).toEqual(Object.keys(ROOMS).map((name) => [name, 1]));
  return { team, amy, ben, a, b, hers, his, held };
}

it("leaves everything of this person's when their second device was opened without a connection", async () => {
  const { team, held } = await busyTeam(), all = held();
  for (const name of Object.keys(ROOMS) as (keyof typeof SWEEPS)[]) {
    const away = team.person("usr_ben", "Ben"), c = await seat(away, true), sweepIt = SWEEPS[name];
    // As the page does: the moment both say that they are live.
    let done: Promise<void> | undefined;
    const look = () => { if (!done && c.desk.list.status === "live" && c.rooms[name].status === "live") done = sweepIt(c.desk, c.rooms[name]); };
    c.desk.list.subscribe("status", look);
    c.rooms[name].subscribe("status", look);
    away.online(true);
    await calm();
    expect(done, name).toBeDefined();
    await done;
    await calm();
    expect(held(), name).toEqual(all);
  }
});

it("keeps the note of what was shared here when the list was opened without a connection", async () => {
  const { ben, his } = await busyTeam();
  ben.online(false);
  // The same device, opened again, with nothing kept of the list.
  for (const key of await ben.kv.list("collab/")) await ben.kv.delete(key);
  const again = await seat(ben), swept: Promise<void>[] = [];
  again.desk.list.subscribe("status", () => { if (again.desk.list.status === "live" && !swept.length) swept.push(sweep(again.desk)); });
  ben.online(true);
  await calm();
  expect(swept).toHaveLength(1);
  await swept[0];
  expect(Object.keys(await again.desk.device.read("mine"))).toEqual([his.id]);
});

it("still clears what is over, and waits when the list can't be read again", async () => {
  const { team, a, b, hers, held } = await busyTeam();
  await stopSharing(a.desk, hers);
  await calm();
  const before = held(), { open: real } = b.desk;
  b.desk.open = async () => { throw new Error("no answer"); };
  for (const name of Object.keys(ROOMS) as (keyof typeof SWEEPS)[]) await SWEEPS[name](b.desk, b.rooms[name]);
  await calm();
  expect(held()).toEqual(before);
  b.desk.open = real;
  for (const name of Object.keys(ROOMS) as (keyof typeof SWEEPS)[]) await SWEEPS[name](b.desk, b.rooms[name]);
  await calm();
  for (const name of [TIPS_ROOM, NEXT_ROOM, PARTS_ROOM, CHECKS_ROOM, TOP_ROOM, WATCH_ROOM]) expect(team.held(name), name).toEqual([]);
  // His own chat is still shared.
  for (const name of [NOW_ROOM, WANTS_ROOM]) expect(team.held(name), name).toHaveLength(1);
});
