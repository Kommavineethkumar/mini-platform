// A page watched together by two people on a real Portal: one set it up, the other asks to be told, one computer looks, both hear of the
// change, two edits at once are not mixed up, and a viewer sees it all and changes nothing.
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { Mini } from "@mini/sdk";
import { team, until } from "../../../tools/e2e/two-people";

const APP = "dev.mini.browser", BOARD = "dev.mini.teamboard";
const OPEN = "The harbour gate is open to every boat this week", SHUT = "The harbour gate stays shut until the repairs are finished";
const site = { text: OPEN, looks: 0 };
const page = (text: string) => `<title>Tide tables</title><h1>Harbour office</h1><p>${text}</p><p>The office answers letters on working days and by telephone in the morning, and boats that are longer than the quay have to call before they come in.</p>`;

describe.skipIf(!process.env.MINI_E2E_BINARY)("two people and one watched page", () => {
  let t: Awaited<ReturnType<typeof team>>;
  beforeAll(async () => { t = await team({ people: ["Asha", "Ben", { name: "Vic", role: "viewer" }], apps: [APP, BOARD] }); }, 180_000);
  afterAll(async () => { await t?.end(); });

  async function store(name: string) {
    const mini: Mini = await t.of(name).mini(APP);
    vi.resetModules();
    vi.doMock("./mini", async (orig) => ({ ...(await orig<typeof import("./mini")>()), mini, standalone: false, ready: () => mini.ready() }));
    // This file runs the round itself, with a page of its own: the real one, which a save sets off, is teamWatches.inMini.test.ts.
    const call = mini.call.bind(mini);
    vi.spyOn(mini, "call").mockImplementation(((action: string, input?: unknown) => (action === "browser.team.watch.run.v1" ? Promise.resolve({}) : call(action, input))) as never);
    const pages = await import("./teamPages"), w = await import("./teamWatches"), run = await import("./teamWatchRun"), looker = await import("./teamWatchLook");
    pages.startTeamPages();
    const stop = w.startTeamWatches();
    await until(`${name}'s watches`, () => (w.teamWatchesStatus.value === "ready" ? true : undefined), 20_000);
    const notices: string[] = [];
    // The worker's round, over this person's own client: the Portal's route for the room is the real one.
    const ctx = {
      context: mini.context as never,
      // In quiet hours the round waits: this test must pass at night too.
      settings: { updatesQuiet: false },
      // biome-ignore lint/suspicious/noExplicitAny: what the host answers
      cap: async (cap: string, op: string, args?: Record<string, unknown>): Promise<any> => {
        if (cap === "notify") { notices.push(String(args?.text)); return {}; }
        // The web is the only thing here that is not real: a page whose words the test sets.
        if (cap === "net.fetch") { site.looks++; return { status: 200, headers: { "content-type": "text/html" }, url: args?.url, body: page(site.text) }; }
        return mini.cap(cap, op, args);
      },
      invoke: (action: string, input?: unknown) => mini.call(action, input),
    };
    const round = (only?: string) => run.runTeamWatches(ctx, looker.teamLooker(ctx, only !== undefined), only);
    return { ...w, mini, round, notices, stop };
  }

  it("serves both with one look, and tells each of them once", async () => {
    const asha = await store("Asha"), ben = await store("Ben"), vic = await store("Vic");
    asha.askTeamWatch({ url: "https://tides.example/tables?access_token=abc", title: "Tide tables" });
    const ask = asha.teamWatchAsk.value;
    if (!ask) throw new Error("nothing to watch");
    expect(await asha.saveTeamWatch(ask.offer, { title: ask.offer.title, ask: "", every: 60, board: true })).toBeNull();
    const row = await until("the watch at Ben's", () => ben.teamWatches.value[0], 20_000);
    expect(row).toMatchObject({ url: "https://tides.example/tables", told: false, mine: false, others: [{ name: "Asha" }] });
    expect(await ben.followTeamWatch(row.id, true)).toBeNull();
    await until("Ben among those told, at Asha's", () => (asha.teamWatches.value[0]?.others[0]?.name === "Ben" ? true : undefined), 20_000);

    await Promise.all([asha.round(), ben.round()]);
    expect(site.looks).toBe(1);
    await until("the look at Vic's", () => vic.teamWatches.value[0]?.state?.at, 20_000);

    // The page changes. The computer that looked first finds it, whichever of the two that was, and both people and the Board hear once.
    site.text = SHUT;
    const keeper = vic.teamWatches.value[0]?.state?.seenBy?.name === "Ben" ? ben : asha;
    expect(await keeper.round(row.id)).toMatchObject({ page: "read", n: 1 });
    await until("the change at both", () => ([asha, ben].every((p) => p.teamWatches.value[0]?.state?.n === 1) ? true : undefined), 20_000);
    await Promise.all([asha.round(), ben.round()]); await Promise.all([ben.round(), asha.round()]);
    expect(site.looks).toBe(2);
    expect(asha.notices).toEqual([`“Tide tables” changed: ${SHUT}`]);
    expect(ben.notices).toEqual(asha.notices);
    const list = await ben.mini.call<{ tasks: { id: string; title: string; notes: string }[] }>("teamboard.tasks.list.v1", { query: "Tide tables" });
    expect(list.tasks).toMatchObject([{ title: "Page changed: Tide tables", notes: expect.stringContaining(SHUT) }]);
    await until("which task it is, at Vic's", () => (vic.teamWatches.value[0]?.task?.task === list.tasks[0]?.id ? true : undefined), 20_000);

    // A viewer sees it, and can not ask, change or remove.
    expect(vic.teamWatches.value[0]?.state?.changes?.[0]?.now).toBe(SHUT);
    expect(await vic.followTeamWatch(row.id, true)).not.toBeNull();
    expect(await vic.removeTeamWatch(row.id)).not.toBeNull();
    for (const p of [asha, ben, vic]) p.stop();
  }, 120_000);

  it("shows the second of two who edit at once what the first one saved", async () => {
    const asha = await store("Asha"), ben = await store("Ben");
    const [a, b] = [asha, ben].map((p) => p.teamWatches.value[0]);
    if (!a || !b) throw new Error("no watch");
    asha.editTeamWatch(a);
    const offer = asha.teamWatchAsk.value?.offer;
    if (!offer) throw new Error("no offer");
    const form = { title: "Tides", ask: "", every: 60, board: false };
    const both = await Promise.all([asha.saveTeamWatch(offer, { ...form, every: 360 }, a), ben.saveTeamWatch(offer, { ...form, every: 1440 }, b)]);
    expect(both.filter((x) => x === null)).toHaveLength(1);
    const [won, lost] = both[0] === null ? [asha, ben] : [ben, asha];
    const kept = both[0] === null ? 360 : 1440;
    await until("the first save at the other's", () => (lost.teamWatches.value[0]?.every === kept ? true : undefined), 20_000);
    const now = lost.teamWatches.value[0];
    expect(await lost.saveTeamWatch(offer, { ...form, ask: "when it says “low water”" }, now)).toBeNull();
    await until("the second save", () => (won.teamWatches.value[0]?.ask === "when it says “low water”" ? true : undefined), 20_000);
    expect(await won.removeTeamWatch(now?.id ?? "")).toBeNull();
    await until("nothing left", () => (lost.teamWatches.value.length ? undefined : true), 20_000);
    for (const p of [asha, ben]) p.stop();
  }, 120_000);
});
