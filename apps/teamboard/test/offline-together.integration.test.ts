// Asha changes the board on a train while Ben goes on with it: her Mini has no connection, his has, and a real Portal decides what
// comes of her changes (tools/e2e/two-people.ts, offlineBoard.ts).
import { afterEach, expect, it } from "vitest";
import type { Mini } from "@mini/sdk";
import { team, until } from "../../../tools/e2e/two-people";
import type { Task } from "../src/core";
import { offlineBoard, onlyHere } from "../src/offlineBoard";
import type { KvStore } from "../src/personal";
import { boardApi, type PortalClient } from "../src/portal";

const BOARD = "dev.mini.teamboard";
const leave: (() => Promise<void> | void)[] = [];
afterEach(async () => { for (const l of leave.splice(0).reverse()) await l(); });

function storage(): KvStore {
  const held = new Map<string, string>(), said = (v: unknown) => JSON.stringify(v ?? null);
  return {
    get: async <T,>(k: string) => (held.has(k) ? JSON.parse(held.get(k) as string) as T : undefined), set: async (k, v) => { held.set(k, said(v)); }, delete: async (k) => { held.delete(k); },
    compareExchange: async (k, was, next) => { if ((held.get(k) ?? "null") !== said(was)) return false; held.set(k, said(next)); return true; },
  };
}

