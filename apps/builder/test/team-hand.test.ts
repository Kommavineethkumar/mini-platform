// Handing an app over (docs/design/builder-team-apps.md): who may offer and take one, that only one person has it, and that what was
// still open goes along, for the next maker to tick off.
import { describe, expect, it } from "vitest";
import { openTeamApps, type TeamApps } from "../src/core/teamApps";
import { withoutHanded } from "../src/core/teamHand";
import { teamCopy } from "../src/core/teamCopy";
import { draftOf } from "../src/core/blueprints";
import { teamNews } from "../src/ui/useTeamApps";
import { fakeTeam } from "./fakeTeam";

const page = (w: string) => ({ header: { name: "Keys", description: "", icon: "check", permissions: [] }, html: `<!doctype html><html><head><title>Keys</title></head><body><h1>${w}</h1></body></html>` });
async function three() {
  const team = fakeTeam(), open = async (id: string, name: string, write = true) => await openTeamApps(team.person(id, name, {}, write)) as TeamApps;
  const asha = await open("ua", "Asha"), ben = await open("ub", "Ben"), chen = await open("uc", "Chen");
  const show = (who: TeamApps, projectId: string, w: string) => who.show({ projectId, name: "Keys", about: "", number: 4, page: page(w) as never });
  await show(asha, "p1", "One");
  return { team, asha, ben, chen, show, key: asha.keyOf("p1") };
}

