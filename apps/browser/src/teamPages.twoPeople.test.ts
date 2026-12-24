// The team's reading list between two people on a real Portal: Ben sees what Asha put there with her name and reason, his reading
// comes back to her, a viewer reads but cannot write, and nobody can write in somebody else's name.
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { Mini } from "@mini/sdk";
import { team, until } from "../../../tools/e2e/two-people";
import { unshared } from "./core/teamGroups";
import type { TeamEntry } from "./core/teamPages";

const APP = "dev.mini.browser";

describe.skipIf(!process.env.MINI_E2E_BINARY)("two people and one reading list", () => {
  let t: Awaited<ReturnType<typeof team>>;
  beforeAll(async () => { t = await team({ people: ["Asha", "Ben", { name: "Vic", role: "viewer" }], apps: [APP] }); }, 180_000);
  afterAll(async () => { await t?.end(); });

  /** One person's Browser store, over their own client. */
  async function store(name: string) {
    const mini: Mini = await t.of(name).mini(APP);
    vi.resetModules();
    vi.doMock("./mini", async (orig) => ({ ...(await orig<typeof import("./mini")>()), mini, standalone: false, ready: () => mini.ready() }));
    const m = await import("./teamPages");
    m.startTeamPages();
    await until(`${name}'s list`, () => (m.teamPagesStatus.value === "ready" ? true : undefined), 20_000);
    const g = await import("./teamGroups"), state = await import("./state");
    return { ...m, ...g, state, mini };
  }

  it("carries a page, its reason and its readers from one to the other", async () => {
    const asha = await store("Asha"), ben = await store("Ben"), vic = await store("Vic");
    asha.askTeamPage({ url: "https://me:pw@tides.example/tables?access_token=abc&day=5", title: "Tide tables" });
    const offer = asha.teamAsk.value?.offer;
    if (!offer) throw new Error("no offer to add");
    expect(await asha.addTeamPage(offer, offer.title, "For the Friday sailing")).toBeNull();
    const row = await until("the page at Ben's", () => ben.teamPages.value[0], 20_000);
    expect(row).toMatchObject({ url: "https://tides.example/tables?day=5", title: "Tide tables", why: "For the Friday sailing", mine: false, read: false, by: { name: "Asha" } });
    expect(ben.newTeamPages.value).toBe(1);

    expect(await ben.markTeamPage(row.id, true)).toBeNull();
    await until("Ben among the readers", () => (asha.teamPages.value[0]?.readers.some((p) => p.name === "Ben") ? true : undefined), 20_000);
    expect(ben.newTeamPages.value).toBe(0);

    await until("the page at Vic's", () => vic.teamPages.value[0], 20_000);
    expect(vic.teamPlace.value.readOnly).toBe(true);
    expect(await vic.markTeamPage(row.id, true)).not.toBeNull();
    expect(vic.newTeamPages.value).toBe(0);

    // The Portal says who wrote an entry, so a page in Asha's name from Ben is not shown.
    const room = await ben.mini.collab.room<TeamEntry, never>("team-pages", { scope: "team" });
    await room.update("p:forged", { v: 1, url: "https://forged.example/", title: "Forged", at: Date.now(), by: row.by });
    await until("the forged entry at Ben's", () => room.get("p:forged"), 10_000);
    expect(await ben.addTeamPage({ ...offer, url: "https://b.example/" }, "B", "")).toBeNull();
    await until("Ben's own page at Asha's", () => (asha.teamPages.value.some((r) => r.title === "B") ? true : undefined), 20_000);
    expect(asha.teamPages.value.map((r) => r.title).sort()).toEqual(["B", "Tide tables"]);

    expect(await asha.removeTeamPage(row.id)).toBeNull();
    await until("the page gone at Ben's", () => (ben.teamPages.value.some((r) => r.id === row.id) ? undefined : true), 20_000);
  }, 120_000);

  it("keeps a shared tab group in step, one page at a time", async () => {
    const asha = await store("Asha"), ben = await store("Ben"), vic = await store("Vic");
    const stops = [asha, ben, vic].map((p) => p.startTeamGroups());
    const page = (p: typeof asha, id: string) => p.state.dispatch({ type: "open", id, url: `https://${id}.example/`, title: `Page ${id}`, group: "gtrip", now: Date.now() });
    const here = (p: typeof asha) => p.state.tabs.value.tabs.filter((x) => x.group === "gtrip").map((x) => new URL(x.url).hostname).sort();
    await asha.state.dispatch({ type: "createGroup", id: "gtrip", name: "Trip", tabId: "" });
    for (const id of ["ferry", "hotel"]) await page(asha, id);
    const offers = unshared("gtrip", asha.state.tabs.value.tabs).offers;
    expect(await asha.shareTeamGroup("gtrip", "Trip", offers)).toBeNull();

    const row = await until("the group at Ben's", () => ben.teamGroups.value[0], 20_000);
    expect(row).toMatchObject({ name: "Trip", mine: false, by: { name: "Asha" }, pages: [{ url: "https://ferry.example/" }, { url: "https://hotel.example/" }] });
    await ben.openTeamGroup(row);
    expect(here(ben)).toEqual(["ferry.example", "hotel.example"]);

    // Where Ben goes on in the group is his until he shares it. Then it comes to Asha as a sleeping tab, and to nobody who has not opened the group.
    await page(ben, "museum");
    expect(asha.teamGroups.value[0]?.pages).toHaveLength(2);
    expect(await ben.shareTeamGroup("gtrip", "Trip", unshared("gtrip", ben.state.tabs.value.tabs, ben.teamGroups.value[0]).offers)).toBeNull();
    await until("the page in Asha's group", () => (here(asha).includes("museum.example") ? true : undefined), 20_000);
    expect(asha.state.tabs.value.tabs.find((x) => x.url.includes("museum"))?.sleeping).toBe(true);
    await until("the group at Vic's", () => (vic.teamGroups.value[0]?.pages.length === 3 ? true : undefined), 20_000);
    expect(here(vic)).toEqual([]);
    expect(await vic.shareTeamGroup("gtrip", "Trip", offers)).not.toBeNull();

    expect(await asha.stopTeamGroup("gtrip")).toBeNull();
    await until("the group gone at Ben's", () => (ben.teamGroups.value.length ? undefined : true), 20_000);
    expect(here(ben)).toEqual(["ferry.example", "hotel.example", "museum.example"]);
    for (const stop of stops) stop();
  }, 120_000);
});
