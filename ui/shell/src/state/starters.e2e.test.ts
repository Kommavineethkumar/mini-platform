// @vitest-environment happy-dom
// Starting a project with a set, with two real people: one Portal and a Mini host for each (tools/e2e/two-people.ts), and each app's
// own SDK reading what arrived. Opt in with a binary, after `pnpm build`:
//   MINI_E2E_BINARY=/path/to/mini pnpm --filter @mini/shell exec vitest run src/state/starters.e2e.test.ts
// Without it the test is skipped, so a plain `vitest run` never starts a server.
import { expect, it, vi } from "vitest";
import type { ContextsTree } from "@mini/types";
import { team, until } from "../../../../tools/e2e/two-people";
import { readRoom } from "../../../../apps/canvas/src/collab";
import { validEvent } from "../../../../apps/schedule/src/model";
import { validNote } from "../../../../apps/notes/src/collab";
import { linksByTask } from "../../../../apps/teamboard/src/linkedWork";

type Call = (method: string, path: string, body?: unknown) => Promise<unknown>;
const as = vi.hoisted(() => ({ call: null as Call | null }));
vi.mock("../api/client", async (orig) => {
  const m = await orig<typeof import("../api/client")>();
  const req = async (method: string, path: string, body?: unknown) => {
    try { return await as.call?.(method, path.replace(/^\/api\/v1/, ""), body); }
    catch (e) { const status = Number(/\b(4\d\d|5\d\d)\b/.exec(String(e))?.[1] ?? 500); throw new m.HostError(status, { code: "failed", message: String(e) } as never); }
  };
  return { ...m, req, api: { ...m.api, portal: (account: string, method: string, path: string, body?: unknown) => req(method, `/api/v1/portal/${account}/${path}`, body) } };
});

import { activeTeamScope } from "./itemDiscussions";
import { makeStarter, takeBack } from "./starterMake";
import { STARTER_SETS, dayKey, planStarter } from "./starterSets";
import { lookForOffer, readStarted, resetStartersForTests, starterOffer } from "./starters";
import { apps, connection, contexts } from "./store";
import { loadShelf, resetShelfForTests, shelfOf } from "./teamShelf";

const BOARD = "dev.mini.teamboard", NOTES = "dev.mini.notes", SCHEDULE = "dev.mini.schedule", CANVAS = "dev.mini.canvas";
const APPS = [BOARD, NOTES, SCHEDULE, CANVAS];

