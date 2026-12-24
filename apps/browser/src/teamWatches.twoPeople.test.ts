// A page watched together by two people on a real Portal: one set it up, the other asks to be told, one computer looks, both hear of the
// change, two edits at once are not mixed up, and a viewer sees it all and changes nothing.
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { Mini } from "@mini/sdk";
import { team, until } from "../../../tools/e2e/two-people";
import type { Looked } from "./core/teamWatches";

const APP = "dev.mini.browser";

describe.skipIf(!process.env.MINI_E2E_BINARY)("two people and one watched page", () => {
  let t: Awaited<ReturnType<typeof team>>;
  beforeAll(async () => { t = await team({ people: ["Asha", "Ben", { name: "Vic", role: "viewer" }], apps: [APP] }); }, 180_000);
  afterAll(async () => { await t?.end(); });

  async function store(name: string) {
    const mini: Mini = await t.of(name).mini(APP);
    vi.resetModules();
    vi.doMock("./mini", async (orig) => ({ ...(await orig<typeof import("./mini")>()), mini, standalone: false, ready: () => mini.ready() }));
    const pages = await import("./teamPages"), w = await import("./teamWatches"), run = await import("./teamWatchRun");
    pages.startTeamPages();
    const stop = w.startTeamWatches();
    await until(`${name}'s watches`, () => (w.teamWatchesStatus.value === "ready" ? true : undefined), 20_000);
    const notices: string[] = [];
    // The worker's round, over this person's own client: the Portal's route for the room is the real one.
    const round = (look: () => Looked, only?: string) => run.runTeamWatches({
      context: mini.context as never,
      cap: async (cap, op, args) => { if (cap === "notify") { notices.push(String(args?.text)); return {}; } return mini.cap(cap, op, args); },
    }, async () => look(), only);
    return { ...w, mini, round, notices, stop };
  }

  it("serves both with one look, and tells each of them once", async () => {
    const asha = await store("Asha"), ben = await store("Ben"), vic = await store("Vic");
    asha.askTeamWatch({ url: "https://tides.example/tables?access_token=abc", title: "Tide tables" });
    const ask = asha.teamWatchAsk.value;
    if (!ask) throw new Error("nothing to watch");
    expect(await asha.saveTeamWatch(ask.offer, { title: ask.offer.title, words: "", every: 60, board: false })).toBeNull();
    const row = await until("the watch at Ben's", () => ben.teamWatches.value[0], 20_000);
    expect(row).toMatchObject({ url: "https://tides.example/tables", told: false, mine: false, others: [{ name: "Asha" }] });
    expect(await ben.followTeamWatch(row.id, true)).toBeNull();
    await until("Ben among those told, at Asha's", () => (asha.teamWatches.value[0]?.others[0]?.name === "Ben" ? true : undefined), 20_000);

    let looks = 0;
    const page = (text: string, changed: boolean) => (): Looked => { looks++; return { is: "read", text, changed, now: text }; };
    await Promise.all([asha.round(page("one", false)), ben.round(page("one", false))]);
    expect(looks).toBe(1);
    await until("the look at Vic's", () => vic.teamWatches.value[0]?.state?.at, 20_000);

    await asha.round(page("High water at six", true), row.id);
    await until("the change at Ben's", () => (ben.teamWatches.value[0]?.state?.n === 1 ? true : undefined), 20_000);
    await ben.round(page("never", false)); await ben.round(page("never", false)); await asha.round(page("never", false));
    expect(looks).toBe(2);
    expect(asha.notices).toHaveLength(1);
    expect(ben.notices).toEqual(asha.notices);

    // A viewer sees it, and can not ask, change or remove.
    expect(vic.teamWatches.value[0]?.state?.changes?.[0]?.now).toBe("High water at six");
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
    const form = { title: "Tides", words: "", every: 60, board: false };
    const both = await Promise.all([asha.saveTeamWatch(offer, { ...form, every: 360 }, a), ben.saveTeamWatch(offer, { ...form, every: 1440 }, b)]);
    expect(both.filter((x) => x === null)).toHaveLength(1);
    const [won, lost] = both[0] === null ? [asha, ben] : [ben, asha];
    const kept = both[0] === null ? 360 : 1440;
    await until("the first save at the other's", () => (lost.teamWatches.value[0]?.every === kept ? true : undefined), 20_000);
    const now = lost.teamWatches.value[0];
    expect(await lost.saveTeamWatch(offer, { ...form, words: "low water" }, now)).toBeNull();
    await until("the second save", () => (won.teamWatches.value[0]?.words === "low water" ? true : undefined), 20_000);
    expect(await won.removeTeamWatch(now?.id ?? "")).toBeNull();
    await until("nothing left", () => (lost.teamWatches.value.length ? undefined : true), 20_000);
    for (const p of [asha, ben]) p.stop();
  }, 120_000);
});
