// A shared chore changed by the agent: the same entries the buttons write, in a room opened for one request and closed after it.
import { beforeEach, describe, expect, it, vi } from "vitest";
import manifest from "../manifest.json";
import { createTeam } from "./teamRoom";

const shell = vi.hoisted(() => ({ collab: undefined as unknown, did: [] as string[] }));
vi.mock("@mini/sdk", () => ({ mini: { get collab() { return shell.collab; }, shared: { show: () => {}, did: (w: string) => { shell.did.push(w); } } } }));
import { addDays, localDay } from "../src/days";
import { show } from "../src/told";
import { addTeamChore, changeTeamChore, DOES, TEAM_ADD, TEAM_CHANGE } from "../src/teamAction";
import { ROOM } from "../src/shared";

const team = createTeam(), today = localDay(Date.now()), day = (n: number) => addDays(today, n);
const facts = (name: string, last: number) => ({ v: 1, name, every: 1, unit: "week", log: [day(last)] });
const held = () => Object.fromEntries(team.all(ROOM).map((e) => [e.id, e.value]));
const refused = async (input: unknown, says: string) => { const was = held(); await expect(changeTeamChore(input), JSON.stringify(input)).rejects.toThrow(says); expect(held()).toEqual(was); };

beforeEach(() => {
  team.reset(); team.say(team.scope()); shell.collab = team.collab; shell.did = [];
  team.put(ROOM, "asha", "c:bins1", facts("Take out the bins", -9));
  team.put(ROOM, "asha", "c:plants1", facts("Water the plants", -8));
  team.put(ROOM, "asha", "t:bins1:asha", { name: "Asha", since: 2 });
  team.put(ROOM, "me1", "t:bins1:me1", { name: "Ben", since: 1 });
});