it.skipIf(!process.env.MINI_E2E_BINARY)("a project started by one person is there for the other, goes when nobody has worked on it, and stays where somebody has", async () => {
  const t = await team({ people: ["Asha", "Ben", { name: "Vic", role: "viewer" }], apps: APPS, project: "Launch" });
  try {
    const asha = t.of("Asha"), ben = t.of("Ben"), vic = t.of("Vic");
    /** The shell of this person: their host, and their workspaces. */
    const be = async (p: typeof asha) => {
      as.call = p.call as Call; localStorage.clear(); resetShelfForTests(); resetStartersForTests();
      connection.value = "online";
      apps.value = APPS.map((id) => ({ id, enabled: true, scope: { kind: "local" }, manifest: { id, name: id, views: [{ id: "main", title: id, slots: ["pane"] }] } })) as never;
      contexts.value = (await p.call("GET", "/contexts")) as ContextsTree;
      const scope = activeTeamScope.value;
      if (!scope) throw new Error("no team");
      return scope;
    };
    const plan = (date = dayKey(Date.now() + 40 * 864e5)) => planStarter(STARTER_SETS[0], { name: "Atlas", date, now: Date.now() }) ?? [];

    let scope = await be(vic);
    await lookForOffer();
    expect(starterOffer.value).toBeNull();
    await expect(makeStarter(scope, STARTER_SETS[0], "Atlas", plan())).rejects.toThrow(/look at this place but not add/);

    scope = await be(asha);
    expect(scope.kind).toBe("project");
    await lookForOffer();
    expect(starterOffer.value?.key).toBe(scope.key);
    const made = await makeStarter(scope, STARTER_SETS[0], "Atlas", plan());
    expect(starterOffer.value).toBeNull();

    // Ben's own apps read it as their own.
    const [notes, schedule, canvas, board] = await Promise.all([ben.mini(NOTES), ben.mini(SCHEDULE), ben.mini(CANVAS), ben.mini(BOARD)]);
    const noteRoom = await notes.collab.room<{ text: string }>("notes");
    await until("the notes", () => noteRoom.entries().length === 2);
    expect(noteRoom.entries().every((e) => validNote(e.id, e.value) === null)).toBe(true);
    const events = await schedule.collab.room("schedule");
    await until("the events", () => events.entries().length === 3);
    expect(events.entries().every((e) => validEvent(e.id, e.value) === null)).toBe(true);
    const drawing = await canvas.collab.room("canvas");
    await until("the canvas", () => drawing.entries().length === 7);
    const doc = [...readRoom(drawing as never).doc.values()] as { kind: string; x: number; w: number }[];
    expect(doc.filter((s) => s.kind === "sticky").every((s) => s.x > 0 && s.x < 248)).toBe(true);
    const links = await board.collab.room("board.work");
    await until("the links", () => links.entries().length === 9);
    const tasks = async () => ((await board.portal.request(ben.account, "GET", `projects/${t.project}/board`)) as { tasks: { id: string; title: string; due?: string }[] }).tasks;
    expect((await tasks()).map((x) => x.title)).toEqual(plan().filter((p) => p.kind === "task").map((p) => p.title));
    const byTask = linksByTask(links.entries());
    expect((await tasks()).every((x) => byTask.get(x.id)?.[0]?.title === "Atlas launch brief")).toBe(true);

    // Ben sees it was started, and by whom, and is offered nothing.
    scope = await be(ben);
    await lookForOffer();
    expect(starterOffer.value).toBeNull();
    expect(await readStarted(scope)).toMatchObject({ name: "A launch", by: { id: asha.id, name: "Asha" } });
    await loadShelf(scope);
    expect([...(shelfOf(scope)?.entries.values() ?? [])].map((e) => e.title)).toEqual(["Atlas launch brief"]);

    // Nobody has worked on it: all of it goes.
    scope = await be(asha);
    expect(await takeBack(scope, made)).toMatchObject({ taken: 14, left: [], failed: [] });
    await until("empty rooms", () => [noteRoom, events, drawing, links].every((r) => r.entries().length === 0));
    expect(await tasks()).toEqual([]);
    expect(await readStarted(scope)).toBeNull();

    // Again, and this time Ben writes in the brief, moves a task and answers on another.
    const again = await makeStarter(scope, STARTER_SETS[0], "Atlas", plan());
    await until("the notes", () => noteRoom.entries().length === 2);
    const brief = noteRoom.entries().find((e) => e.value.text.startsWith("Atlas launch brief"));
    if (!brief) throw new Error("no brief");
    await noteRoom.batch([{ op: "set", id: brief.id, value: { ...brief.value, text: `${brief.value.text}\nOnly on the web first` } }]);
    const [first, second] = await tasks();
    await board.portal.request(ben.account, "PATCH", `tasks/${first.id}`, { title: "Agree what is in" });
    await board.portal.request(ben.account, "POST", `tasks/${second.id}/comments`, { body: "I can take this" });
    const r = await takeBack(scope, again);
    expect(r).toMatchObject({ taken: 11, failed: [] });
    expect(r.left).toEqual(["Agree what is in and what is not", "Decide who does what", "Atlas launch brief"]);
    expect((await tasks()).map((x) => x.id)).toEqual([first.id, second.id]);
    await until("two links to the brief", () => links.entries().length === 2 && noteRoom.entries().length === 1);
    expect((await readStarted(scope))?.by.name).toBe("Asha");
  } finally { await t.end(); }
}, 120_000);
