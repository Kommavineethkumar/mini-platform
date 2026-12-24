// @vitest-environment happy-dom
// A look back, with four real people on one Portal (tools/e2e/two-people.ts): one starts it, three write, one may only look, a note
// becomes a task on the real board, and what a changed Mini writes in somebody else's name counts for nothing. Opt in with a binary:
//   MINI_E2E_BINARY=/path/to/mini pnpm --filter @mini/shell exec vitest run src/state/lookBacks.e2e.test.ts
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

import { noteKey, noteValue, tooKey, tooValue } from "@mini/types/lookBacks";
import { loadAsked, resetAskedForTests, wireAsked } from "./askedRoom";
import { writeCoreRoom } from "./coreRooms";
import { activeTeamScope } from "./itemDiscussions";
import { taskPeople } from "./itemTask";
import { changeNote, closeLook, dropLook, dropNote, looksHere, makeNext, newDraft, nextWork, pressToo, readNext, reopenLook, resetLooksForTests, shareNotes, sinceLast, standsOf, startLook, waitsForWords } from "./lookBackStore";
import { placePath } from "./starters";
import { apps, connection, contexts } from "./store";

it.skipIf(!process.env.MINI_E2E_BINARY)("one starts it, three write, one reads, and a next step is done on the board", async () => {
  const t = await team({ people: [{ name: "Asha", role: "admin" }, "Ben", "Cy", { name: "Vera", role: "viewer" }, { name: "Gia", role: "guest" }], apps: [] });
  try {
    wireAsked();
    const [asha, ben, cy, vera, gia] = ["Asha", "Ben", "Cy", "Vera", "Gia"].map((n) => t.of(n));
    const be = async (p: typeof asha) => {
      as.call = p.call as Call; localStorage.clear(); contexts.value = { active: {}, local: [], accounts: [] } as never; resetAskedForTests(); resetLooksForTests();
      connection.value = "online"; apps.value = [];
      contexts.value = (await p.call("GET", "/contexts")) as ContextsTree;
      const scope = activeTeamScope.value;
      if (!scope) throw new Error("no team");
      await loadAsked(scope);
      return scope;
    };
    const now = async (scope: Awaited<ReturnType<typeof be>>) => { await loadAsked(scope); const l = looksHere(scope); if (!l) throw new Error("not read"); return l; };
    const wrote = (well: string, hard = "", change = "") => ({ ...newDraft(), text: { well, hard, change } });

    let scope = await be(asha);
    const id = await startLook(scope, "The spring launch", "Asha", Date.now() + 3_600_000);
    const mine = wrote("- We shipped on time\n- Nobody worked late", "", "Agree on who reviews");
    await shareNotes(scope, id, mine, "Asha");
    // The same words sent once more, after an answer that was lost, are the same notes.
    await shareNotes(scope, id, mine, "Asha");
    expect((await now(scope)).open[0].notes.map((n) => [n.part, n.text])).toEqual([["well", "We shipped on time"], ["well", "Nobody worked late"], ["change", "Agree on who reviews"]]);

    scope = await be(ben);
    let l = (await now(scope)).open[0];
    expect([l.look.byName, l.look.by, waitsForWords(l, scope)]).toEqual(["Asha", asha.id, true]);
    await shareNotes(scope, id, wrote("", "The deadline came late"), "Asha");
    const reviews = l.notes[2], shipped = l.notes[0];
    // Quick presses end as the last ones.
    expect(await Promise.all([pressToo(scope, id, reviews.ref), pressToo(scope, id, shipped.ref), pressToo(scope, id, shipped.ref)])).toEqual([null, null, null]);
    const forged = await writeCoreRoom(scope, "asked", "e2e-forged", [
      { op: "set", id: noteKey(id, cy.id, "x"), value: noteValue({ part: "hard", text: "Forged", byName: "Cy", asked: Date.now() }) },
      { op: "set", id: tooKey(id, cy.id), value: tooValue([reviews.ref]) },
      { op: "del", id: reviews.key },
    ]);
    expect([forged?.applied, forged?.rejected.map((r) => r.code)]).toEqual([[], ["not_yours", "not_yours", "not_yours"]]);
    l = (await now(scope)).open[0];
    expect([l.notes.length, l.notes[2].too, l.notes[0].too, l.people.length]).toEqual([4, [ben.id], [], 2]);
    // Ben signed as Asha: everybody reads Ben.
    await vi.waitFor(async () => expect((await now(scope)).open[0].notes.map((n) => n.byName)).toEqual(["Asha", "Asha", "Asha", "Ben"]));
    await expect(closeLook(scope, id)).rejects.toThrow(/not here any more/);
    await expect(changeNote(scope, id, reviews, "Mine now")).rejects.toThrow(/not here any more/);

    // Cy makes a task of it for Ben, on the real board.
    scope = await be(cy);
    l = (await now(scope)).open[0];
    const before = l;
    const who = (await taskPeople(scope)).find((p) => p.id === ben.id) ?? null;
    expect(await makeNext(scope, l, l.notes[2], "Agree on who reviews", who)).toBeNull();
    await readNext(scope);
    l = (await now(scope)).open[0];
    expect([l.next.length, l.next[0].ref, standsOf(l.next[0], scope)]).toEqual([1, reviews.ref, { is: "open", title: "Agree on who reviews" }]);
    const board = (await cy.call("GET", `/portal/${scope.account}/${placePath(scope)}/board`)) as { board?: { columns: { id: string }[] }; tasks: { id: string; notes?: string }[] };
    expect(board.tasks.find((x) => x.id === l.next[0].task)).toBeTruthy();
    // Ben had the form up for the same note from before that: he hears of hers instead of making it twice.
    scope = await be(ben);
    expect(await makeNext(scope, before, before.notes[2], "Choose who reviews", null)).toMatch(/^A teammate has just made a task of this: “Agree on who reviews”/);
    expect((await now(scope)).open[0].next.length).toBe(1);

    // Vera, who only looks, and Gia, a guest, read all of it, and can write nothing.
    for (const p of [vera, gia]) {
      scope = await be(p);
      l = (await now(scope)).open[0];
      expect([scope.capabilities.canWrite, l.notes.length, l.notes[2].too, waitsForWords(l, scope)]).toEqual([false, 4, [ben.id], false]);
      await expect(shareNotes(scope, id, wrote("Mine"), p.name)).rejects.toThrow(/not change it/);
      expect(await pressToo(scope, id, reviews.ref)).toBe("You can look at this workspace but not change it.");
      await expect(startLook(scope, "Mine", p.name)).rejects.toThrow(/not change it/);
      expect((await now(scope)).open[0].notes.length).toBe(4);
    }

    // Asha puts it in other words: "Me too" was said of the old ones. A note taken out comes back whole.
    scope = await be(asha);
    l = (await now(scope)).open[0];
    await changeNote(scope, id, l.notes[2], "Name the reviewer first");
    const { undo } = await dropNote(scope, (await now(scope)).open[0].notes[0]);
    expect((await now(scope)).open[0].notes.length).toBe(3);
    await undo();
    l = (await now(scope)).open[0];
    expect(l.notes.map((n) => [n.text, n.too.length])).toEqual([["We shipped on time", 0], ["Nobody worked late", 0], ["Name the reviewer first", 0], ["The deadline came late", 0]]);
    await closeLook(scope, id);
    await expect(shareNotes(scope, id, wrote("Late"), "Asha")).rejects.toThrow(/closed/);
    await reopenLook(scope, id);
    const back = await dropLook(scope, id);
    expect((await now(scope)).open).toEqual([]);
    await back.undo();
    expect((await now(scope)).open[0].notes.length).toBe(4);
    await closeLook(scope, id);

    // The next one says how the last one's step stands, once it is done on the board.
    await startLook(scope, "The summer launch", "Asha");
    const task = l.next[0].task, end = board.board?.columns.at(-1)?.id;
    await asha.call("PATCH", `/portal/${scope.account}/tasks/${task}`, { column: end });
    nextWork.value = null; await readNext(scope);
    const all = await now(scope), last = sinceLast(all, all.open[0], scope);
    expect([all.open[0].look.about, last?.l.look.about, last?.done, last?.total]).toEqual(["The summer launch", "The spring launch", 1, 1]);
  } finally { await t.end(); }
}, 120_000);
