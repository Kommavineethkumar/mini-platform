// @vitest-environment happy-dom
// The story so far with two real people on one Portal (tools/e2e/two-people.ts): Asha works in a project, Ben joins and reads what
// happened before he came. Opt in with a binary, after `pnpm build`:
//   MINI_E2E_BINARY=/path/to/mini pnpm --filter @mini/shell exec vitest run src/state/storySoFar.e2e.test.ts
import { expect, it, vi } from "vitest";
import type { ContextsTree } from "@mini/types";
import { team } from "../../../../tools/e2e/two-people";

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

import { req } from "../api/client";
import { teamRoomPath } from "./coreRooms";
import { activeTeamScope } from "./itemDiscussions";
import { dayKey } from "./starterSets";
import { connection, contexts } from "./store";
import { readStory } from "./storySoFarStore";

const APPS = ["dev.mini.teamboard", "dev.mini.notes", "dev.mini.schedule"];

it.skipIf(!process.env.MINI_E2E_BINARY)("someone who joins halfway reads what was finished, written and held, and what is next", async () => {
  const t = await team({ people: [{ name: "Asha", role: "admin" }, "Ben"], apps: APPS, project: "Launch" });
  try {
    const asha = t.of("Asha"), ben = t.of("Ben"), now = Date.now(), HOUR = 36e5, DAY = 24 * HOUR;
    const be = async (p: typeof asha) => {
      as.call = p.call as Call; connection.value = "online";
      contexts.value = (await p.call("GET", "/contexts")) as ContextsTree;
      const scope = activeTeamScope.value;
      if (!scope) throw new Error("no team");
      return scope;
    };
    const goTo = async (p: typeof asha, project: string) => {
      await p.call("POST", `/accounts/${p.account}/refresh`, {});
      const { active } = (await p.call("GET", "/contexts")) as ContextsTree;
      await p.call("PUT", "/contexts/active", { ...active, project: active.project?.replace(/[^/]+$/, project) });
    };
    let scope = await be(asha);
    const ws = scope.workspaceId?.split("/")[1], me = `/portal/${asha.account}`;
    const { project } = (await asha.call("POST", `${me}/workspaces/${ws}/projects`, { name: "Atlas" })) as { project: { id: string } }, at = `${me}/projects/${project.id}`;
    await goTo(asha, project.id);
    scope = await be(asha);

    const task = async (body: object) => ((await asha.call("POST", `${at}/tasks`, body)) as { task: { id: string } }).task.id;
    const booked = await task({ title: "Book the room" });
    await task({ title: "Send invites", due: dayKey(now + 2 * DAY) });
    const { board } = (await asha.call("GET", `${at}/board`)) as { board: { columns: { id: string }[] } };
    await asha.call("PATCH", `${me}/tasks/${booked}`, { column: board.columns.at(-1)?.id });
    const stone = async (title: string, more: object) => ((await asha.call("POST", `${at}/milestones`, { title, ...more })) as { milestone: { id: string } }).milestone.id;
    await stone("Go live", { dueDate: dayKey(now + 60 * DAY) });
    await asha.call("PATCH", `${me}/milestones/${await stone("Plan agreed", {})}`, { status: "closed" });
    await asha.call("POST", `${at}/updates`, { title: "On our way", body: "The room is booked.", health: "on_track" });
    const put = async (app: string, room: string, id: string, value: unknown) => { const path = teamRoomPath(scope, app, room, "/ops"); if (!path) throw new Error("no room"); await req("POST", path, { session: "s", ops: [{ op: "set", id, value }] }); };
    const who = { id: asha.id, name: "Asha" };
    await put("dev.mini.notes", "notes", "n_1", { id: "n_1", text: "# Brief\nWhy we do this", pinned: false, createdAt: now - 9 * DAY, updatedAt: now - 9 * DAY });
    const meets = { title: "Kickoff", kind: "meeting", host: who, attendees: [who] };
    await put("dev.mini.schedule", "schedule", "ev_1", { ...meets, start: now - 8 * DAY, end: now - 8 * DAY + HOUR });
    await put("dev.mini.schedule", "schedule", "ev_2", { ...meets, title: "Review", start: now + DAY, end: now + DAY + HOUR });

    // Ben was not there for any of it.
    await asha.call("POST", `${at}/members`, { userId: ben.id, role: "viewer" });
    await goTo(ben, project.id);
    scope = await be(ben);
    const { story, missing } = await readStory(scope);
    expect(missing).toEqual([]);
    expect(story).toMatchObject({ done: 1, open: 1, stands: { title: "On our way", health: "on_track", by: "Asha" } });
    expect(story.next.map((n) => n.title)).toEqual(["Review", "Send invites", "Go live"]);
    const told = story.weeks.flatMap((w) => w.moments.map((m) => `${m.kind}: ${m.title}`));
    expect(told.slice(0, 2).sort()).toEqual(["milestone: Plan agreed", "task: Book the room"]);
    expect(told.slice(2)).toEqual(["meeting: Kickoff", "note: Brief"]);
    expect(story.weeks.at(-1)?.moments.at(-1)?.sub).toBe("Last written by Asha");
  } finally { await t.end(); }
}, 120_000);
