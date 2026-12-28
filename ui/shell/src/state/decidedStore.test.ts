// @vitest-environment happy-dom
// What a place decided in its meetings and polls, as this window reads it: once at a time, kept when the Portal does not answer, and
// opened by its id also where it was not read yet.
import { beforeEach, expect, it, vi } from "vitest";
import type { CollabScope } from "@mini/types";
import { outcomeId } from "../../../../apps/schedule/src/cameOfIt";

const portal = vi.hoisted(() => ({ rooms: {} as Record<string, Record<string, unknown>>, status: 0, asked: [] as string[] }));
vi.mock("../api/client", async (orig) => {
  const m = await orig<typeof import("../api/client")>();
  const req = async (_method: string, path: string) => {
    const room = /\/([\w-]+)\?/.exec(path)?.[1] ?? "";
    portal.asked.push(room);
    if (portal.status) throw new m.HostError(portal.status, { code: "no", message: "no" } as never);
    return { head: 1, entries: portal.rooms[room] ?? {} };
  };
  return { ...m, req };
});
import { resetAskedForTests } from "./askedRoom";
import { decidedIn, decidedPlaces, loadDecided, openDecidedById, resetDecidedForTests } from "./decidedStore";
import { activeTeamScope } from "./itemDiscussions";
import { apps, contexts, layout, toasts } from "./store";

const HOUR = 36e5, start = Date.now() - 26 * HOUR, place = { event: "e1", start, of: start };
const e = (value: unknown, by = "u_priya") => ({ value, by, seq: 1, at: start });
const outcome = (key: string, text: string, more: object = {}, by = "u_priya") => ({ [outcomeId(`p~${key}~${by}`, start)]: e({ ...place, text, at: start + HOUR, name: "Priya", ...more }, by) });
const scope = () => activeTeamScope.value as CollabScope;
const texts = () => decidedIn(scope())?.things.map((d) => d.text);
beforeEach(() => {
  Object.assign(portal, { status: 0, asked: [], rooms: { schedule: { e1: e({ title: "Design review", kind: "meeting", start, end: start + HOUR, host: { id: "u_priya", name: "Priya" }, attendees: [] }) }, "schedule-talk": { ...outcome("aaaaaaaa", "A Tuesday"), ...outcome("bbbbbbbb", "In blue", { at: start + 2 * HOUR }) } } });
  resetDecidedForTests(); resetAskedForTests(); toasts.value = []; layout.value = { mode: 1, items: [] };
  const app = (id: string) => ({ id, enabled: true, scope: { kind: "local" }, manifest: { id, name: "Schedule", capabilities: [], entry: { ui: "index.html" }, views: [{ id: "main", title: "Schedule", slots: ["pane"] }] } });
  apps.value = [app("dev.mini.schedule")] as never;
  contexts.value = { active: { account: "acc", org: "org", workspace: "acc/ws" }, local: [], accounts: [{ id: "acc", status: "online", user: { id: "u_me", name: "Sara" }, orgs: [{ id: "org", name: "Org", role: "member", workspaces: [{ id: "acc/ws", name: "Design", role: "member", projects: [] }] }] }] } as never;
});

it("reads the meetings and the polls once, and is one row for each meeting", async () => {
  await Promise.all([loadDecided(scope()), loadDecided(scope())]);
  expect(portal.asked.sort()).toEqual(["asked", "schedule", "schedule-talk"]);
  expect(texts()).toEqual(["In blue", "A Tuesday"]);
  expect(decidedPlaces(decidedIn(scope())?.things ?? []).map((p) => [p.title, p.decided.map((d) => d.text)])).toEqual([["Design review", ["In blue", "A Tuesday"]]]);
  await loadDecided(scope(), 60_000);
  expect(portal.asked).toHaveLength(3);
});
it("keeps what was known when the Portal does not answer, and holds nothing of a place that is not this person's", async () => {
  await loadDecided(scope());
  portal.status = 502; await loadDecided(scope());
  expect([decidedIn(scope())?.status, texts()]).toEqual(["failed", ["In blue", "A Tuesday"]]);
  resetDecidedForTests(); portal.status = 403; await loadDecided(scope());
  expect(texts()).toEqual([]);
});
it("leaves out what does not belong to an event here, or cannot be read", async () => {
  portal.rooms["schedule-talk"] = { ...outcome("aaaaaaaa", "A private one", { event: "me:e1" }), ...outcome("bbbbbbbb", "Of an event that is gone", { event: "e9" }), [outcomeId("p~cccccccc~u_priya", start)]: 7 as never };
  await loadDecided(scope());
  expect(texts()).toEqual([]);
});
it("opens one by its id, also in a window that had not read it, and says when it is gone", async () => {
  const id = `meeting:${outcomeId("p~aaaaaaaa~u_priya", start)}`;
  expect(openDecidedById(id)).toBe(true);
  await vi.waitFor(() => expect(layout.value.items[0]).toMatchObject({ appId: "dev.mini.schedule", params: { eventId: "e1" } }));
  openDecidedById("meeting:nothing");
  await vi.waitFor(() => expect(toasts.value.at(-1)?.text).toBe("Mini cannot find that decision any more."));
});
