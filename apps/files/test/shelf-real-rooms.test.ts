// The same steps through Mini's real shared rooms, against the SDK's own stand-in for the portal: what the plain fake can't tell.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { createCollabRoom } from "../../../sdk/js/src/collab";
import { fakeCollabHost, fakeKv, fakePortal, teamScope } from "../../../sdk/js/test/harness";
import { type CopyRoom, fetchCopy, type OpenRoom } from "../src/shelf/copy";
import { deviceFor } from "../src/shelf/device";
import { openRoom } from "../src/shelf/rooms";
import { type Desk, type ListRoom, putNow, shareFile, stopSharing, sweep, updateCopy } from "../src/shelf/jobs";
import { checkGroup } from "../src/shelf/groups";
import { checkFile, copyRoom, SHELF_ROOM, shelfRows } from "../src/shelf/shelf";
import { VERSIONS_ROOM } from "../src/shelf/versions";

const box = vi.hoisted(() => ({ kv: undefined as unknown, collab: undefined as unknown }));
vi.mock("@mini/sdk", () => ({ mini: { get kv() { return box.kv; }, get collab() { return box.collab; } } }));

const WS = "ws_1", scope = teamScope("member");
let portals: Map<string, ReturnType<typeof fakePortal>>, kv: ReturnType<typeof fakeKv>, up: boolean, list: ListRoom, desk: Desk;
const portal = (room: string) => { let p = portals.get(room); if (!p) { p = fakePortal(); portals.set(room, p); } return p; };
const holds = (room: string) => Object.values(portals.get(room)?.entries ?? {}).filter((e) => !e.tomb).length;
const open: OpenRoom = async (name, validate) => {
  const host = fakeCollabHost(scope, { kv, request: async (method, path, body) => {
    const p = portal(new URL(path, "http://mini.test").pathname.split("/")[6] ?? "");
    p.up = up;
    return p.request(method, path, body);
  } });
  return await createCollabRoom(host.host, name, { validate, presenceMs: 0 }) as unknown as CopyRoom;
};
beforeEach(async () => {
  portals = new Map(); kv = fakeKv(WS); box.kv = kv; up = true;
  list = await open(SHELF_ROOM, checkFile) as ListRoom;
  desk = { open, list, device: deviceFor(WS, scope.key), scopeKey: scope.key, me: { id: "usr_me", name: "Me" }, signal: new AbortController().signal };
});
afterEach(() => { list.close(); });
const file = (letter: string, size = 300_000) => ({ path: "docs/plan.txt", name: "plan.txt", bytes: new TextEncoder().encode(letter.repeat(size)), mtime: 1 });
const calm = () => new Promise((resolve) => setTimeout(resolve, 30));

it("shares, opens, updates and stops, and leaves no bytes in a room or on this device", async () => {
  const first = await shareFile(desk, file("a"), "Why");
  expect(shelfRows(list.entries()).map((f) => f.name)).toEqual(["plan.txt"]);
  expect(holds(copyRoom(first.copy))).toBe(first.pieces);
  expect(await fetchCopy(open, copyRoom(first.copy), scope.key, first)).toEqual(file("a").bytes);
  await desk.device.forget(copyRoom(first.copy));
  expect(kv.keys().filter((k) => k.includes("shelf-copy-"))).toEqual([]);

  const second = await updateCopy(desk, first.id, file("c"), { note: "New dates" });
  await calm();
  expect(second?.version).toBe(2);
  expect(holds(copyRoom(first.copy))).toBe(first.pieces); // The version before stays,
  const next = await updateCopy(desk, first.id, file("b"));
  await calm();
  expect(next?.version).toBe(3);
  expect(holds(copyRoom(second?.copy ?? ""))).toBe(second?.pieces);
  expect(holds(copyRoom(first.copy))).toBe(0); // and the one before that goes.
  expect(Object.values(portals.get(VERSIONS_ROOM)?.entries ?? {})[0]?.value).toMatchObject({ versions: [{ version: 3 }, { version: 2, note: "New dates" }] });
  expect(await fetchCopy(open, copyRoom(next?.copy ?? ""), scope.key, next ?? first)).toEqual(file("b").bytes);

  await stopSharing(desk, next ?? first);
  await calm();
  expect(shelfRows(list.entries())).toEqual([]);
  expect(holds(copyRoom(next?.copy ?? "")) + holds(copyRoom(second?.copy ?? "")) + holds(VERSIONS_ROOM)).toBe(0);
  expect(await desk.device.read("loose")).toEqual({});
});

it("sends nothing later when the connection drops half way", async () => {
  await expect(shareFile(desk, file("a"), "", (done) => { if (done >= 8) up = false; })).rejects.toThrow("offline");
  await calm();
  expect(kv.keys().filter((k) => k.includes("shelf-copy-"))).toEqual([]);
  const [room = ""] = Object.keys(await desk.device.read("loose"));
  const arrived = holds(room);
  up = true;
  await calm();
  expect(holds(room)).toBe(arrived);
  expect(holds(SHELF_ROOM)).toBe(0);
  await sweep(desk);
  expect(holds(room)).toBe(0);
  expect(await desk.device.read("loose")).toEqual({});
});

it("leaves a file in the group a teammate put it in while this person's own try had no connection", async () => {
  const id = "e".repeat(20), into = (letter: string) => ({ v: 1, kind: "in", id, group: letter.repeat(20) });
  const mine = await open("shelf-groups", checkGroup) as ListRoom, held = () => Object.values(portal("shelf-groups").entries).map((e) => [e.tomb === true, e.value]);
  up = false;
  await expect(putNow(mine, id, into("a"))).rejects.toThrow("offline");
  up = true; portal("shelf-groups").up = true;
  await portal("shelf-groups").request("POST", "/api/collab/x/rooms/shelf-groups/ops", { ops: [{ op: "set", id, value: into("b") }] });
  mine.close();
  // The next look at the room sends what still waited here.
  const again = await open("shelf-groups", checkGroup) as ListRoom;
  await calm();
  expect(held()).toEqual([[false, into("b")]]);
  again.close();
});

it("hears that its own words arrived, so nothing stays on Sending", async () => {
  const { host } = fakeCollabHost(scope, { kv, request: portal("talk").request });
  box.collab = { room: (name: string, opts: object) => createCollabRoom(host, name, opts) };
  const room = await openRoom("shelf-talk", () => null) as unknown as CopyRoom & { update(id: string, value: unknown): Promise<void> };
  const seen: boolean[] = [];
  room.subscribe("change", () => { seen.push(!!room.entries()[0]?.pending); });
  await room.update("a", { v: 1 });
  await calm();
  expect(room.entries()[0]?.pending).toBeFalsy();
  expect(seen.at(-1)).toBe(false);
  room.close();
});
