// @vitest-environment happy-dom
// "What your team did" on the paired phone, the shell's part (state/phoneChanges.ts): what is listed, a press that opens one, and the
// mark of what was looked at.
import { signal } from "@preact/signals";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { CHANGES_MAX } from "../../../../apps/remote/src/changes";
import { must } from "../testSupport";
import { __resetPhoneChangesForTests, phoneChangesDigest, takeChangesFromPhone } from "./phoneChanges";
import { appById, apps } from "./store";
import { changedItems, type ActivityEntry } from "./teamActivityLogic";

const h = vi.hoisted(() => ({ locked: { value: false }, scope: { value: null as unknown }, room: { value: null as unknown }, mark: { value: 0 }, reach: { value: true }, entries: [] as unknown[], opened: [] as unknown[], looked: [] as unknown[], opens: true }));
vi.mock("./audience", async (real) => { h.locked = signal(false); return { ...(await real<typeof import("./audience")>()), lockedNow: h.locked }; });
vi.mock("./itemDiscussions", () => { h.scope = signal<unknown>(null); return { activeTeamScope: h.scope, openItemOf: (i: unknown) => { h.opened.push(i); return h.opens; } }; });
vi.mock("./teamShelf", () => { h.reach = signal(true); return { reachable: () => h.reach.value, blockedWords: (a?: { enabled: boolean; manifest: { name: string } }) => (!a ? "Its app is not installed here." : a.enabled ? undefined : `${a.manifest.name} is turned off here.`) }; });
vi.mock("./teamActivity", () => {
  h.room = signal<unknown>(null); h.mark = signal(0);
  return {
    activityOf: () => h.room.value, seenIn: () => h.mark.value, lookedAt: (_: unknown, head: number, live: boolean) => { h.looked.push([head, live]); },
    changesIn: (s: { self?: { id: string } }, mark: number) => { void h.room.value; return changedItems(h.entries as ActivityEntry[], s.self?.id, mark); },
  };
});

const scope = (key = "w:a/o/ws", workspace = "Design") => ({ kind: "workspace", key, label: { workspace }, self: { id: "u_me", name: "Asha" } });
const entry = (key: string, who: string, seq: number, did: string[] = [], app = "dev.mini.canvas") => ({ id: `${key}-${who}`, seq, at: seq * 1000, app, view: "main", key, title: `The ${key}`, by: { id: `u_${who}`, name: who }, did });
const app = (id: string, name: string, enabled = true) => ({ id, enabled, manifest: { id, name, views: [] } });
let n = 0;
const now = () => must(phoneChangesDigest.peek());
const press = (over: Record<string, unknown>, cmd = `c${++n}`) => takeChangesFromPhone({ changes: 1, place: now().place, cmd, ...over });
const fill = (entries: unknown[], head = 99, status = "ready") => { h.entries = entries; h.room.value = { head, status }; };

beforeEach(() => {
  apps.value = [app("dev.mini.canvas", "Canvas"), app("dev.mini.notes", "Notes", false)] as never;
  expect(appById.value.size).toBe(2);
  h.scope.value = scope(); h.opens = true; h.opened.length = 0; h.looked.length = 0; h.mark.value = 0; h.reach.value = true;
  fill([entry("plan", "Ben", 7, ["added 3 cards"]), entry("plan", "me", 8), entry("mine", "me", 9), entry("notes", "Cy", 3, [], "dev.mini.notes")]);
});
afterEach(() => { __resetPhoneChangesForTests(); h.locked.value = false; });

it("lists what teammates did, without the person's own doings, keys or ids", () => {
  h.mark.value = 5;
  expect(now()).toMatchObject({ where: "Design", more: 0, head: 99, last: null, items: [
    { title: "The plan", app: "Canvas", at: 7000, fresh: true, who: [{ name: "Ben", did: "added 3 cards" }] },
    { title: "The notes", app: "Notes", who: [{ name: "Cy", did: "changed it" }], off: "Notes is turned off here." },
  ] });
  expect(now().items[1]?.fresh).toBeUndefined();
  for (const no of ["u_Ben", "u_me", "w:a", "dev.mini", "The mine"]) expect(JSON.stringify(now())).not.toContain(no);
});
it("holds the first ones, counts the rest, and says when they may be old", () => {
  fill(Array.from({ length: CHANGES_MAX + 4 }, (_, i) => entry(`k${i}`, "Ben", i + 1)));
  expect([now().items.length, now().more, now().old]).toEqual([CHANGES_MAX, 4, undefined]);
  h.reach.value = false;
  expect(now().old).toBe(true);
});
it("does not let the phone mark news as looked at that it could not show", () => {
  h.mark.value = 2;
  fill(Array.from({ length: CHANGES_MAX + 4 }, (_, i) => entry(`k${i}`, "Ben", i + 1)));
  expect(now().head).toBe(2);
  h.mark.value = 4;
  fill([...h.entries]);
  expect(now().head).toBe(99);
});
it("opens the one it names, once, and says when it did not", () => {
  const id = must(now().items[0]).id;
  press({ press: "open", id }, "same"); press({ press: "open", id }, "same");
  expect(h.opened).toEqual([{ appId: "dev.mini.canvas", key: "plan", viewId: "main" }]);
  expect(now().last).toEqual({ cmd: "same", ok: true, say: "The plan is open on your computer." });
  h.opens = false; press({ press: "open", id });
  expect(now().last).toMatchObject({ ok: false, say: "The plan did not open. Its app did not open it." });
  h.opened.length = 0;
  press({ press: "open", id: must(now().items[1]).id });
  expect(now().last).toMatchObject({ ok: false, say: "The notes did not open. Notes is turned off here." });
  press({ press: "open", id: "x-9" });
  expect(now().last).toMatchObject({ ok: false, say: "It is no longer in this list." });
  expect(h.opened).toEqual([]);
});
it("moves the mark forwards only, never past the room, and only for the place it was shown", () => {
  press({ press: "seen", head: 40 }); press({ press: "seen", head: 4000 });
  expect(h.looked).toEqual([[40, false], [99, false]]);
  expect(now().last).toBeNull();
  const was = now().place, id = must(now().items[0]).id;
  h.scope.value = scope("w:a/o/other", "Sales");
  press({ press: "seen", head: 40, place: was }); press({ press: "open", id, place: was });
  expect(h.looked).toHaveLength(2);
  expect(h.opened).toEqual([]);
  expect(now().last).toMatchObject({ ok: false, say: expect.stringContaining("Another workspace") });
});
it("is nothing while Mini is locked, without a team, or when only the person changed things", () => {
  const w = { changes: 1, place: now().place, press: "open", id: must(now().items[0]).id };
  h.locked.value = true;
  expect(phoneChangesDigest.value).toBeNull();
  takeChangesFromPhone({ ...w, cmd: "l1" });
  h.locked.value = false; h.scope.value = null;
  expect(phoneChangesDigest.value).toBeNull();
  takeChangesFromPhone({ ...w, cmd: "l2" });
  expect(h.opened).toEqual([]);
  h.scope.value = scope(); fill([entry("mine", "me", 9)]);
  expect(phoneChangesDigest.value).toBeNull();
});
