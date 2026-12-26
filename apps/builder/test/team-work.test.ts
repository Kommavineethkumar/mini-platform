// Who does what about the team's comments (docs/design/builder-team-apps.md, "Sharing out what is left to do"): one person for each, for as
// long as they mean it, and what they suggest says which comments it answers.
import { describe, expect, it, vi } from "vitest";
import { commit } from "../src/core/app/history";
import { openTeamApps, type TeamApps } from "../src/core/teamApps";
import { answeredByUse, LAPSES_MS, readWork, workLine } from "../src/core/teamWork";
import { fakeTeam } from "./fakeTeam";

const page = (w: string) => ({ header: { name: "Keys", description: "", icon: "check", permissions: [] }, html: `<!doctype html><html><head><title>Keys</title></head><body><h1>${w}</h1></body></html>` });
async function three() {
  const team = fakeTeam(), open = async (id: string, name: string) => await openTeamApps(team.person(id, name)) as TeamApps;
  const asha = await open("ua", "Asha"), ben = await open("ub", "Ben"), chen = await open("uc", "Chen");
  await asha.show({ projectId: "p1", name: "Keys", about: "", number: 2, page: page("One") });
  const key = asha.keyOf("p1"), app = ben.list()[0];
  await chen.say(app, "Sort by floor"); await ben.say(app, "Bigger rows");
  const suggest = async (w: string, number: number) => { await ben.show({ projectId: "b1", name: "Keys", about: "", number, page: page(w), of: { app: key, number: 2, version: app.version } }); return ben.list().find((a) => a.key === ben.keyOf("b1")) as never; };
  return { team, asha, ben, chen, key, app, suggest };
}

describe("doing what a comment asks for", () => {
  it("is one person's, until they leave it, and the maker's tick ends it", async () => {
    const { asha, ben, chen, key } = await three(), [sort] = ben.comments(key);
    await ben.takeWork(sort);
    expect(asha.comments(key).map((c) => c.work && workLine(c.work))).toEqual(["Ben is doing this.", undefined]);
    expect(workLine(ben.comments(key)[0].work as never)).toBe("You are doing this.");
    await expect(chen.takeWork(sort)).rejects.toThrow("Ben already does this.");
    await chen.leaveWork(sort.id);
    expect(chen.comments(key)[0].work?.by).toBe("Ben");
    await ben.leaveWork(sort.id);
    expect(chen.comments(key)[0].work).toBeUndefined();
    await chen.takeWork(sort);
    await asha.setDone(sort.id, true, 3);
    expect(asha.comments(key).find((c) => c.id === sort.id)).toMatchObject({ done: true });
    expect(asha.comments(key).find((c) => c.id === sort.id)?.work).toBeUndefined();
  });
  it("goes to the first of two, needs a connection, and lapses when nothing comes of it", async () => {
    const { team, ben, chen, key } = await three(), [sort, rows] = ben.comments(key);
    team.put("team-apps", `work~${sort.id}~uc`, "uc", { v: 1, app: key, by: "Chen" });
    await expect(ben.takeWork(sort)).rejects.toThrow("Chen already does this.");
    // An entry under another person's name is nobody's word.
    team.put("team-apps", `work~${rows.id}~ub`, "uc", { v: 1, app: key, by: "Ben" });
    expect(chen.comments(key)[1].work).toBeUndefined();
    team.state.status = "offline";
    await expect(chen.takeWork(rows)).rejects.toThrow("You're offline");
    team.state.status = "live";
    const now = vi.spyOn(Date, "now").mockReturnValue(Date.now() + LAPSES_MS);
    try { expect(ben.comments(key)[0].work).toBeUndefined(); } finally { now.mockRestore(); }
  });
  it("says that a suggested version has it, for that version only", async () => {
    const { asha, ben, chen, key, suggest } = await three(), [sort, rows] = ben.comments(key);
    await ben.takeWork(sort); await ben.takeWork(rows);
    await ben.madeWork([sort], await suggest("By floor", 2));
    expect(asha.comments(key).map((c) => c.work && workLine(c.work))).toEqual(["In the version that Ben suggests.", "Ben is doing this."]);
    expect(workLine(ben.comments(key)[0].work as never)).toBe("In the version that you suggest.");
    await expect(chen.takeWork(sort)).rejects.toThrow("Ben already does this.");
    await suggest("Something else", 3);
    expect(asha.comments(key).map((c) => c.work && workLine(c.work))).toEqual(["Ben is doing this.", "Ben is doing this."]);
    // Once Ben's version goes, so does what was said of it; when Asha's does, all of it.
    await asha.takeBack(key);
    expect([...ben.comments(key), ...asha.comments(key)]).toEqual([]);
  });
  it("counts as answered once the maker used that version, and not after Undo", async () => {
    const { asha, ben, key, suggest } = await three(), [sort] = ben.comments(key);
    await ben.takeWork(sort);
    const version = await suggest("By floor", 2);
    await ben.madeWork([sort], version);
    let app = await commit(undefined, { html: page("One").html, header: page("One").header, ask: "Keys", status: "done", at: 1 });
    expect(answeredByUse(app, asha.comments(key))).toEqual([]);
    app = await commit(app, { html: page("By floor").html, ask: "Use the version that Ben suggested.", status: "done", at: 2 });
    await asha.setUsed(version, 2);
    expect(answeredByUse(app, asha.comments(key))).toEqual([sort.id]);
    expect(answeredByUse({ ...app, head: 0 }, asha.comments(key))).toEqual([]);
  });
  it("reads only what it knows", () => {
    expect(readWork({ v: 1, app: "app~p1~ua", by: "Ben", made: { app: "nothing", version: "x" } })).toEqual({ v: 1, app: "app~p1~ua", by: "Ben" });
    expect(readWork({ v: 2, app: "app~p1~ua", by: "Ben" })).toBeUndefined();
    expect(readWork({ v: 1, app: "p1", by: "Ben" })).toBeUndefined();
  });
});
