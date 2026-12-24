// @vitest-environment happy-dom
// The index of discussions at the limit of a real Portal (tools/e2e/two-people.ts): it takes 2 000 lines and no more, the oldest settled
// ones make room for a new one, and somebody who was never in a discussion whose line left still finds it. Opt in with a binary:
//   MINI_E2E_BINARY=/path/to/mini pnpm --filter @mini/shell exec vitest run src/state/discussionsTidy.e2e.test.ts
import { expect, it, vi } from "vitest";
import type { ContextsTree } from "@mini/types";
import { OFF_ID } from "@mini/types/discussionTidy";
import { discussionEntryId } from "@mini/types/itemDiscussion";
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

import { readCoreRoom, writeCoreRoom } from "./coreRooms";
import { activeTeamScope, entryOf, loadIndex, offIndex, resetDiscussionsForTests } from "./itemDiscussions";
import { mark, openThread, sendWords, thread } from "./itemThread";
import { connection, contexts } from "./store";

const APP = "dev.mini.notes";
const NOT_LISTED = "This workspace cannot list more discussions. Finish and resolve some older ones first.";

it.skipIf(!process.env.MINI_E2E_BINARY)("a full index makes room with settled lines, and their discussions are still found", async () => {
  const t = await team({ people: [{ name: "Asha", role: "admin" }, "Ben", "Cal"], apps: [] });
  try {
    const place = () => { const s = activeTeamScope.value; if (!s) throw new Error("no team"); return s; };
    const onScreen = () => { const on = thread.value; if (!on) throw new Error("no discussion"); return on; };
    /** This person, with an item's discussion open. */
    const be = async (name: string, key: string) => {
      const p = t.of(name);
      as.call = p.call as Call; localStorage.clear(); resetDiscussionsForTests(); thread.value = null; connection.value = "online";
      contexts.value = (await p.call("GET", "/contexts")) as ContextsTree;
      await loadIndex(place());
      await openThread({ scope: place(), appId: APP, key, title: key });
      return onScreen();
    };
    let n = 0;
    const says = async (body: string) => sendWords(onScreen(), [], body, `tidy-e2e-${++n}`, () => {});
    const room = async () => (await readCoreRoom(place(), "items"))?.entries ?? [];
    const id = (key: string) => discussionEntryId(APP, key);

    await be("Asha", "plan");
    expect(await says("Ship on Friday.")).toEqual({ ok: true });
    // Full of open ones, up to the last line the Portal takes.
    const line = (key: string) => ({ op: "set" as const, id: id(key), value: { v: 1, app: APP, key, title: key, conversation: `c-${key}`, count: 1, lastSeq: 1, lastAt: Date.now(), lastBy: t.of("Asha").id, lastByName: "Asha" } });
    for (let from = 1; from < 2000; from += 50) await writeCoreRoom(place(), "items", "fill", Array.from({ length: Math.min(50, 2000 - from) }, (_, i) => line(`k${from + i}`)));
    expect(await room()).toHaveLength(2000);
    await expect(writeCoreRoom(place(), "items", "fill", [line("one more")])).rejects.toMatchObject({ status: 413 });

    // Nothing settled: the comment goes, and why it is not listed is said.
    await be("Ben", "budget");
    expect(await says("How much is it?")).toEqual({ ok: true, warning: `Your comment is sent, but teammates will not see this discussion listed. ${NOT_LISTED}` });
    expect(await room()).toHaveLength(2000);

    // The plan and one more are settled: the next new line and the note of what left take their places.
    await be("Asha", "plan");
    const other = entryOf({ scope: place(), appId: APP, key: "k7" })?.seq;
    await writeCoreRoom(place(), "items", "fill", [{ ...line("k7"), value: { ...line("k7").value, resolved: { by: t.of("Asha").id, byName: "Asha", at: Date.now() } }, ifSeq: other }]);
    expect(await mark(onScreen(), "resolve")).toBeNull();
    await be("Ben", "venue");
    expect(await says("Which hall?")).toEqual({ ok: true });
    const now = await room();
    expect([now.length, now.some((e) => e.id === id("plan")), now.some((e) => e.id === id("venue")), now.some((e) => e.id === OFF_ID)]).toEqual([2000, false, true, true]);
    expect(now.some((e) => e.id === id("k7"))).toBe(false);

    // Cal was never in it, and finds it. Looking puts nothing back.
    const cal = await be("Cal", "plan");
    expect([cal.messages.map((m) => m.body), entryOf(cal.item), offIndex(cal.item)]).toEqual([["Ship on Friday."], undefined, 1]);
    expect((await room()).some((e) => e.id === id("plan"))).toBe(false);
  } finally { as.call = null; await t.end(); }
}, 170_000);
