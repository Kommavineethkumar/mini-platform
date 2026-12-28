// @vitest-environment happy-dom
// What a team decided, as somebody who may only view reads it from a real Portal (tools/e2e/two-people.ts): a meeting's decision that
// Schedule kept and a poll that closed, and nothing of an event only one person sees. Opt in with a binary, after `pnpm build`:
//   MINI_E2E_BINARY=/path/to/mini pnpm --filter @mini/shell exec vitest run src/state/decidedStore.e2e.test.ts
import { expect, it, vi } from "vitest";
import type { CollabScope, ContextsTree } from "@mini/types";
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

import { parsePoll } from "@mini/types/teamPolls";
import { outcomeId } from "../../../../apps/schedule/src/cameOfIt";
import { resetAskedForTests, wireAsked } from "./askedRoom";
import { readCoreRoom } from "./coreRooms";
import { decidedIn, loadDecided, resetDecidedForTests } from "./decidedStore";
import { activeTeamScope } from "./itemDiscussions";
import { answerPoll, askPoll, closePoll } from "./pollsStore";
import { apps, connection, contexts } from "./store";

it.skipIf(!process.env.MINI_E2E_BINARY)("a decision of a meeting and one of a poll are there for the whole team, a private event's is for nobody", async () => {
  const SCHEDULE = "dev.mini.schedule", HOUR = 36e5, start = Date.now() - 3 * HOUR;
  const t = await team({ people: [{ name: "Asha", role: "admin" }, "Ben", { name: "Vera", role: "viewer" }], apps: [SCHEDULE] });
  try {
    wireAsked();
    const asha = t.of("Asha"), ben = t.of("Ben"), vera = t.of("Vera");
    const be = async (p: typeof asha): Promise<CollabScope> => {
      as.call = p.call as Call; localStorage.clear(); resetAskedForTests(); resetDecidedForTests();
      connection.value = "online"; apps.value = [];
      contexts.value = (await p.call("GET", "/contexts")) as ContextsTree;
      const scope = activeTeamScope.value;
      if (!scope) throw new Error("no team");
      return scope;
    };
    // Ben's meeting, in Schedule's own rooms, and one that only he sees.
    const mini = await ben.mini(SCHEDULE), who = { id: ben.id, name: "Ben" }, event = (title: string) => ({ title, kind: "meeting", start, end: start + HOUR, host: who, attendees: [] });
    const came = (key: string, of: string, text: string) => [outcomeId(`p~${key}~${ben.id}`, start), { event: of, start, of: start, text, at: start + HOUR, name: "Ben" }] as const;
    await (await mini.collab.room<object>("schedule")).update("review", event("Design review"));
    await (await mini.collab.room<object>("schedule-private", { scope: "personal" })).update("own", event("Interview"));
    const talk = await mini.collab.room<object>("schedule-talk");
    await talk.update(...came("aaaaaaaa", "review", "We open on a Tuesday"));
    await talk.update(...came("bbbbbbbb", "me:own", "Say no"));
    // A poll that closed with one answer in front.
    let scope = await be(asha);
    const poll = await askPoll(scope, { text: "Which day for the demo?", answers: ["Monday", "Tuesday"], several: false }, "Asha");
    const asked = ((await readCoreRoom(scope, "asked"))?.entries ?? []).flatMap((e) => parsePoll(e) ?? [])[0];
    expect(await answerPoll(scope, asked, [1])).toBeNull();
    await closePoll(scope, poll);
    for (const p of [vera, asha]) {
      scope = await be(p);
      await loadDecided(scope);
      const read = decidedIn(scope);
      expect(read?.status).toBe("ready");
      expect(read?.things.map((d) => [d.from, d.text, d.about, d.who?.name])).toEqual([["poll", "Tuesday", "Which day for the demo?", "Asha"], ["meeting", "We open on a Tuesday", "Design review", "Ben"]]);
    }
  } finally { await t.end(); }
}, 90_000);
