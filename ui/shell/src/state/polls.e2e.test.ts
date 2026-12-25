// @vitest-environment happy-dom
// A poll for everyone, with four real people on one Portal (tools/e2e/two-people.ts): one asks, two answer, one may only look, and what a
// changed Mini writes in somebody else's name is not kept. Opt in with a binary, after `pnpm build`:
//   MINI_E2E_BINARY=/path/to/mini pnpm --filter @mini/shell exec vitest run src/state/polls.e2e.test.ts
import { expect, it, vi } from "vitest";
import type { ContextsTree } from "@mini/types";
import { team } from "../../../../tools/e2e/two-people";

/** How many open polls wait for whoever is here. */
const waiting = () => { const it = shownPolls.value; return it ? it.open.filter((c) => waitsForMe(c, it.scope)).length : 0; };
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

import { pollKey, pollPickId, pollPickValue, pollValue } from "@mini/types/teamPolls";
import { askedRoom, loadAsked, resetAskedForTests, wireAsked } from "./askedRoom";
import { writeCoreRoom } from "./coreRooms";
import { activeTeamScope } from "./itemDiscussions";
import { readNext, standsOf } from "./lookBackStore";
import { answerPoll, askPoll, closePoll, dropPoll, makeOfPoll, pollsHere, reopenPoll, resetPollsForTests, shownPolls, taskWords, waitsForMe } from "./pollsStore";
import { apps, connection, contexts } from "./store";

it.skipIf(!process.env.MINI_E2E_BINARY)("one asks, two answer, one reads, and nobody answers for another", async () => {
  const t = await team({ people: [{ name: "Asha", role: "admin" }, "Ben", "Cy", { name: "Vera", role: "viewer" }, { name: "Gia", role: "guest" }], apps: [] });
  try {
    wireAsked();
    const [asha, ben, cy, vera, gia] = ["Asha", "Ben", "Cy", "Vera", "Gia"].map((n) => t.of(n));
    const be = async (p: typeof asha) => {
      as.call = p.call as Call; localStorage.clear(); contexts.value = { active: {}, local: [], accounts: [] } as never; resetAskedForTests(); resetPollsForTests();
      connection.value = "online"; apps.value = [];
      contexts.value = (await p.call("GET", "/contexts")) as ContextsTree;
      const scope = activeTeamScope.value;
      if (!scope) throw new Error("no team");
      await loadAsked(scope);
      return scope;
    };
    const now = async (scope: Awaited<ReturnType<typeof be>>) => { await loadAsked(scope); const p = pollsHere(scope); if (!p) throw new Error("not read"); return p; };

    let scope = await be(asha);
    const key = await askPoll(scope, { text: "Which day for the review?", answers: ["Tuesday", "Thursday", ""], several: false }, "Asha", Date.now() + 3_600_000);
    expect(waiting()).toBe(1);

    scope = await be(ben);
    const [seen] = (await now(scope)).open;
    expect(seen.poll).toMatchObject({ key, byName: "Asha", by: asha.id });
    expect(waiting()).toBe(1);
    // Two quick presses end as the last one.
    const [a, b] = await Promise.all([answerPoll(scope, seen.poll, [0]), answerPoll(scope, seen.poll, [1])]);
    expect([a, b]).toEqual([null, null]);
    expect((await now(scope)).open[0].tally.picked).toEqual([[], [ben.id]]);
    expect(waiting()).toBe(0);
    // Answers in Cy's name, and a poll in Asha's: the Portal keeps neither.
    const forged = await writeCoreRoom(scope, "asked", "e2e-forged", [
      { op: "set", id: pollPickId(seen.poll, cy.id), value: pollPickValue(seen.poll, [0]) },
      { op: "set", id: pollKey("fake", asha.id), value: pollValue({ question: seen.poll.question, byName: "Asha", asked: Date.now() }) },
      { op: "del", id: key },
    ]);
    expect([forged?.applied, forged?.rejected.map((r) => r.code)]).toEqual([[], ["not_yours", "not_yours", "not_yours"]]);
    const after = await now(scope);
    expect([after.open.length, after.open[0].tally.people]).toEqual([1, 1]);
    // Not Ben's to close.
    await expect(closePoll(scope, key)).rejects.toThrow(/not here any more/);

    scope = await be(cy);
    expect(waiting()).toBe(1);
    expect(await answerPoll(scope, (await now(scope)).open[0].poll, [1])).toBeNull();

    // Vera, who only looks, and Gia, a guest, read all of it, and cannot answer or ask.
    for (const p of [vera, gia]) {
      scope = await be(p);
      const theirs = (await now(scope)).open[0];
      expect([scope.capabilities.canWrite, theirs.tally.picked, waiting()]).toEqual([false, [[], [ben.id, cy.id]], 0]);
      expect(await answerPoll(scope, theirs.poll, [0])).toBe("You can look at this workspace but not change it.");
      await expect(askPoll(scope, { text: "Mine?", answers: ["Yes", "No"], several: false }, p.name)).rejects.toThrow(/not change it/);
      expect((await now(scope)).open[0].tally.people).toBe(2);
    }

    // Cy asks and calls themself Asha: everybody reads Cy.
    scope = await be(cy);
    const cys = await askPoll(scope, { text: "Free on Friday?", answers: ["Yes", "No"], several: false }, "Asha");
    scope = await be(ben);
    await vi.waitFor(async () => expect((await now(scope)).open.find((c) => c.poll.key === cys)?.poll.byName).toBe("Cy"));
    scope = await be(cy);
    await dropPoll(scope, cys);

    // Asha closes it: what stands is what was picked. Then opens it again, takes it out and puts it back.
    scope = await be(asha);
    await closePoll(scope, key);
    let p = await now(scope);
    expect([p.open.length, p.over[0].tally.people, p.over[0].tally.lost]).toEqual([0, 2, false]);
    // Cy makes a task of what came out, on the real board. Everybody sees how it stands.
    scope = await be(cy);
    const closed = (await now(scope)).over[0];
    expect(await makeOfPoll(scope, closed, taskWords(closed), null)).toBeNull();
    scope = await be(vera);
    await readNext(scope);
    expect((await now(scope)).over[0].made?.map((m) => standsOf(m, scope))).toEqual([{ is: "open", title: "Which day for the review? Thursday" }]);
    scope = await be(asha);
    // Asha had the form up from before that: a second task of the same poll is not made.
    expect(await makeOfPoll(scope, closed, "Book Thursday", null)).toMatch(/^A teammate has made a task of this poll already: “Which day for the review\? Thursday”/);
    expect((await now(scope)).over[0].made?.length).toBe(1);
    await reopenPoll(scope, key);
    const { undo } = await dropPoll(scope, key);
    expect((await now(scope)).open).toEqual([]);
    await undo();
    p = await now(scope);
    expect(p.open[0].tally.picked).toEqual([[], [ben.id, cy.id]]);
    // The next one asked clears what nobody reads, and leaves the open poll with its answers.
    await askPoll(scope, { text: "Lunch together?", answers: ["Yes", "No"], several: false }, "Asha");
    p = await now(scope);
    expect(p.open.map((c) => c.tally.people)).toEqual([0, 2]);
    expect([...(askedRoom.value?.entries.keys() ?? [])].some((id) => id.startsWith("poll:fake"))).toBe(false);
  } finally { await t.end(); }
}, 120_000);
