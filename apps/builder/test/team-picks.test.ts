// Two versions beside each other: what the team is sent, whose word counts, and what is said about it.
import { describe, expect, it } from "vitest";
import type { AppHeader } from "../src/core/app/format";
import { commit, goTo } from "../src/core/app/history";
import { APPS_ROOM, openTeamApps, type Showing, type TeamApps } from "../src/core/teamApps";
import { otherPreferred, otherVersions, pickLines, type TeamPick } from "../src/core/teamPicks";
import type { AppDraft } from "../src/core/types";
import { teamNews } from "../src/ui/useTeamApps";
import { fakeTeam } from "./fakeTeam";

const header: AppHeader = { name: "Habits", description: "", icon: "", permissions: [] };
const page = (body: string) => ({ header, html: `<!doctype html><html><head><title>Habits</title></head><body>${body}</body></html>` });
const app = (o: Partial<Showing> = {}): Showing => ({ projectId: "p1", name: "Habits", about: "", number: 5, page: page("<h1>List</h1>"), other: { number: 3, page: page("<h1>Grid</h1>") }, ...o });
async function three() {
  const team = fakeTeam(), [asha, ben, chen] = await Promise.all([["ua", "Asha"], ["ub", "Ben"], ["uc", "Chen"]].map(async ([id, name]) => await openTeamApps(team.person(id, name)) as TeamApps));
  return { team, asha, ben, chen };
}

describe("two versions of an app, for the team to choose from", () => {
  it("both arrive, and the second goes when the maker shows one", async () => {
    const { team, asha, ben } = await three();
    await asha.show(app());
    const [seen] = ben.list();
    expect(seen).toMatchObject({ number: 5, other: { number: 3 } });
    expect((await ben.page(seen)).html).toContain("List"); expect((await ben.page(seen, true)).html).toContain("Grid");
    await asha.show(app({ other: undefined }));
    expect(ben.list()[0].other).toBeUndefined();
    await expect(ben.page(ben.list()[0], true)).rejects.toThrow();
    expect(team.of("team-app-p1").size).toBe(1);
    // The same version twice is one.
    await asha.show(app({ other: { number: 3, page: page("<h1>List</h1>") } }));
    expect(ben.list()[0].other).toBeUndefined();
  });
  it("counts one word for each teammate, for this pair only, and none of the maker's", async () => {
    const { team, asha, ben, chen } = await three();
    await asha.show(app());
    const [seen] = ben.list(), other = seen.other?.version ?? "";
    await ben.pick(seen, seen.version); await ben.pick(seen, other); await chen.pick(seen, other); await asha.pick(seen, other);
    await ben.pick(seen, "f".repeat(64));
    expect(asha.picks(seen.key)).toMatchObject([{ by: "Ben", mine: false, number: 3, version: other }, { by: "Chen", number: 3 }]);
    expect(ben.picks(seen.key)[0]).toMatchObject({ by: "You", mine: true });
    team.put(APPS_ROOM, `pick~${seen.key}~ud`, "ub", { v: 1, app: seen.key, by: "Dana", number: 5, version: seen.version, over: other });
    expect(asha.picks(seen.key)).toHaveLength(2);
    await chen.pick(seen, null); await chen.pick(seen, null);
    expect(asha.picks(seen.key)).toHaveLength(1);
    // The same version beside another one is another question.
    await asha.show(app({ other: { number: 2, page: page("<h1>Table</h1>") } }));
    expect(asha.picks(seen.key)).toEqual([]);
    await asha.show(app({ number: 3, page: page("<h1>Grid</h1>"), other: { number: 5, page: page("<h1>List</h1>") } }));
    expect(asha.picks(seen.key)).toMatchObject([{ by: "Ben", number: 3 }]);
    await asha.takeBack(seen.key);
    expect([...team.of(APPS_ROOM).keys()].filter((k) => !k.endsWith("~ud"))).toEqual([]);
  });
  it("is said in whole sentences, what most people prefer first", () => {
    const pick = (by: string, number: number): TeamPick => ({ by, mine: by === "You", at: number, number, version: `v${number}` });
    expect(pickLines([])).toEqual([]);
    expect(pickLines([pick("Ben", 5), pick("Chen", 3), pick("You", 3)]).map((l) => l.text)).toEqual(["You and Chen prefer version 3.", "Ben prefers version 5."]);
    expect(pickLines([pick("You", 5)])[0].text).toBe("You prefer version 5.");
    const two = { version: "v3", other: { number: 5, version: "v5" } };
    expect(otherPreferred([pick("Ben", 3)], "v5", two)).toBe("Ben prefers version 3.");
    expect(otherPreferred([pick("Ben", 3), pick("Chen", 5)], "v5", two)).toBeUndefined();
    expect(otherPreferred([pick("Ben", 5)], "v5", two)).toBeUndefined();
    // A version from after the question is neither of the two.
    expect(otherPreferred([pick("Ben", 3)], "v6", two)).toBeUndefined();
    expect(teamNews([], [], 2, [], undefined, [pick("Ben", 3)])).toBe("Ben prefers version 3.");
    expect(teamNews([], [], 3, [], undefined, [pick("Ben", 3)])).toBeUndefined();
  });
  it("offers the versions that Builder still has, newest first and each once, also ones that were undone", async () => {
    let made: AppDraft | undefined;
    for (const [i, body] of ["A", "B", "C", "B", "D"].entries()) made = await commit(made, { ...page(body), ask: `Ask ${i + 1}`, status: "done" });
    expect(otherVersions(undefined)).toEqual([]);
    expect(otherVersions(made).map((v) => v.number)).toEqual([4, 3, 1]);
    expect(otherVersions(goTo(made as AppDraft, 2)).map((v) => [v.number, v.ask])).toEqual([[5, "Ask 5"], [4, "Ask 4"], [1, "Ask 1"]]);
  });
});
