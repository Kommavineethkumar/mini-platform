// @vitest-environment happy-dom
// A team's day from one app to the next, with three real people on one Portal (tools/e2e/two-people.ts): a meeting decides something and
// leaves a next step, its task is handed over and finished, a decision goes on the Board, the goal moves, and the recap of the week says all
// of it to the others. Opt in with a binary, after `pnpm build`:
//   MINI_E2E_BINARY=/path/to/mini pnpm --filter @mini/shell exec vitest run src/state/teamDay.e2e.test.ts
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

import { outcomeId, stepId, taskId } from "../../../../apps/schedule/src/cameOfIt";
import { TALK_ROOM } from "../../../../apps/schedule/src/talk";
import { decidedWords } from "../../../../apps/notes/src/board/decided";
import { DECISION_LABEL } from "../../../../apps/teamboard/src/decisions";
import { teamRoomPath } from "./coreRooms";
import { keepGoal, lookGoals, resetGoalsForTests } from "./goalsStore";
import { workOf } from "./handWork";
import { handWork, readWork } from "./handWorkDo";
import { handed, lookHanded, resetHandForTests } from "./handWorkStore";
import { activeTeamScope } from "./itemDiscussions";
import { STARTER_APPS } from "./starterApps";
import { apps, connection, contexts } from "./store";
import { weekKey } from "./weekRecap";
import { newRecap, readWeek, resetWeekForTests, shareRecap } from "./weekRecapStore";

it.skipIf(!process.env.MINI_E2E_BINARY)("a meeting's decision and its next step, handed over and finished, count toward the goal and are in the recap", async () => {
  const t = await team({ people: [{ name: "Asha", role: "admin" }, "Ben", "Cal"], apps: [STARTER_APPS.event.id, STARTER_APPS.task.id] });
  try {
    const asha = t.of("Asha"), ben = t.of("Ben"), cal = t.of("Cal"), WEEK = weekKey(Date.now()), now = Date.now(), who = (p: typeof asha, name: string) => ({ id: p.id, name });
    const be = async (p: typeof asha) => {
      as.call = p.call as Call; localStorage.clear(); resetGoalsForTests(); resetWeekForTests(); resetHandForTests();
      connection.value = "online"; apps.value = [];
      contexts.value = (await p.call("GET", "/contexts")) as ContextsTree;
      const scope = activeTeamScope.value;
      if (!scope) throw new Error("no team");
      return scope;
    };

    // The meeting: Asha writes down what it decided, and that Ben finds a venue. Schedule makes the task of it.
    let scope = await be(asha);
    const at = `/portal/${asha.account}/workspaces/${scope.workspaceId?.split("/")[1]}`, start = now - 60 * 60_000, place = { event: "standup-1", start, of: start }, by = { at: now, name: "Asha" };
    const say = async (room: string, ops: unknown[]) => {
      const r = (await asha.call("POST", String(teamRoomPath(scope, STARTER_APPS.event.id, room, "/ops")).replace(/^\/api\/v1/, ""), { session: "e2e-day", ops })) as { rejected?: unknown[] };
      expect(r.rejected ?? []).toEqual([]);
    };
    const make = async (task: object) => ((await asha.call("POST", `${at}/tasks`, task)) as { task: { id: string } }).task.id;
    await say("schedule", [{ op: "set", id: "standup-1", value: { title: "Launch meeting", kind: "meeting", start, end: now, host: who(asha, "Asha"), attendees: [who(ben, "Ben")] } }]);
    const step = stepId("step-0001", asha.id), venue = await make({ title: "Find a venue", assignee: `user:${ben.id}` });
    await say(TALK_ROOM, [
      { op: "set", id: outcomeId(`p~point-001~${asha.id}`, start), value: { ...place, ...by, text: "We open on a Tuesday" } },
      { op: "set", id: step, value: { ...place, ...by, text: "Find a venue", who: who(ben, "Ben") } },
      { op: "set", id: taskId(step), value: { state: "made", name: "Asha", task: venue } },
    ]);
    // Notes sends a decision to the Board, with its own mark and when it was decided; another is still a question there.
    const today = new Date(now).toLocaleDateString("en-CA");
    await make({ title: "Yearly plans only", labels: [DECISION_LABEL], notes: decidedWords(today, null, today) });
    await make({ title: "Which name?", labels: [DECISION_LABEL] });
    await keepGoal(scope, { title: "Open the beta", tasks: [venue], milestones: [], shelf: [] }, null);

    // Ben hands it to Cal, who finds it on Home and finishes it on the Board.
    scope = await be(ben);
    const pieces = workOf(ben.id, { board: (await readWork(scope)).board, talks: [], topics: [] }, (d) => d);
    expect(pieces.map((p) => p.title)).toEqual(["Find a venue"]);
    expect((await handWork(scope, who(ben, "Ben"), who(cal, "Cal"), pieces, "Two places wrote back.")).stayed).toEqual([]);
    scope = await be(cal);
    await lookHanded();
    expect(handed.value?.overs).toMatchObject([{ by: { name: "Ben" }, words: "Two places wrote back.", tasks: [{ id: venue, title: "Find a venue" }] }]);
    const { board } = (await cal.call("GET", `${at.replace(asha.account, cal.account)}/board`)) as { board: { columns: { id: string }[] } };
    await cal.call("PATCH", `/portal/${cal.account}/tasks/${venue}`, { column: board.columns.at(-1)?.id });

    // Cal shares how the week went: the goal moved, what was done and decided is there once, and only the question is still open.
    const read = await readWeek(scope), lines = read.offer(WEEK);
    expect(read.missing).toEqual([]);
    expect(lines).toMatchObject({ goals: ["Open the beta: done"], done: ["Find a venue"], open: ["1 open task on the board"] });
    expect([...lines.decided].sort()).toEqual(["Launch meeting: We open on a Tuesday", "Yearly plans only"]);
    await shareRecap(scope, WEEK, { words: "We have a place", lines }, null);
    await be(asha);
    await lookGoals();
    expect(newRecap.value?.recap).toMatchObject({ by: "Cal", words: "We have a place", lines });
  } finally { await t.end(); }
}, 120_000);