async function apart() {
  const t = await team({ people: ["Asha", { name: "Ben", role: "admin" }], apps: [BOARD], project: "Launch" });
  leave.push(() => t.end());
  const at = (who: ReturnType<typeof t.of>, m: Mini) => boardApi({ request: (method, path, body) => m.portal.request(who.account, method, path.replace(/^\//, ""), body) } as PortalClient, who.context);
  const asha = t.of("Asha"), ben = t.of("Ben"), [a, b] = await Promise.all([asha.mini(BOARD), ben.mini(BOARD)]);
  const theirs = at(ben, b), mine = offlineBoard(at(asha, a), { store: storage(), key: "k", me: async () => ({ id: asha.id, name: "Asha" }) });
  leave.push(() => mine.close());
  const make = (title: string, column = "todo") => theirs.createTask({ title, column });
  const shown = async (title: string): Promise<Task | undefined> => (await theirs.board()).tasks.find((x) => x.title === title);
  return {
    t, asha, ben, theirs, mine, make, shown,
    leaves: async () => { await mine.api.board(); await asha.offline(); await until("no connection", () => mine.read().then(() => false, () => mine.keeping()), 60_000); },
    /** Back online, and everything that waited is settled. */
    returns: async () => { await asha.online(); await until("the connection", () => mine.read().then(() => mine.now().count === 0, () => false), 60_000); return mine.now().refused; },
    order: async (column: string) => (await theirs.board()).tasks.filter((x) => x.column === column).sort((x, y) => x.order - y.order).map((x) => x.title),
  };
}

it.skipIf(!process.env.MINI_E2E_BINARY)("what was changed offline is sent, or said and kept, whatever a teammate did to those tasks and columns meanwhile", async () => {
  const w = await apart();
  await w.make("One", "doing");
  const [two, three, gone, moved] = [await w.make("Two", "doing"), await w.make("Three", "doing"), await w.make("Gone"), await w.make("Moved")];
  await w.leaves();
  await w.mine.api.updateTask(gone.id, { notes: "Ask Eva first" });
  await w.mine.say(gone, { text: "Eva says yes", marks: [] }, "Eva says yes");
  await w.mine.api.moveTask(moved.id, { column: "doing", index: 2, above: two.id });
  await w.mine.api.updateTask(moved.id, { due: "2027-03-01" });
  await w.mine.api.moveTask(three.id, { column: "review", index: 0 });
  await w.mine.api.updateTask(three.id, { notes: "Read it twice" });
  const mine = await w.mine.api.createTask({ title: "Mine", column: "review", notes: "From the train" });
  await w.mine.say(mine, { text: "More later", marks: [] }, "More later");
  expect(onlyHere(mine.id)).toBe(true);

  // Ben meanwhile: one task deleted, one put first in Doing, one new on top of it, and no Review column any more.
  await w.theirs.deleteTask(gone.id);
  await w.theirs.moveTask(moved.id, { column: "todo", index: 0 });
  const fresh = await w.make("Fresh", "doing");
  await w.theirs.moveTask(fresh.id, { column: "doing", index: 0 });
  const { board } = await w.theirs.board();
  await w.theirs.putConfig({ level: "project", projectId: w.t.project } as never, { columns: board.columns.filter((c) => c.id !== "review") });

  const refused = await w.returns();
  expect(await w.order("doing")).toEqual(["Fresh", "One", "Two", "Moved", "Three"]);
  expect((await w.shown("Moved"))?.due).toBe("2027-03-01");
  expect((await w.shown("Three"))?.notes).toBe("Read it twice"); // the part that still has a place
  // A new task whose column is gone is there with its words, and what was said on it.
  const there = await w.shown("Mine");
  expect(there).toMatchObject({ column: "todo", notes: "From the train", commentCount: 1 });
  // What has no place any more is said, each with its words, and nothing else.
  expect(refused.map((r) => [r.title, r.patch ?? r.say?.body])).toEqual([["Gone", { notes: "Ask Eva first" }], ["Three", { column: "review", index: 0 }], ["Mine", { column: "review" }], ["Gone", "Eva says yes"]]);
  expect(refused.slice(1, 3).map((r) => r.why)).toEqual(Array(2).fill("The column it was put in is no longer on this board."));
}, 240_000);

it.skipIf(!process.env.MINI_E2E_BINARY)("somebody who may only view the board by the time they are back loses no words, and changes nothing", async () => {
  const w = await apart(), task = await w.make("Poster");
  await w.leaves();
  await w.mine.api.updateTask(task.id, { title: "Poster, A2", notes: "Matt paper" });
  await w.mine.api.createTask({ title: "Leaflet", notes: "Both sides" });
  await w.mine.say(task, { text: "Printer is booked", marks: [] }, "Printer is booked");
  for (const place of [`/projects/${w.t.project}`, `/workspaces/${w.t.workspace}`]) await w.t.admin("POST", `${place}/members`, { userId: w.asha.id, role: "viewer" });
  const refused = await w.returns();
  expect((await w.theirs.board()).tasks).toMatchObject([{ title: "Poster", notes: "", commentCount: 0 }]);
  expect(refused.map((r) => [r.title, r.patch ?? r.add ?? r.say?.body])).toEqual([["Poster", { title: "Poster, A2", notes: "Matt paper" }], ["Leaflet", { title: "Leaflet", notes: "Both sides" }], ["Poster", "Printer is booked"]]);
  expect(refused.map((r) => r.why)).toEqual(refused.map(() => expect.stringMatching(/\w+ .*\.$/)));
}, 240_000);

it.skipIf(!process.env.MINI_E2E_BINARY)("somebody who was taken off the project while they were away is told so, keeps their words, and has them sent when they are let in again", async () => {
  const w = await apart(), task = await w.make("Poster");
  await w.leaves();
  await w.mine.api.updateTask(task.id, { notes: "Matt paper" });
  await w.mine.api.createTask({ title: "Leaflet" });
  await w.mine.say(task, { text: "Printer is booked", marks: [] }, "Printer is booked");
  const places = [`/projects/${w.t.project}`, `/workspaces/${w.t.workspace}`];
  for (const place of places) await w.t.admin("DELETE", `${place}/members/${w.asha.id}`);
  await w.asha.online();
  await until("the answer", () => w.mine.read().then(() => { throw new Error("The board was read."); }, (e: { code?: string }) => e.code === "not_found"), 60_000);
  expect(w.mine.now()).toMatchObject({ offline: false, count: 0 });
  expect(w.mine.now().refused.map((r) => [r.title, r.patch ?? r.add ?? r.say?.body])).toEqual([["Poster", { notes: "Matt paper" }], ["Leaflet", { title: "Leaflet" }], ["Poster", "Printer is booked"]]);
  expect(await w.shown("Poster")).toMatchObject({ notes: "", commentCount: 0 });
  for (const place of [...places].reverse()) await w.t.admin("POST", `${place}/members`, { userId: w.asha.id, role: "member" });
  await until("everything to be sent", () => w.mine.read().then(() => w.mine.now().count === 0 && !w.mine.now().refused.length, () => false), 60_000);
  expect(await w.shown("Poster")).toMatchObject({ notes: "Matt paper", commentCount: 1 });
  expect(await w.shown("Leaflet")).toBeTruthy();
}, 240_000);
