// @vitest-environment happy-dom
// How the week went, with three real people on one Portal (tools/e2e/two-people.ts): one shares a recap of what was finished and decided,
// the others read it, and two who write at once lose nothing. Opt in with a binary, after `pnpm build`:
//   MINI_E2E_BINARY=/path/to/mini pnpm --filter @mini/shell exec vitest run src/state/weekRecap.e2e.test.ts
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

import { discussionEntryId } from "@mini/types/itemDiscussion";
import { parsePoll } from "@mini/types/teamPolls";
import { wireAsked } from "./askedRoom";
import { readCoreRoom, writeCoreRoom } from "./coreRooms";
import { answerPoll, askPoll, closePoll } from "./pollsStore";
import { keepGoal, lookGoals, resetGoalsForTests } from "./goalsStore";
import { activeTeamScope } from "./itemDiscussions";
import { apps, connection, contexts } from "./store";
import { weekKey } from "./weekRecap";
import { dropRecap, gotRecap, newRecap, readWeek, resetWeekForTests, shareRecap, undoRecap } from "./weekRecapStore";

it.skipIf(!process.env.MINI_E2E_BINARY)("one shares how the week went, the others read it, and two who write at once lose nothing", async () => {
  const t = await team({ people: [{ name: "Asha", role: "admin" }, "Ben", { name: "Vera", role: "viewer" }], apps: ["dev.mini.teamboard"] });
  try {
    wireAsked();
    const asha = t.of("Asha"), ben = t.of("Ben"), vera = t.of("Vera"), WEEK = weekKey(Date.now());
    const be = async (p: typeof asha) => {
      as.call = p.call as Call; localStorage.clear(); resetGoalsForTests(); resetWeekForTests();
      connection.value = "online"; apps.value = [];
      contexts.value = (await p.call("GET", "/contexts")) as ContextsTree;
      const scope = activeTeamScope.value;
      if (!scope) throw new Error("no team");
      return scope;
    };

    // The week's work, on the real board: one task finished, one open, a goal over both, and something decided.
    let scope = await be(asha);
    const at = `/portal/${asha.account}/workspaces/${scope.workspaceId?.split("/")[1]}`;
    const make = async (title: string) => ((await asha.call("POST", `${at}/tasks`, { title })) as { task: { id: string } }).task.id;
    const tasks = [await make("Write the copy"), await make("Take the pictures")];
    const { board } = (await asha.call("GET", `${at}/board`)) as { board: { columns: { id: string }[] } };
    await asha.call("PATCH", `/portal/${asha.account}/tasks/${tasks[0]}`, { column: board.columns.at(-1)?.id });
    await keepGoal(scope, { title: "Open the beta", tasks, milestones: [], shelf: [] }, null);
    const me = { by: scope.self?.id, byName: "Asha" }, now = Date.now(), id = discussionEntryId("dev.mini.notes", "n1");
    await writeCoreRoom(scope, "items", "e2e-week", [{ op: "set", id, value: { v: 1, app: "dev.mini.notes", key: "n1", title: "Pricing", conversation: "c1", count: 1, lastSeq: 1, lastAt: now, lastBy: me.by, lastByName: "Asha", decided: [{ id: "m1", seq: 1, text: "Yearly plans only", at: now, ...me }] } }]);
    // A poll that closed with one answer in front.
    const poll = await askPoll(scope, { text: "Which day for the demo?", answers: ["Monday", "Tuesday"], several: false }, "Asha");
    const asked = ((await readCoreRoom(scope, "asked"))?.entries ?? []).flatMap((e) => parsePoll(e) ?? [])[0];
    expect(await answerPoll(scope, asked, [1])).toBeNull();
    await closePoll(scope, poll);

    let read = await readWeek(scope);
    const lines = read.offer(WEEK);
    expect(read.missing).toEqual([]);
    expect(lines).toEqual({ goals: ["Open the beta: 1 of 2 done"], done: ["Write the copy"], decided: ["Pricing: Yearly plans only", "Poll: Which day for the demo? Tuesday"], open: ["1 open task on the board"] });
    const shared = await shareRecap(scope, WEEK, { words: "A good week", lines }, null);
    await lookGoals(true);
    expect(newRecap.value).toBeNull();

    // Ben reads it on Home, until he has.
    scope = await be(ben);
    await lookGoals();
    expect(newRecap.value?.recap).toMatchObject({ by: "Asha", words: "A good week", lines });
    gotRecap();
    expect(newRecap.value).toBeNull();
    // Had he shared one at the same time, hers stands and he is told.
    await expect(shareRecap(scope, WEEK, { words: "Mine", lines }, null)).rejects.toThrow(/A teammate shared a recap of this week/);
    const hers = (await readWeek(scope)).recaps[0];
    await shareRecap(scope, WEEK, { words: "A good week, and quiet", lines: hers.lines }, hers);

    // Asha's Undo comes too late to take that back; it is news to her.
    scope = await be(asha);
    await undoRecap(scope, shared);
    await lookGoals(true);
    expect(newRecap.value?.recap).toMatchObject({ by: "Ben", words: "A good week, and quiet" });
    read = await readWeek(scope);
    await undoRecap(scope, await dropRecap(scope, read.recaps[0]));
    expect((await readWeek(scope)).recaps[0].words).toBe("A good week, and quiet");

    // Somebody who may only look reads the same, and cannot change it.
    scope = await be(vera);
    await lookGoals();
    expect(newRecap.value?.recap.words).toBe("A good week, and quiet");
    await expect(dropRecap(scope, (await readWeek(scope)).recaps[0])).rejects.toThrow(/not change it/);
  } finally { await t.end(); }
}, 120_000);
