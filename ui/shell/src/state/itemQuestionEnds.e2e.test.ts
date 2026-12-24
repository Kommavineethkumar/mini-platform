// @vitest-environment happy-dom
// A question that closes by itself, with real people on one Portal (tools/e2e/two-people.ts): Asha asks with an end, Ben answers in
// time, and Cal, who comes too late, finds it closed; what is written to the room after the end does not count for anyone. Opt in:
//   MINI_E2E_BINARY=/path/to/mini pnpm --filter @mini/shell exec vitest run src/state/itemQuestionEnds.e2e.test.ts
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

import { activeTeamScope, loadIndex, resetDiscussionsForTests } from "./itemDiscussions";
import { ask, endedFor, followPicks, moveEnd, pick, picks, resetQuestionsForTests, sawEnd, waitingFor } from "./itemQuestions";
import { tallyOf } from "./itemQuestionLogic";
import { openThread, thread } from "./itemThread";
import { connection, contexts } from "./store";

it.skipIf(!process.env.MINI_E2E_BINARY)("closes on time for everyone, and an answer after that does not count", async () => {
  const t = await team({ people: [{ name: "Asha", role: "admin" }, "Ben", "Cal"], apps: [] });
  try {
    const asha = t.of("Asha"), ben = t.of("Ben"), cal = t.of("Cal");
    let unfollow = (): void => {};
    /** This person, with the note's discussion open. */
    const be = async (p: typeof asha) => {
      as.call = p.call as Call; localStorage.clear(); resetDiscussionsForTests(); resetQuestionsForTests(); thread.value = null; connection.value = "online";
      contexts.value = (await p.call("GET", "/contexts")) as ContextsTree;
      const scope = activeTeamScope.value;
      if (!scope) throw new Error("no team");
      await loadIndex(scope);
      await openThread({ scope, appId: "dev.mini.notes", key: "plan", title: "Spring plan" });
      unfollow(); unfollow = followPicks(scope);
      await vi.waitFor(() => expect(picks.value?.status).toBe("ready"), 10_000);
      const now = thread.value;
      if (!now) throw new Error("no discussion");
      return now;
    };
    const q = { text: "Which day?", answers: ["Thursday", "Friday"], several: false }, until = Date.now() + 9000;
    expect(await ask(await be(asha), { ...q, people: [] }, q, until)).toMatchObject({ ok: true });
    const his = await be(ben), [w] = waitingFor(his, Date.now()), stands = () => tallyOf(w.m, w.q, picks.value?.entries.values() ?? [], Date.now());
    expect(stands()).toMatchObject({ open: true, until });
    expect(await pick(his, w.m, [1])).toBeNull();
    const cals = await be(cal);
    expect(waitingFor(cals, Date.now())).toHaveLength(1);
    // The Portal and this test share one clock.
    await new Promise((r) => setTimeout(r, until - Date.now() + 50));
    expect([waitingFor(cals, Date.now()), stands()]).toEqual([[], expect.objectContaining({ open: false, people: 1, picked: [[], [ben.id]] })]);
    // A Mini that knows nothing of the end writes all the same.
    expect(await pick(cals, w.m, [0])).toBeNull();
    for (const p of [asha, ben, cal]) { await be(p); expect(stands(), p.name).toMatchObject({ open: false, people: 1, picked: [[], [ben.id]], lost: false }); }
    // Only whoever asked is told, and not again once they have been there.
    for (const [p, n] of [[ben, 0], [asha, 1]] as const) expect(endedFor(await be(p), Date.now()), p.name).toHaveLength(n);
    const hers = await be(asha), [mine] = endedFor(hers, Date.now());
    sawEnd(hers, mine.m, mine.q);
    await vi.waitFor(() => expect(endedFor(hers, Date.now())).toEqual([]), 5000);
    expect(endedFor(await be(asha), Date.now())).toEqual([]);
    expect(stands()).toMatchObject({ open: false, people: 1, picked: [[], [ben.id]] });
    // Open again until later: Ben's answer still counts, and what Cal picked too late does not start to.
    const later = Date.now() + 3_600_000;
    expect(await moveEnd(await be(asha), w.m, w.q, later)).toBeNull();
    const again = await be(cal);
    expect(stands()).toMatchObject({ open: true, until: later, people: 1, picked: [[], [ben.id]] });
    expect(await pick(again, w.m, [0])).toBeNull();
    await be(ben);
    expect(stands()).toMatchObject({ people: 2, picked: [[cal.id], [ben.id]] });
  } finally { as.call = null; await t.end(); }
}, 120_000);