describe("handing an app over", () => {
  it("is for its maker to offer, for one other person to take, and puts theirs in its place", async () => {
    const { asha, ben, chen, show, key } = await three(), app = ben.list()[0];
    await ben.say(app, "Sort by floor"); await ben.say(app, "Bigger rows"); await chen.say(app, "Done already");
    const [, , done] = asha.comments(key);
    await asha.setDone(done.id, true);
    await expect(ben.takeHand(key, "b1")).rejects.toThrow("isn't looking");
    await ben.offerHand(key, "Mine now");
    expect(asha.hand(key)).toBeUndefined();
    await asha.offerHand(key, "Chen waits\u0000for the export", "abc123def456");
    expect(ben.hand(key)).toMatchObject({ note: "Chen waits for the export", records: "abc123def456" });
    await expect(asha.takeHand(key, "p2")).rejects.toThrow("yours already");
    await ben.takeHand(key, "b1");
    await expect(chen.takeHand(key, "c1")).rejects.toThrow("Ben already carries on");
    expect(asha.hand(key)?.next).toMatchObject({ by: "Ben", mine: false });
    expect(teamNews([], [], 0, [], undefined, [], asha.hand(key))).toBe("Ben carries on with this app.");
    // Nothing goes from the list before there is something in its place, and the maker can't take it back from under Ben.
    expect(withoutHanded(chen.list(), chen).map((a) => a.key)).toEqual([key]);
    await show(ben, "b1", "Two");
    await expect(asha.keepHand(key)).rejects.toThrow("Ben already shows theirs");
    expect(ben.hand(key)?.next?.mine).toBe(true);
    const his = ben.keyOf("b1");
    expect(withoutHanded(chen.list(), chen).map((a) => a.key)).toEqual([his]);
    expect(chen.handedFrom(his)).toEqual({ key, by: "Asha", mine: false });
    // What was open comes along, and is Ben's to tick off; what Asha dealt with does not.
    expect(chen.comments(his).map((c) => [c.text, c.from, c.done])).toEqual([["Sort by floor", "Asha", false], ["Bigger rows", "Asha", false]]);
    const [first] = ben.comments(his);
    await chen.setDone(first.id, true);
    expect(chen.comments(his)[0].done).toBe(false);
    await ben.setDone(first.id, true, 5);
    expect(chen.comments(his)[0]).toMatchObject({ done: true, doneIn: 5 });
    await chen.reply(chen.list().find((a) => a.key === his) as never, first, "Thanks");
    expect(ben.comments(his).find((c) => c.text === "Thanks")).toMatchObject({ to: first.id, app: his });
  });
  it("goes to the first of two, and can be given back", async () => {
    const { team, asha, ben, chen, key } = await three();
    await asha.offerHand(key, "");
    // Chen's word was on its way when Ben pressed.
    const id = `take~${key}~uc`;
    team.put("team-apps", id, "uc", { v: 1, app: key, by: "Chen", as: chen.keyOf("c1") });
    await expect(ben.takeHand(key, "b1")).rejects.toThrow("Chen already carries on");
    await chen.leaveHand(key);
    expect(asha.hand(key)).toBeDefined();
    expect(asha.hand(key)?.next).toBeUndefined();
    await asha.keepHand(key);
    expect(ben.hand(key)).toBeUndefined();
  });
  it("is not taken while the word only waits on the device, where somebody else can still be first", async () => {
    const { team, asha, ben, key } = await three();
    await asha.offerHand(key, "");
    team.state.waits = true;
    await expect(ben.takeHand(key, "b1")).rejects.toThrow("You're offline");
    expect(ben.hand(key)).toBeDefined();
    expect(ben.hand(key)?.next).toBeUndefined();
    team.state.waits = false;
    await ben.takeHand(key, "b1");
    expect(asha.hand(key)?.next).toMatchObject({ by: "Ben" });
  });
  it("stays with its maker who thinks again, whoever took it or takes it at that moment", async () => {
    const { team, asha, ben, chen, key } = await three(), rows = team.of("team-apps");
    await asha.offerHand(key, "");
    await ben.takeHand(key, "b1");
    // Ben took it and has shown nothing: Asha can still make it herself.
    await asha.keepHand(key);
    expect([...rows.keys()].filter((id) => /^(hand|take)~/.test(id))).toEqual([]);
    // Asha's word reaches the team just before Chen's.
    await asha.offerHand(key, "");
    const set = rows.set.bind(rows);
    rows.set = ((id: string, e: never) => { if (id.startsWith("take~")) rows.delete(`hand~${key}~ua`); return set(id, e); }) as typeof rows.set;
    await expect(chen.takeHand(key, "c1")).rejects.toThrow("Its maker kept it just now");
    rows.set = set;
    expect([...rows.keys()].filter((id) => id.startsWith("take~"))).toEqual([]);
    // A word that was left behind from the last time doesn't take it now.
    team.put("team-apps", `take~${key}~uc`, "uc", { v: 1, app: key, by: "Chen", as: chen.keyOf("c1") });
    await asha.offerHand(key, "Once more");
    expect(asha.hand(key)?.next).toBeUndefined();
    team.state.status = "offline";
    await expect(ben.takeHand(key, "b1")).rejects.toThrow("You're offline");
    team.state.status = "live";
    await ben.takeHand(key, "b1");
    expect(asha.hand(key)?.next).toMatchObject({ by: "Ben" });
  });
  it("takes nobody's word for another person, and ends where two apps name each other", async () => {
    const { team, asha, ben, chen, show, key } = await three();
    team.put("team-apps", `hand~${key}~ua`, "uc", { v: 1, app: key, by: "Asha" });
    expect(ben.hand(key)).toBeUndefined();
    await asha.offerHand(key, "");
    team.put("team-apps", `take~${key}~ub`, "uc", { v: 1, app: key, by: "Ben", as: ben.keyOf("b1") });
    team.put("team-apps", `take~${key}~uc`, "uc", { v: 1, app: key, by: "Chen", as: ben.keyOf("b1") });
    expect(asha.hand(key)?.next).toBeUndefined();
    await show(ben, "b1", "Two");
    const his = ben.keyOf("b1");
    team.of("team-apps").delete(`take~${key}~ub`);
    await ben.takeHand(key, "b1"); await ben.offerHand(his, "");
    team.put("team-apps", `take~${his}~ua`, "ua", { v: 1, app: his, by: "Asha", as: key });
    await chen.say({ key: his, number: 1, version: chen.list()[0].version }, "Still here");
    expect(chen.comments(his).filter((c) => c.text === "Still here").length).toBeGreaterThan(0);
  });
  it("starts the next app under the same key for its records, and not as a copy to suggest from", async () => {
    const { ben } = await three(), app = ben.list()[0];
    const next = await teamCopy({ ...draftOf("focus"), projectId: "b1" }, app, page("One") as never, { records: "abc123def456" });
    expect(next).toMatchObject({ teamKey: "abc123def456" });
    expect(next.fromTeam).toBeUndefined();
    expect((await teamCopy(draftOf("focus"), app, page("One") as never)).fromTeam?.app).toBe(app.key);
  });
});
