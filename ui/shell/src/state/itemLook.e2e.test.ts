// @vitest-environment happy-dom
// "Ask for a look", with real people on one Portal (tools/e2e/two-people.ts): Asha asks Ben and Cal whether a note looks good, Ben says
// it needs changes and then that it does, and Asha reads who has not looked. Opt in with a binary:
//   MINI_E2E_BINARY=/path/to/mini pnpm --filter @mini/shell exec vitest run src/state/itemLook.e2e.test.ts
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
import { lookWords } from "./itemLook";
import { askForLook, followPicks, lookOn, pick, picks, resetQuestionsForTests, waitingFor } from "./itemQuestions";
import { openThread, thread } from "./itemThread";
import { connection, contexts } from "./store";

it.skipIf(!process.env.MINI_E2E_BINARY)("two people are asked for a look, one answers, and everyone reads who has not", async () => {
  const t = await team({ people: [{ name: "Asha", role: "admin" }, "Ben", "Cal"], apps: [] });
  try {
    const asha = t.of("Asha"), ben = t.of("Ben"), cal = t.of("Cal");
    const names: Record<string, string> = { [`user:${asha.id}`]: "Asha", [`user:${ben.id}`]: "Ben", [`user:${cal.id}`]: "Cal" };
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
    const reads = (p: typeof asha) => { const on = thread.value && lookOn(thread.value, Date.now()); return on && lookWords(on.look, p.id, (a) => names[a] ?? a); };

    const people = [ben, cal].map((p) => ({ address: `user:${p.id}` as const, name: p.name }));
    expect(await askForLook(await be(asha), people, "The dates most of all.")).toMatchObject({ ok: true });
    await be(asha);
    expect(reads(asha)).toBe("Waiting for Ben and Cal.");

    // It waits for Ben first, who may change what he said.
    let his = await be(ben);
    const [w] = waitingFor(his, Date.now());
    expect([w.q.text, w.q.answers]).toEqual([`@{user:${ben.id}} @{user:${cal.id}} Does this look good? The dates most of all.`, ["Looks good", "Needs changes"]]);
    expect(await pick(his, w.m, [1])).toBeNull();
    await be(asha);
    expect(reads(asha)).toBe("Ben asks for changes. Waiting for Cal.");
    his = await be(ben);
    expect([await pick(his, w.m, [0]), waitingFor(his, Date.now()), reads(ben)]).toEqual([null, [], "Looks good to you. Waiting for Cal."]);

    // Asked again, the first one is closed, and only the new one waits for Cal.
    const hers = await be(asha), before = lookOn(hers, Date.now());
    if (!before) throw new Error("no look");
    expect(await askForLook(hers, people.slice(1), "", before)).toMatchObject({ ok: true });
    await vi.waitFor(() => expect([...(picks.value?.entries.values() ?? [])].some((x) => x.kind === "ask" && x.message === before.m.id && x.closed !== undefined)).toBe(true), 10_000);
    await vi.waitFor(async () => expect(waitingFor(await be(cal), Date.now()).map((x) => x.q.text)).toEqual([`@{user:${cal.id}} Does this look good?`]), 10_000);
    expect(reads(cal)).toBe("Waiting for you.");
  } finally { as.call = null; await t.end(); }
}, 120_000);
