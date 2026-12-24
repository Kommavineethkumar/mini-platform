// A cost for a group a team shares, asked of the agent while Shared costs may not be open: what the team then has, and what is refused.
import { createTestHost, type TestHost } from "@mini/sdk/testing";
import { beforeEach, describe, expect, it, vi } from "vitest";
import manifest from "../manifest.json";

const shell = vi.hoisted(() => ({ mini: {} as Record<string, unknown> }));
vi.mock("@mini/sdk", async (orig) => ({ ...(await orig<object>()), mini: shell.mini }));
import { TeamGroups } from "../src/teamRooms";
import { changeShared, TEAM_ACTIONS } from "../src/teamAction";
import worker, { type Actions } from "../src/worker";
import { spendingBeside } from "./neighbour";
import { type Person, Team } from "./teamHarness";

let team: Team, asha: Person, host: TestHost, flat: string, own: string;
const run = <K extends keyof Actions & string>(action: K, input: Actions[K]["input"]) => host.run(worker, action, input) as Promise<Actions[K]["output"]>;
const inRoom = () => [...team.room(`group.${flat}`).values()].filter((e) => e.id.startsWith("e.")).map((e) => e.value);
const refused = async (action: keyof typeof TEAM_ACTIONS, input: unknown, says: string) => {
  const was = JSON.stringify(inRoom());
  await expect(changeShared(action, input), JSON.stringify(input)).rejects.toThrow(says);
  expect(JSON.stringify(inRoom())).toBe(was);
  expect(team.openFor("Asha")).toEqual([]);
};

beforeEach(async () => {
  team = new Team();
  asha = team.person("u1", "Asha");
  host = createTestHost({ manifest, actions: spendingBeside().actions });
  Object.assign(shell.mini, { cap: host.ctx.cap, call: host.ctx.invoke, collab: asha.collab });
  flat = (await run("sharedcosts.group.add.v1", { name: "Flat", people: ["Ben", "Cara"], currency: "INR" })).group.id;
  own = (await run("sharedcosts.group.add.v1", { name: "Secret gift", people: ["Cara"], currency: "INR" })).group.id;
  const rooms = new TeamGroups({ cap: host.ctx.cap, invoke: host.ctx.invoke, collab: asha.collab, onActive: (cb) => { cb(true); return () => {}; }, changed: () => {}, tell: () => {}, did: () => {} }), stop = rooms.start();
  await rooms.listRead;
  await rooms.share(flat);
  stop();
});

describe("a shared group, changed by the agent", () => {
  it("adds a cost that the team then has, and says who sees it", async () => {
    // The worker alone cannot, and changes nothing.
    await expect(run("sharedcosts.cost.add.v1", { group: "Flat", what: "Pizza", amount: 300 })).rejects.toThrow("is shared with Mini HQ");
    const r = await changeShared("sharedcosts.team.cost.add.v1", { group: "Flat", what: "Pizza", amount: 300, paidBy: "Ben" });
    expect(r).toMatchObject({ place: "Mini HQ", message: "Added Pizza, ₹300, in Flat. Everyone in Mini HQ can see it.", entry: { what: "Pizza", amount: 300 }, group: { name: "Flat" } });
    expect(inRoom()).toHaveLength(1);
    expect(inRoom()[0]).toMatchObject({ what: "Pizza" });
    // Its copy here has it too, so the balance an agent reads next is right.
    expect((await run("sharedcosts.costs.list.v1", { group: flat })).entries.map((e) => e.what)).toEqual(["Pizza"]);
    expect(team.openFor("Asha")).toEqual([]);
  });
  it("changes a cost by its id, and writes down a payment", async () => {
    const { entry } = await changeShared("sharedcosts.team.cost.add.v1", { group: flat, what: "Pizza", amount: 300 });
    expect((await changeShared("sharedcosts.team.cost.update.v1", { id: entry.id, amount: 360 })).message).toBe("Saved Pizza, ₹360, in Flat. Everyone in Mini HQ can see it.");
    expect((await changeShared("sharedcosts.team.payment.add.v1", { group: "Flat", from: "Ben", to: "me", amount: 120, owed: true })).message).toContain("in Flat. Everyone in Mini HQ can see it.");
    expect(inRoom()).toHaveLength(2);
    await refused("sharedcosts.team.payment.add.v1", { group: "Flat", from: "Ben", to: "me", amount: 120, owed: true }, "not owed any more");
  });
  it("leaves the person's own group to the ordinary action, and says which", async () => {
    await refused("sharedcosts.team.cost.add.v1", { group: "Secret gift", what: "Card", amount: 5 }, "is the person's own group, not a shared one. Use sharedcosts.cost.add.v1.");
    expect((await run("sharedcosts.costs.list.v1", { group: own })).entries).toEqual([]);
    expect(JSON.stringify([...team.rooms])).not.toContain("Secret");
  });
  it("changes nothing for what it does not understand", async () => {
    for (const [input, says] of [[undefined, "Which group?"], [{ group: "Roof", what: "X", amount: 1 }, "no group “Roof”"], [{ group: "Flat", what: "X", amount: -1 }, "amount"], [{ group: "Flat", what: "X", amount: 1, paidBy: "Dan" }, "Dan"]] as const) await refused("sharedcosts.team.cost.add.v1", input, says);
    for (const id of [4, "", "nothing"]) await refused("sharedcosts.team.cost.update.v1", { id, amount: 1 }, "Give the entry's id");
    await refused("sharedcosts.team.cost.update.v1", { id: `${flat}.nope`, amount: 1 }, "not here any more");
  });
  it("says why in a personal workspace, without a connection, and for who may only look", async () => {
    asha.now({ online: false });
    await refused("sharedcosts.team.cost.add.v1", { group: "Flat", what: "X", amount: 1 }, "Mini cannot reach your team just now");
    asha.now({ online: true });
    asha.go("personal");
    await refused("sharedcosts.team.cost.add.v1", { group: "Flat", what: "X", amount: 1 }, "no team in a personal workspace");
    asha.go("team");
    shell.mini.collab = team.person("u4", "Vic", "viewer").collab;
    await refused("sharedcosts.team.cost.add.v1", { group: "Flat", what: "X", amount: 1 }, "not change it");
  });
  it("asks the person first, with the inputs of the action it stands for", () => {
    for (const [id, of] of Object.entries(TEAM_ACTIONS)) {
      const a = manifest.actions.find((x) => x.id === id), b = manifest.actions.find((x) => x.id === of);
      expect(a).toMatchObject({ handler: "ui", sideEffect: "external" });
      expect([Object.keys(a?.input.properties ?? {}), a?.input.required]).toEqual([Object.keys(b?.input.properties ?? {}), b?.input.required]);
    }
  });
});