describe("a shared chore, changed by the agent", () => {
  it("marks one done for the person, says who sees it, and takes it back", async () => {
    show({ key: "chores", title: "Chores" });
    const r = await changeTeamChore({ do: "done", name: "bins", note: "Used the last bag" });
    expect(r).toMatchObject({ place: "Flat 4", message: "Marked “Take out the bins” done. Everyone in Flat 4 can see it.", chore: { key: "bins1", lastDone: today, lastDoneBy: ["You"], turn: "Asha" } });
    expect(held()[`d:bins1:${today}:me1`]).toEqual({ name: "Ben", note: "Used the last bag" });
    // It is not what the person does on this page, so teammates are not told that it is.
    expect(shell.did).toEqual([]);
    show(null);
    expect((await changeTeamChore({ do: "not-done", key: "bins1" })).message).toBe("Took back that “Take out the bins” was done today. Everyone in Flat 4 can see it.");
    expect(held()[`d:bins1:${today}:me1`]).toBeUndefined();
    await refused({ do: "not-done", key: "bins1" }, "did not mark “Take out the bins” done today");
  });
  it("takes a day by its word, to mark one done and to take that back", async () => {
    expect((await changeTeamChore({ do: "done", name: "bins", date: "yesterday" })).message).toMatch(/^Marked “Take out the bins” done on /);
    expect(held()[`d:bins1:${day(-1)}:me1`]).toBeDefined();
    await changeTeamChore({ do: "not-done", name: "bins", date: "yesterday" });
    expect(held()[`d:bins1:${day(-1)}:me1`]).toBeUndefined();
  });
  it("takes someone who left out of the turns, and they can join again", async () => {
    await changeTeamChore({ do: "done", name: "bins" });
    const r = await changeTeamChore({ do: "take-out", name: "bins", person: "asha" });
    expect(r).toMatchObject({ message: "Asha does not take turns on “Take out the bins” any more. They can join again. Everyone in Flat 4 can see it.", chore: { turn: "You", takeTurns: ["You"] } });
    await refused({ do: "take-out", name: "bins", person: "asha" }, "Nobody else takes turns");
    team.put(ROOM, "asha", "t:bins1:asha", { name: "Asha", since: 7 });
    await refused({ do: "take-out", name: "bins" }, "Say who no longer takes turns, by name. Taking turns: Asha.");
  });
  it("puts one off and back, by a while or to a day", async () => {
    expect((await changeTeamChore({ do: "put-off", name: "plants", by: "week" })).chore).toMatchObject({ due: day(7) });
    await changeTeamChore({ do: "put-off", name: "plants", date: day(2) });
    expect(held()["c:plants1"]).toMatchObject({ putOff: { to: day(2) } });
    await changeTeamChore({ do: "not-put-off", name: "plants" });
    expect(held()["c:plants1"]).not.toHaveProperty("putOff");
    for (const [input, says] of [[{}, "Say how long"], [{ by: "week", date: day(2) }, "Give one of them"], [{ by: "year" }, "Say how long"], [{ date: day(-1) }, "after today"]] as const) await refused({ do: "put-off", name: "plants", ...input }, says);
    await refused({ do: "not-put-off", name: "plants" }, "is not put off");
  });
  it("speaks for the person alone: on it, help, a note, turns and days away, each with its way back", async () => {
    await changeTeamChore({ do: "on-it", name: "bins" });
    expect(held()["o:bins1:me1"]).toMatchObject({ name: "Ben", day: today });
    await changeTeamChore({ do: "not-on-it", name: "bins" });
    expect((await changeTeamChore({ do: "ask-for-help", name: "bins", note: "Back is sore" })).chore).toMatchObject({ asksForHand: { name: "You", note: "Back is sore" } });
    await changeTeamChore({ do: "stop-asking", name: "bins" });
    expect((await changeTeamChore({ do: "pass-turn", name: "bins", person: "ash" })).message).toContain("to Asha.");
    expect(held()["t:bins1:me1"]).toMatchObject({ to: { id: "asha" } });
    await changeTeamChore({ do: "leave-note", name: "bins", note: "New bags are in the hall" });
    expect(held()["n:bins1:me1"]).toMatchObject({ note: "New bags are in the hall" });
    await changeTeamChore({ do: "remove-note", name: "bins" });
    await changeTeamChore({ do: "join", name: "plants" });
    await changeTeamChore({ do: "leave", name: "plants" });
    const away = await changeTeamChore({ do: "away", until: day(5) });
    expect(held()["a:me1"]).toEqual({ name: "Ben", times: [{ from: today, until: day(5) }] });
    expect(away.message).toContain("Their turns are passed over until then.");
    await changeTeamChore({ do: "not-away" });
    expect(Object.keys(held()).filter((k) => k.endsWith(":me1"))).toEqual(["t:bins1:me1"]);
  });
  it("offers help only where someone asks for it", async () => {
    await refused({ do: "help", name: "plants" }, "Nobody asks for a hand");
    team.put(ROOM, "me1", "t:bins1:me1", { name: "Ben", since: 9 });
    team.put(ROOM, "asha", "t:bins1:asha", { name: "Asha", since: 2, ask: { round: day(-9) } });
    expect((await changeTeamChore({ do: "help", name: "bins" })).message).toBe("The person does “Take out the bins” this time for Asha. Everyone in Flat 4 can see it.");
    await changeTeamChore({ do: "stop-helping", name: "bins" });
    expect(held()).not.toHaveProperty("y:bins1:me1");
  });
  it("changes nothing for what it cannot tell apart or what is not so", async () => {
    for (const [input, says] of [
      [undefined, "Say what to do"], [{ do: "delete", name: "bins" }, "Say what to do"], [{ do: "done" }, "Say which chore"], [{ do: "done", name: "roof" }, "no chore called “roof”"], [{ do: "done", key: "gone1" }, "not shared any more"],
      [{ do: "done", name: "bins", date: day(3) }, "has not come yet"], [{ do: "leave-note", name: "bins" }, "Write what the next person"], [{ do: "away" }, "Give the day they are back"], [{ do: "ask-for-help", name: "plants" }, "not the person's turn"],
      [{ do: "pass-turn", name: "bins" }, "It can go to Asha"], [{ do: "pass-turn", name: "plants", person: "Asha" }, "not the person's turn"], [{ do: "join", name: "bins" }, "already"], [{ do: "leave", name: "plants" }, "does not take turns"],
      [{ do: "stop-asking", name: "bins" }, "does not ask"], [{ do: "stop-helping", name: "bins" }, "does not do"], [{ do: "not-on-it", name: "bins" }, "is not on"], [{ do: "remove-note", name: "bins" }, "has no note"],
    ] as const) await refused(input, says);
  });
  it("adds one for everyone, with its parts, and not one that is there already", async () => {
    const r = await addTeamChore({ name: "Clean the oven", rhythm: "every 3 months", parts: ["Racks", "Door"] });
    expect(r).toMatchObject({ message: "Added “Clean the oven” to the chores that Flat 4 shares. Nobody takes turns on it until they join it themselves.", chore: { name: "Clean the oven", parts: [{ name: "Racks" }, { name: "Door" }] } });
    await expect(addTeamChore({ name: "clean the oven", rhythm: "weekly" })).rejects.toThrow("already is a shared chore");
    for (const bad of [{ rhythm: "weekly" }, { name: "X" }, { name: "X", rhythm: "weekly", parts: "Racks" }]) await expect(addTeamChore(bad)).rejects.toMatchObject({ code: "invalid_input" });
  });
  it("says why where there is no team, no connection or no right to change it, and leaves no room open", async () => {
    team.state.refuse = Object.assign(new Error("raw"), { collabCode: "collab_offline" });
    await refused({ do: "done", name: "bins" }, "Mini cannot reach your team just now");
    team.state.refuse = undefined;
    team.state.unreachable = true;
    await refused({ do: "done", name: "bins" }, "Mini cannot reach your team just now");
    team.state.unreachable = false;
    team.say(team.scope({ role: "viewer" }));
    await refused({ do: "done", name: "bins" }, "can look at these chores but not change them");
    team.say({ ...team.scope(), kind: "personal", self: undefined } as never);
    await refused({ do: "done", name: "bins" }, "no team in a personal workspace");
    team.say(team.scope());
    await changeTeamChore({ do: "done", name: "bins" });
    expect(team.open()).toBe(0);
  });
  it("waits for the team's newest list, and gives up without a connection", async () => {
    vi.useFakeTimers();
    try {
      team.state.status = "loading";
      const waiting = changeTeamChore({ do: "done", name: "bins" });
      await vi.advanceTimersByTimeAsync(500);
      team.setStatus("live");
      expect((await waiting).message).toContain("Marked");
      team.state.status = "offline";
      const never = expect(changeTeamChore({ do: "on-it", name: "plants" })).rejects.toThrow("Mini cannot reach your team");
      await vi.advanceTimersByTimeAsync(11_000);
      await never;
    } finally { vi.useRealTimers(); }
  });
  it("asks the person first, and offers every word it knows", () => {
    for (const id of [TEAM_CHANGE, TEAM_ADD]) expect(manifest.actions.find((a) => a.id === id)).toMatchObject({ handler: "ui", view: "main", sideEffect: "external" });
    expect((manifest.actions.find((a) => a.id === TEAM_CHANGE)?.input.properties as unknown as { do: { enum: string[] } } | undefined)?.do.enum).toEqual([...DOES]);
  });
});
