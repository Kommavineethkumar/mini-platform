// The team's reading list between two people on a real Portal: Ben sees what Asha put there with her name and reason, his reading
// comes back to her, a viewer reads but cannot write, a shared group stays in step and says who
// picked what, and nobody can write in somebody else's name.
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { Mini } from "@mini/sdk";
import { team, until } from "../../../tools/e2e/two-people";
import { unshared } from "./core/teamGroups";
import { linkFor } from "./core/teamLinks";
import { teamOffer, type TeamEntry } from "./core/teamPages";
import type { Tab } from "./core/types";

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
    const g = await import("./teamGroups"), q = await import("./teamPassages"), k = await import("./teamPicks"), n = await import("./teamSites"), l = await import("./teamLinks"), h = await import("./teamTakes"), w = await import("./teamWants"), o = await import("./teamOld"), y = await import("./teamReplies"), state = await import("./state");
    return { ...m, ...g, ...q, ...k, ...n, ...l, ...h, ...w, ...o, ...y, state, mini };
  }

  it("carries a page, its reason and its readers from one to the other", async () => {
    const asha = await store("Asha"), ben = await store("Ben"), vic = await store("Vic");
    asha.askTeamPage({ url: "https://me:pw@tides.example/tables?access_token=abc&day=5", title: "Tide tables" });
    const offer = asha.teamAsk.value?.offer;
    if (!offer) throw new Error("no offer to add");
    expect(await asha.addTeamPage(offer, offer.title, "For the Friday sailing")).toBeNull();
    const row = await until("the page at Ben's", () => ben.teamPages.value[0], 20_000);
    expect(row).toMatchObject({ url: "https://tides.example/tables?day=5", title: "Tide tables", why: "For the Friday sailing", mine: false, read: false, by: { name: "Asha" } });
    expect(ben.teamNewsCount.value).toBe(1);

    // A day it is needed by is said later, by the one who shared it, and can be taken away again.
    expect(await asha.changeTeamPage(row.id, "Tide tables", "For the Friday sailing", "2099-01-02")).toBeNull();
    await until("the day at Ben's", () => (ben.teamPages.value[0]?.needed === "2099-01-02" ? true : undefined), 20_000);
    expect(await asha.changeTeamPage(row.id, "Tide tables", "For the Friday sailing")).toBeNull();
    await until("no day at Ben's", () => (ben.teamPages.value[0] && !ben.teamPages.value[0].needed ? true : undefined), 20_000);

    expect(await ben.markTeamPage(row.id, true)).toBeNull();
    await until("Ben among the readers", () => (asha.teamPages.value[0]?.readers.some((p) => p.name === "Ben") ? true : undefined), 20_000);
    expect(ben.teamNewsCount.value).toBe(0);

    await until("the page at Vic's", () => vic.teamPages.value[0], 20_000);
    expect(vic.teamPlace.value.readOnly).toBe(true);
    expect(await vic.markTeamPage(row.id, true)).not.toBeNull();
    expect(vic.teamNewsCount.value).toBe(0);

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

  it("carries a passage with its page to a teammate, once in their own name", async () => {
    const asha = await store("Asha"), ben = await store("Ben"), vic = await store("Vic");
    const stops = [asha, ben, vic].map((p) => p.startTeamPassages());
    await asha.state.dispatch({ type: "open", id: "harbour", url: "https://harbour.example/notice?token=abc", title: "Harbour notice", now: Date.now() });
    await asha.askTeamPassage("harbour", " The gate shuts\n at six ");
    const ask = asha.teamPassageAsk.value;
    if (!ask) throw new Error("nothing to point out");
    expect(await asha.addTeamPassage(ask.offer, ask.quote, "Book the earlier slot")).toBeNull();
    const row = await until("the page at Ben's", () => ben.teamPages.value.find((r) => r.title === "Harbour notice"), 20_000);
    expect(row.url).toBe("https://harbour.example/notice");
    const got = await until("the passage at Ben's", () => ben.teamPassages.value[row.id]?.[0], 20_000);
    expect(got).toMatchObject({ quote: "The gate shuts at six", say: "Book the earlier slot", mine: false, by: { name: "Asha" } });
    // Ben reads it, then points something out on Asha's page: that is news to her, on a page of her own.
    await ben.readTeamPage(row);
    expect(ben.newPassages(row.id)).toEqual([]);
    expect(await ben.addTeamPassage(ask.offer, "Fuel is on the north quay", "")).toBeNull();
    await until("Ben's passage at Asha's", () => (asha.teamNews.value.passages.some((p) => p.passage.quote === "Fuel is on the north quay") ? true : undefined), 20_000);
    expect(asha.teamPages.value.filter((r) => r.title === "Harbour notice")).toHaveLength(1);
    await until("both at Vic's", () => (vic.teamPassages.value[row.id]?.length === 2 ? true : undefined), 20_000);
    expect(await vic.addTeamPassage(ask.offer, "Vic was here", "")).not.toBeNull();
    expect(await asha.removeTeamPassage(got.id)).toBeNull();
    await until("one passage gone at Ben's", () => (ben.teamPassages.value[row.id]?.length === 1 ? true : undefined), 20_000);
    for (const stop of stops) stop();
  }, 120_000);

  it("carries a reply to a passage back to the one who pointed it out, and only in the name of its writer", async () => {
    const asha = await store("Asha"), ben = await store("Ben"), vic = await store("Vic");
    const stops = [asha, ben, vic].flatMap((p) => [p.startTeamPassages(), p.startTeamReplies()]);
    const offer = teamOffer({ url: "https://lock.example/times", title: "Lock times" });
    if (typeof offer === "string") throw new Error(offer);
    expect(await asha.addTeamPassage(offer, "The lock shuts at six", "Is this still right?")).toBeNull();
    const passage = (p: typeof asha) => Object.values(p.teamPassages.value).flat().find((x) => x.quote === "The lock shuts at six");
    const got = await until("the passage at Ben's", () => passage(ben), 20_000);
    expect(await ben.sendReply(got, "Yes,\n I rang them")).toBeNull();
    const news = await until("the reply at Asha's", () => asha.teamNews.value.replies[0], 20_000);
    expect(news).toMatchObject({ page: { title: "Lock times" }, passage: { id: got.id }, reply: { reply: "Yes, I rang them", mine: false, by: { name: "Ben" } } });
    // Asha answers in turn, which is for Ben because he wrote before; Vic reads both, hears of neither and writes none.
    expect(await asha.sendReply(news.passage, "Thank you")).toBeNull();
    await until("Asha's at Ben's", () => (ben.newReplies(news.page.id).some((r) => r.reply.reply === "Thank you") ? true : undefined), 20_000);
    await until("both at Vic's", () => (vic.teamReplies.value[got.id]?.length === 2 ? true : undefined), 20_000);
    expect(vic.newReplies(news.page.id)).toEqual([]);
    expect(await vic.sendReply(got, "Vic was here")).not.toBeNull();
    // Written in Ben's name by Asha: nobody believes it.
    await (await asha.mini.collab.room("team-pages")).update(`y:${got.id.slice(2)}:forged`, { v: 1, reply: "Never mind", at: Date.now() + 1_000, by: news.reply.by } as never);
    const bens = ben.teamReplies.value[got.id]?.find((r) => r.mine);
    if (!bens) throw new Error("no reply of Ben's");
    expect(await ben.removeReply(bens.id)).toBeNull();
    await until("only Asha's at Vic's", () => (vic.teamReplies.value[got.id]?.map((r) => r.reply).join() === "Thank you" ? true : undefined), 20_000);
    expect(await asha.removeTeamPage(news.page.id)).toBeNull();
    for (const stop of stops) stop();
  }, 120_000);

  it("carries what each took from a page, one for each person, and only in their own name", async () => {
    const asha = await store("Asha"), ben = await store("Ben"), vic = await store("Vic");
    const offer = teamOffer({ url: "https://quay.example/fees", title: "Mooring fees" });
    if (typeof offer === "string") throw new Error(offer);
    expect(await asha.addTeamPage(offer, offer.title, "")).toBeNull();
    const at = (p: typeof asha) => p.teamPages.value.find((r) => r.title === "Mooring fees");
    const row = await until("the page at Ben's", () => at(ben), 20_000);
    expect(await ben.saveTake(row, "Book before March,\n it doubles after")).toBeNull();
    expect((await until("Ben's takeaway at Asha's", () => asha.teamTakes.value[row.id]?.[0], 20_000))).toMatchObject({ take: "Book before March, it doubles after", mine: false, by: { name: "Ben" } });
    expect(await asha.saveTake(row, "Take the north quay")).toBeNull();
    expect(await ben.saveTake(row, "Book before April")).toBeNull();
    await until("both at Vic's, Ben's as he changed it", () => (vic.teamTakes.value[row.id]?.map((t) => t.take).sort().join("; ") === "Book before April; Take the north quay" ? true : undefined), 20_000);
    expect(await vic.saveTake(row, "Vic was here")).not.toBeNull();
    // Written in Ben's name by Asha: nobody believes it.
    await (await asha.mini.collab.room("team-pages")).update(`h:${row.id.slice(2)}:forged`, { v: 1, take: "Never mind", at: Date.now() + 1_000, by: ben.teamTakes.value[row.id]?.find((t) => t.mine)?.by } as never);
    expect(await ben.removeTake(row)).toBeNull();
    await until("only Asha's at Vic's", () => (vic.teamTakes.value[row.id]?.map((t) => t.take).join() === "Take the north quay" ? true : undefined), 20_000);
    expect(await asha.removeTeamPage(row.id)).toBeNull();
  }, 120_000);

  it("carries what somebody looks for to a teammate, and the page they give for it back", async () => {
    const asha = await store("Asha"), ben = await store("Ben"), vic = await store("Vic");
    const stops = [asha, ben, vic].map((p) => p.startTeamWants());
    expect(await ben.saveWant("The winter ferry\n timetable")).toBeNull();
    const row = await until("the ask at Asha's", () => asha.teamWants.value[0], 20_000);
    expect(row).toMatchObject({ want: "The winter ferry timetable", mine: false, by: { name: "Ben" }, finds: [] });
    expect(asha.teamWantNews.value.wants).toHaveLength(1);
    const offer = asha.typedOffer("ferries.example/winter?token=abc", "Winter ferries");
    if (typeof offer === "string") throw new Error(offer);
    expect(await asha.giveFind(row, offer)).toBeNull();
    const got = await until("the page at Ben's", () => ben.teamWants.value[0]?.finds[0], 20_000);
    expect(got).toMatchObject({ url: "https://ferries.example/winter", title: "Winter ferries", mine: false, by: { name: "Asha" } });
    expect(ben.teamWantNews.value.finds.map((f) => f.id)).toEqual([got.id]);
    // Given twice it says so; Vic may read it and neither ask nor answer; a page in Ben's name from Asha is not believed.
    expect(await asha.giveFind(row, offer)).toContain("You gave that page already");
    await until("both at Vic's", () => (vic.teamWants.value[0]?.finds.length === 1 ? true : undefined), 20_000);
    expect(await vic.giveFind(row, { ...offer, url: "https://vic.example/" })).not.toBeNull();
    await (await asha.mini.collab.room("team-pages")).update(`b:${row.id.slice(2)}:forged`, { v: 1, url: "https://evil.example/", title: "", at: 1, by: ben.teamWants.value[0]?.by } as never);
    const mine = ben.teamWants.value[0];
    if (!mine) throw new Error("no ask at Ben's");
    expect(mine.finds).toHaveLength(1);
    expect(await ben.removeWant(mine)).toBeNull();
    await until("the ask gone at Asha's", () => (asha.teamWants.value.length ? undefined : true), 20_000);
    for (const stop of stops) stop();
  }, 120_000);

  it("tells a teammate who opens a site what the team wrote about it, and nobody that they opened it", async () => {
    const asha = await store("Asha"), ben = await store("Ben"), vic = await store("Vic");
    const stops = [asha, ben, vic].map((p) => p.startTeamSites());
    expect(await asha.saveSiteNote("https://staging.example", "Resets every night at 2", undefined)).toBeNull();
    await until("the note at Ben's", () => ben.teamSites.value[0], 20_000);
    const tab = async (p: typeof asha) => { await p.state.dispatch({ type: "open", id: "st", url: "https://staging.example/orders/77", title: "Order 77", now: Date.now() }); return p.state.activeTab.value; };
    const at = await tab(ben), [got] = ben.siteNotesFor(at);
    if (!got) throw new Error("no note for Ben");
    expect(got).toMatchObject({ text: "Resets every night at 2", mine: false, by: { name: "Asha" } });
    expect(asha.siteNotesFor(await tab(asha))).toEqual([]);
    ben.gotSiteNote(got);
    expect(ben.siteNotesFor(at)).toEqual([]);
    expect(asha.teamSites.value).toEqual([expect.objectContaining({ id: got.id, at: got.at })]);

    // Changed, it is new to Ben again. Vic may read it and not write or remove one.
    const mine = asha.teamSites.value[0];
    expect(await asha.saveSiteNote("https://staging.example", "Resets at 3 now", undefined, mine)).toBeNull();
    await until("the change at Ben's", () => (ben.siteNotesFor(at)[0]?.text === "Resets at 3 now" ? true : undefined), 20_000);
    await until("the change at Vic's", () => (vic.teamSites.value[0]?.text === "Resets at 3 now" ? true : undefined), 20_000);
    expect(await vic.saveSiteNote("https://staging.example", "No", undefined)).not.toBeNull();
    expect(await vic.removeSiteNote(got.id)).not.toBeNull();
    expect(await ben.removeSiteNote(got.id)).toBeNull();
    await until("the note gone at Asha's", () => (asha.teamSites.value.length ? undefined : true), 20_000);
    for (const stop of stops) stop();
  }, 120_000);

  it("tells a teammate who opens an old page which one to use, and of two who mark it at once the second hears of it", async () => {
    const asha = await store("Asha"), ben = await store("Ben"), vic = await store("Vic");
    for (const p of [asha, ben, vic]) p.startTeamOld();
    asha.askOldPage({ url: "https://me:pw@shop.example/prices?access_token=abc", title: "Prices" });
    const ask = asha.teamOldAsk.value;
    if (!ask) throw new Error("nothing to mark");
    const newer = { url: "https://shop.example/prices-2027", title: "Prices 2027" };
    expect(await asha.saveOldPage(ask.offer, "Last year’s prices", newer)).toBeNull();
    const row = await until("the mark at Ben's", () => ben.teamOld.value[0], 20_000);
    expect(row).toMatchObject({ url: "https://shop.example/prices", why: "Last year’s prices", to: newer, mine: false, by: { name: "Asha" } });
    const tab = { url: "https://shop.example/prices" } as Tab;
    expect(asha.oldNoteFor(tab)).toBeUndefined();
    expect(ben.oldNoteFor(tab)?.id).toBe(row.id);
    expect(ben.newerOf(row)).toEqual(newer);
    // Vic may only look: told of it, and cannot say or take back anything.
    const vics = await until("the mark at Vic's", () => vic.teamOld.value[0], 20_000);
    expect(await vic.saveOldPage(ask.offer, "No", undefined, vics)).not.toBeNull();
    expect(await vic.removeOldPage(vics.id)).not.toBeNull();
    // Both change what they saw: one stands, the other is told.
    const mine = asha.teamOld.value[0];
    const got = await Promise.all([asha.saveOldPage(ask.offer, "Asha’s words", newer, mine), ben.saveOldPage(ask.offer, "Ben’s words", newer, row)]);
    expect(got.filter((x) => x === null)).toHaveLength(1);
    expect(got.find((x) => x !== null)).toContain("Somebody has just changed this");
    const words = got[0] === null ? "Asha’s words" : "Ben’s words";
    for (const p of [asha, ben]) await until("the same words", () => (p.teamOld.value[0]?.why === words ? true : undefined), 20_000);
    expect(await ben.removeOldPage(row.id)).toBeNull();
    await until("gone at Asha's", () => (asha.teamOld.value.length ? undefined : true), 20_000);
  }, 120_000);

  it("gives a short name one page for everybody, and of two at once the second hears that it is taken", async () => {
    const asha = await store("Asha"), ben = await store("Ben"), vic = await store("Vic");
    const offer = (url: string, title: string) => { const o = teamOffer({ url, title }); if (typeof o === "string") throw new Error(o); return o; };
    const plan = offer("https://plan.example/2027", "The plan"), other = offer("https://other.example/", "Another plan");
    const both = await Promise.all([asha.saveTeamLink(plan, "Plan", undefined), ben.saveTeamLink(other, "plan", undefined)]);
    expect(both.filter((x) => x === null)).toHaveLength(1);
    expect(both).toContain("Somebody has just used go/plan for another page.");
    const [won, lost, mine] = both[0] === null ? [asha, ben, plan] : [ben, asha, other];
    for (const [who, p] of [["the other", lost], ["Vic", vic]] as const) await until(`the link at ${who}'s`, () => (linkFor("go/plan", p.teamLinks.value)?.url === mine.url ? true : undefined), 20_000);

    // Pointed elsewhere by who was told where it leads, then renamed by them. Vic may type it and not change it.
    const old = lost.teamLinks.value[0], next = mine === plan ? other : plan;
    expect(await lost.saveTeamLink(next, "plan", old)).toBeNull();
    await until("the new page", () => (linkFor("go/plan", won.teamLinks.value)?.url === next.url ? true : undefined), 20_000);
    expect(await lost.saveTeamLink(next, "plan-2027", undefined, lost.teamLinks.value[0])).toBeNull();
    await until("the new name at Vic's", () => (vic.teamLinks.value.map((x) => x.name).join() === "plan-2027" ? true : undefined), 20_000);
    expect(await vic.saveTeamLink(next, "mine", undefined)).not.toBeNull();
    expect(await vic.removeTeamLink("l:plan-2027")).not.toBeNull();
    expect(await won.removeTeamLink("l:plan-2027")).toBeNull();
    await until("the link gone", () => (vic.teamLinks.value.length ? undefined : true), 20_000);
  }, 120_000);

  it("shows everybody who picked which page of a group, and the one that was chosen", async () => {
    const asha = await store("Asha"), ben = await store("Ben"), vic = await store("Vic");
    await asha.state.dispatch({ type: "createGroup", id: "gstay", name: "Stay", tabId: "" });
    for (const id of ["inn", "lodge"]) await asha.state.dispatch({ type: "open", id, url: `https://${id}.example/`, title: `Page ${id}`, group: "gstay", now: Date.now() });
    expect(await asha.shareTeamGroup("gstay", "Stay", unshared("gstay", asha.state.tabs.value.tabs).offers)).toBeNull();
    const [inn, lodge] = (await until("the group at Ben's", () => ben.teamGroups.value.find((g) => g.id === "gstay"), 20_000)).pages;
    if (!inn || !lodge) throw new Error("two pages expected");

    // Both at once, on one page: neither pick undoes the other.
    expect(await Promise.all([asha.pickPage("gstay", inn.id, true), ben.pickPage("gstay", inn.id, true)])).toEqual([null, null]);
    const picks = (p: typeof asha) => p.teamPicks.value.gstay;
    await until("both picks at Vic's", () => (picks(vic)?.pages[inn.id]?.others.length === 2 ? true : undefined), 20_000);
    expect(picks(vic)?.pages[inn.id]).toMatchObject({ mine: false });
    await until("Ben's pick at Asha's", () => (picks(asha)?.pages[inn.id]?.others.some((x) => x.name === "Ben") ? true : undefined), 20_000);
    expect(picks(asha)?.pages[inn.id]?.mine).toBe(true);

    expect(await ben.choosePage("gstay", inn.id)).toBeNull();
    await until("the choice at Asha's", () => (picks(asha)?.chosen?.by.name === "Ben" ? true : undefined), 20_000);
    expect(await asha.choosePage("gstay", lodge.id)).toBeNull();
    await until("the new choice at Ben's", () => (picks(ben)?.chosen?.page === lodge.id ? true : undefined), 20_000);
    expect(picks(ben)?.chosen).toMatchObject({ mine: false, by: { name: "Asha" } });

    expect(await vic.pickPage("gstay", inn.id, true)).not.toBeNull();
    expect(await vic.choosePage("gstay", inn.id)).not.toBeNull();
    expect(await ben.pickPage("gstay", inn.id, false)).toBeNull();
    await until("Ben's pick gone at Asha's", () => (picks(asha)?.pages[inn.id]?.others.length === 0 ? true : undefined), 20_000);

    expect(await asha.stopTeamGroup("gstay")).toBeNull();
    await until("nothing left at Ben's", () => (picks(ben) ? undefined : true), 20_000);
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

  it("brings back what teammates said on a page when the page is put back, also what they said long ago", async () => {
    const asha = await store("Asha"), ben = await store("Ben"), old = Date.now() - 7_200_000;
    const offer = teamOffer({ url: "https://pilot.example/book", title: "Pilot book" });
    if (typeof offer === "string") throw new Error(offer);
    expect(await asha.addTeamPage(offer, "Pilot book", "")).toBeNull();
    const row = await until("the page", () => asha.teamPages.value.find((r) => r.title === "Pilot book"), 20_000), page = row.id.slice(2);
    // Two hours ago Ben pointed something out on it, said more, and what he took from it.
    const theirs = await ben.mini.collab.room<unknown, never>("team-pages", { scope: "team" }), by = { id: t.of("Ben").id, name: "Ben" };
    await theirs.update(`q:${page}:benq`, { v: 1, quote: "Slack water at two", at: old, by });
    await theirs.update(`y:${page}:benq:benr`, { v: 1, reply: "Check the date", at: old, by });
    await theirs.update(`h:${page}:bent`, { v: 1, take: "Go before noon", at: old, by });
    const has = () => !!asha.teamPassages.value[row.id]?.length && !!asha.teamReplies.value[`q:${page}:benq`]?.length && !!asha.teamTakes.value[row.id]?.length;
    await until("Ben's words at Asha's", has, 20_000);
    expect(await asha.removeTeamPage(row.id)).toBeNull();
    await until("the page gone at Ben's", () => (theirs.get(row.id) ? undefined : true), 20_000);
    // Ben's Mini starts before Asha presses Undo.
    const again = await store("Ben"), stops = [again.startTeamPassages(), again.startTeamReplies(), again.startTeamTakes()];
    await new Promise((r) => setTimeout(r, 1_500));
    expect(await asha.restoreTeamPage(row)).toBeNull();
    await until("the page back at Ben's", () => (again.teamPages.value.some((r) => r.id === row.id) ? true : undefined), 20_000);
    expect(has()).toBe(true);
    for (const stop of stops) stop();
    expect(await asha.removeTeamPage(row.id)).toBeNull();
  }, 120_000);

  it("keeps the pages of a walkthrough for whoever missed it", async () => {
    const asha = await store("Asha"), ben = await store("Ben");
    const offer = teamOffer({ url: "https://tide.example/", title: "Tides" });
    if (typeof offer === "string") throw new Error(offer);
    expect(await asha.shareTeamGroup("w_tour1", "Harbour tour", [{ ...offer, quote: "High water at nine" }], true)).toBeNull();
    const row = await until("the pages at Ben's", () => ben.teamGroups.value.find((g) => g.id === "w_tour1"), 20_000);
    expect(row).toMatchObject({ name: "Harbour tour", by: { name: "Asha" }, pages: [{ url: "https://tide.example/", quote: "High water at nine" }] });
    expect(asha.state.tabs.value.groups.some((g) => g.id === "w_tour1")).toBe(false);
    expect(await asha.stopTeamGroup("w_tour1")).toBeNull();
    await until("nothing left at Ben's", () => (ben.teamGroups.value.some((g) => g.id === "w_tour1") ? undefined : true), 20_000);
  }, 120_000);

  it("opens a walkthrough to the team, and closes it again", async () => {
    const asha = await store("Asha"), ashaCall = await import("./walkthroughCall");
    const ben = await store("Ben"), benCall = await import("./walkthroughCall");
    const vic = await store("Vic"), vicCall = await import("./walkthroughCall");
    const invite = { room: "walkthrough-1f2e3d4c-5b6a", presenter: asha.mini.collab.scope().self?.id ?? "" };
    const theirs = await asha.mini.collab.room(invite.room);
    expect(ashaCall.canCall(theirs.scope.key)).toBe(true);
    expect(ashaCall.canCall("another project")).toBe(false);
    expect(await ashaCall.callTeam(invite, " Harbour\n tour ")).toBeNull();
    expect(ashaCall.calledRoom.value).toBe(invite.room);
    const row = await until("the walkthrough at Ben's", () => benCall.walksNow.value[0], 20_000);
    expect(row).toMatchObject({ room: invite.room, title: "Harbour tour", by: { name: "Asha", id: invite.presenter } });
    await until("the walkthrough at Vic's", () => vicCall.walksNow.value[0], 20_000);
    expect(ashaCall.walksNow.value).toEqual([]);
    // Nobody opens one in another person's name, and who may only read opens none.
    expect(await benCall.callTeam(invite, "Not mine")).not.toBeNull();
    expect(await vicCall.callTeam({ ...invite, presenter: vic.mini.collab.scope().self?.id ?? "" }, "Mine")).not.toBeNull();
    expect(vicCall.calledRoom.value).toBeNull();
    ashaCall.forgetCall();
    await until("nothing to join at Ben's", () => (benCall.walksNow.value.length ? undefined : true), 20_000);
    theirs.close();
    // Each hears of it at their own time.
    for (const p of [asha, ben, vic]) await until("nothing left at anybody's", () => (p.teamWalks.value.length ? undefined : true), 20_000);
  }, 120_000);
});
