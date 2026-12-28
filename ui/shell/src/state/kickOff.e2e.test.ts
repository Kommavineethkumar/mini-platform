// @vitest-environment happy-dom
// Kicking off a project, with three people on one Portal (tools/e2e/two-people.ts): one says what it is for and finds a time when nobody is
// busy, the others find both on Home, a moved meeting is right there, somebody who only works in it is refused, and the way back.
//   MINI_E2E_BINARY=/path/to/mini pnpm --filter @mini/shell exec vitest run src/state/kickOff.e2e.test.ts
import { expect, it, vi } from "vitest";
import type { ContextsTree } from "@mini/types";
import { team } from "../../../../tools/e2e/two-people";

type Call = (method: string, path: string, body?: unknown) => Promise<unknown>;
const as = vi.hoisted(() => ({ call: null as Call | null }));
vi.mock("../api/client", async (orig) => {
  const m = await orig<typeof import("../api/client")>();
  const req = async (method: string, path: string, body?: unknown) => {
    try { return await as.call?.(method, path.replace(/^\/api\/v1/, ""), body); }
    catch (e) {
      // What the host said, as Mini's window gets it: a refused save names what a teammate changed.
      const status = Number(/\b(4\d\d|5\d\d)\b/.exec(String(e))?.[1] ?? 500);
      let said: unknown = null;
      try { said = JSON.parse(/\{.*$/s.exec(String(e))?.[0] ?? "").error; } catch { /* not the host's own words */ }
      throw new m.HostError(status, (said ?? { code: "failed", message: String(e) }) as never);
    }
  };
  return { ...m, req, api: { ...m.api, portal: (account: string, method: string, path: string, body?: unknown) => req(method, `/api/v1/portal/${account}/${path}`, body) } };
});

import { readTeamRoom, teamRoomPath } from "./coreRooms";
import { putEvent } from "./firstDayStore";
import { activeTeamScope } from "./itemDiscussions";
import { gotKick, kickOff, kicked, lookKick, mayStart, readKick, resetKickForTests, undoKick } from "./kickOffStore";
import { crewTimes, kickEvent } from "./kickOffTimes";
import { apps, connection, contexts, toasts } from "./store";

const SCHEDULE = "dev.mini.schedule", HALF = 30 * 60_000;

it.skipIf(!process.env.MINI_E2E_BINARY)("one kicks off a project with a time that suits everybody; the others find it on Home; and all of it can be taken back", async () => {
  const t = await team({ people: [{ name: "Asha", role: "admin" }, "Ben", "Cal"], apps: [SCHEDULE], project: "Launch" });
  try {
    const asha = t.of("Asha"), ben = t.of("Ben"), cal = t.of("Cal");
    const be = async (p: typeof asha) => {
      as.call = p.call as Call; localStorage.clear(); resetKickForTests(); connection.value = "online"; toasts.value = [];
      apps.value = [{ id: SCHEDULE, enabled: true, scope: { kind: "local" }, manifest: { id: SCHEDULE, name: "Schedule", views: [{ id: "main", title: "Schedule", slots: ["pane"] }] } }] as never;
      contexts.value = (await p.call("GET", "/contexts")) as ContextsTree;
      const scope = activeTeamScope.value;
      if (!scope) throw new Error("no team");
      return scope;
    };
    let scope = await be(asha);
    const ws = scope.workspaceId?.split("/")[1], portal = (p: typeof asha, method: string, path: string, body?: unknown) => p.call(method, `/portal/${p.account}/${path}`, body);
    const { project } = (await portal(asha, "POST", `workspaces/${ws}/projects`, { name: "Atlas" })) as { project: { id: string } };
    const goTo = async (p: typeof asha) => {
      await p.call("POST", `/accounts/${p.account}/refresh`, {});
      const { active } = (await p.call("GET", "/contexts")) as ContextsTree;
      await p.call("PUT", "/contexts/active", { ...active, project: active.project?.replace(/[^/]+$/, project.id) });
    };
    const says = async () => ((await portal(asha, "GET", `projects/${project.id}`)) as { project: { description: string; targetDate: string | null } }).project;

    // Somebody who looks after it hears that nothing says what it is for. Those who only work in it do not.
    await goTo(asha);
    for (const [p, role] of [[ben, "member"], [cal, "viewer"]] as const) { await portal(asha, "POST", `projects/${project.id}/members`, { userId: p.id, role }); await goTo(p); }
    await be(ben); await lookKick();
    expect([mayStart.value, kicked.value]).toEqual([null, null]);
    scope = await be(asha); await lookKick();
    expect(mayStart.value?.bare).toBe(true);

    // Ben is busy at the first time that would suit, so the next one is offered.
    const me = { id: asha.id, name: "Asha" }, them = [{ id: ben.id, name: "Ben" }, { id: cal.id, name: "Cal" }];
    const timesOf = (r: Awaited<ReturnType<typeof readKick>>) => { if (!r.times) throw new Error("no times"); return crewTimes({ ...r.times, now: Date.now(), me, them, minutes: 30 }).slots; };
    const first = timesOf(await readKick(scope))[0], hers = await be(ben);
    await putEvent(hers, { title: "Dentist", kind: "meeting", start: first.start, end: first.end, host: them[0], attendees: [] });
    scope = await be(asha);
    const r = await readKick(scope), slot = timesOf(r)[0];
    expect([r.people.map((m) => m.name), r.about.aim, slot.start >= first.end]).toEqual([["Ben", "Cal"], "", true]);
    const done = await kickOff(scope, r, { aim: "A new site.\nFor people who are lost on the old one.", due: "2099-02-01" }, kickEvent({ place: "Atlas", me, them, slot, aim: "A new site.", live: false }));
    expect(await says()).toMatchObject({ description: "A new site.\nFor people who are lost on the old one.", targetDate: "2099-02-01" });
    await lookKick(true);
    expect([mayStart.value, kicked.value]).toEqual([null, null]);

    // Cal may only look, and finds it all the same. Asha moves the meeting: Ben reads the new time.
    await be(cal); await lookKick();
    expect(kicked.value).toMatchObject({ kick: { by: { id: asha.id, name: "Asha" }, aim: "A new site.\nFor people who are lost on the old one.", due: "2099-02-01" }, meets: { title: "Kick-off: Atlas", start: slot.start } });
    scope = await be(asha);
    const event = (await readTeamRoom(scope, SCHEDULE, "schedule")).find((e) => e.id === done.event?.id);
    if (!event) throw new Error("no meeting");
    expect((event.value as { attendees: { id: string }[] }).attendees.map((a) => a.id)).toEqual([ben.id, cal.id]);
    await asha.call("POST", (teamRoomPath(scope, SCHEDULE, "schedule", "/ops") ?? "").replace(/^\/api\/v1/, ""), { session: "asha-moves-it", ops: [{ op: "set", id: event.id, value: { ...(event.value as object), start: slot.start + HALF, end: slot.end + HALF }, ifSeq: event.seq }] });
    const his = await be(ben); await lookKick();
    expect(kicked.value?.meets?.start).toBe(slot.start + HALF);
    gotKick(); expect(kicked.value).toBeNull();

    // Ben only works in it: the Portal refuses, and nothing has changed.
    await expect(kickOff(his, await readKick(his), { aim: "Mine", due: null }, null)).rejects.toThrow();
    expect((await says()).description).toContain("A new site.");

    // Back: the meeting that was moved stays, and the notice says so. The rest is as it was.
    scope = await be(asha);
    await undoKick(scope, done);
    expect(toasts.value.at(-1)?.text).toBe("Taken back, except the meeting in Schedule: someone has changed it since");
    expect(await says()).toMatchObject({ description: "", targetDate: null });
    expect((await readKick(scope)).kick).toBeNull();
  } finally { await t.end(); }
}, 120_000);

it.skipIf(!process.env.MINI_E2E_BINARY)("two who look after it at once: the one who was first stays, words and all, and nothing of the other's is left", async () => {
  const t = await team({ people: [{ name: "Asha", role: "admin" }, { name: "Ben", role: "admin" }], apps: [SCHEDULE], project: "Launch" });
  try {
    const asha = t.of("Asha"), ben = t.of("Ben");
    let scope = null as never as NonNullable<typeof activeTeamScope.value>;
    const be = async (p: typeof asha) => {
      as.call = p.call as Call; localStorage.clear(); resetKickForTests(); connection.value = "online"; toasts.value = [];
      apps.value = [{ id: SCHEDULE, enabled: true, scope: { kind: "local" }, manifest: { id: SCHEDULE, name: "Schedule", views: [{ id: "main", title: "Schedule", slots: ["pane"] }] } }] as never;
      contexts.value = (await p.call("GET", "/contexts")) as ContextsTree;
      if (!activeTeamScope.value) throw new Error("no team");
      scope = activeTeamScope.value;
      return scope;
    };
    await be(asha);
    const id = scope.projectId?.split("/").at(-1), portal = (p: typeof asha, method: string, path: string, body?: unknown) => p.call(method, `/portal/${p.account}/${path}`, body);
    const says = async () => { const { project: p } = (await portal(asha, "GET", `projects/${id}`)) as { project: { description: string; targetDate: string | null } }; return [p.description, p.targetDate]; };
    const meeting = (who: typeof asha) => ({ title: `${who.name}'s meeting`, kind: "meeting", start: Date.now() + 86_400_000, end: Date.now() + 86_400_000 + HALF, host: { id: who.id, name: who.name }, attendees: [] });
    const meetings = async () => (await readTeamRoom(scope, SCHEDULE, "schedule")).map((e) => (e.value as { title: string }).title);

    // Both have looked, and both press. Asha's whole kick-off lands after Ben has checked and right before his first write.
    const hers = await readKick(scope), herScope = scope;
    await be(ben);
    const his = await readKick(scope);
    let first = true;
    as.call = async (method, path, body) => {
      if (method === "PATCH" && first) { first = false; as.call = asha.call as Call; await kickOff(herScope, hers, { aim: "Asha's words", due: "2099-02-01" }, meeting(asha)); as.call = ben.call as Call; }
      return ben.call(method, path, body);
    };
    await expect(kickOff(scope, his, { aim: "Ben's words", due: null }, meeting(ben))).rejects.toThrow("A teammate changed what this project is for");
    expect(first).toBe(false);
    expect([await says(), await meetings()]).toEqual([["Asha's words", "2099-02-01"], ["Asha's meeting"]]);

    // Ben looks again, and Asha says it once more with the same words and a new meeting: it does not go under in his.
    await be(ben); const again = await readKick(scope);
    await be(asha); await kickOff(scope, await readKick(scope), { aim: "Asha's words", due: "2099-02-01" }, null);
    await be(ben);
    await expect(kickOff(scope, again, { aim: "Asha's words", due: "2099-02-01" }, meeting(ben))).rejects.toThrow("A teammate kicked it off a moment ago");
    expect([(await readKick(scope)).kick?.by.id, await meetings()]).toEqual([asha.id, ["Asha's meeting"]]);
  } finally { await t.end(); }
}, 120_000);
