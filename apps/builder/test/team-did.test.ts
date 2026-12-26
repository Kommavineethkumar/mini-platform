// What the team's "What changed" list says of a shown app (docs/design/builder-team-apps.md): after it reached the team, in words
// that hold nothing anyone wrote, nothing for taking something back, and no name of an app that is not shown any more.
import { DID_MAX } from "@mini/types/sharedItem";
import { describe, expect, it } from "vitest";
import { openTeamApps, type TeamApps } from "../src/core/teamApps";
import { tellingTeam } from "../src/core/teamDid";
import { fakeTeam } from "./fakeTeam";

const page = (w: string) => ({ header: { name: "Keys", description: "", icon: "check", permissions: [] }, html: `<!doctype html><html><head><title>Keys</title></head><body><h1>${w}</h1></body></html>` }) as never;
async function two() {
  const team = fakeTeam(), told: string[] = [], gone: string[] = [];
  const open = async (id: string, name: string) => tellingTeam(await openTeamApps(team.person(id, name)) as TeamApps, (key, words) => told.push(`${name}, ${key.split("~")[2]}: ${words}`), (key) => gone.push(key));
  const asha = await open("ua", "Asha"), ben = await open("ub", "Ben");
  const show = (number: number, w: string, over = {}) => asha.show({ projectId: "p1", name: "Keys", about: "", number, page: page(w), ...over });
  return { asha, ben, show, key: asha.keyOf("p1"), told, gone, heard: () => told.splice(0) };
}

describe("what the team is told", () => {
  it("says which version was shown, and nothing when only the page was sent again", async () => {
    const { show, heard } = await two();
    await show(2, "One"); expect(heard()).toEqual(["Asha, ua: showed it to the team"]);
    await show(3, "Two", { changed: "A secret plan" }); expect(heard()).toEqual(["Asha, ua: showed version 3"]);
    await show(3, "Two"); expect(heard()).toEqual([]);
    await show(3, "Two", { question: "Is it clear?" }); expect(heard()).toEqual(["Asha, ua: asked the team about it"]);
    // Undone and made another way: the same number, and another version.
    await show(3, "Two, another way"); expect(heard()).toEqual(["Asha, ua: showed version 3"]);
    await show(4, "Three", { other: { number: 3, page: page("Two") } }); expect(heard()).toEqual(["Asha, ua: asked which version people prefer"]);
  });
  it("tells comments, answers and picks without a word of theirs, and not when they are taken back", async () => {
    const { asha, ben, show, key, gone, heard } = await two();
    await show(4, "Three", { other: { number: 3, page: page("Two") } }); heard();
    const app = ben.list()[0];
    await ben.say(app, "The door code is 4711"); await ben.answer(app, false); await ben.answer(app, true); await ben.answer(app, null);
    expect(heard()).toEqual(["Ben, ua: commented", "Ben, ua: wants changes in version 4", "Ben, ua: thinks version 4 looks good"]);
    await ben.pick(app, app.other?.version ?? ""); await ben.pick(app, null);
    expect(heard()).toEqual(["Ben, ua: prefers version 3"]);
    const [said] = asha.comments(key);
    await asha.reply(app, said, "Moved"); await asha.setDone(said.id, true); await asha.setDone(said.id, false); await asha.setDone(said.id, true, 5);
    expect(heard()).toEqual(["Asha, ua: answered a comment", "Asha, ua: dealt with a comment"]);
    await ben.unsay(said.id); expect(gone).toEqual([]);
    await asha.takeBack(key);
    expect(heard()).toEqual([]); expect(gone).toEqual([key]);
  });
  it("tells of a suggestion on the app it is for once that has it, and of handing over", async () => {
    const { asha, ben, show, key, heard } = await two();
    await show(2, "One"); heard();
    const app = ben.list()[0];
    await ben.show({ projectId: "b1", name: "Keys", about: "", number: 2, page: page("Ben's"), of: { app: key, number: app.number, version: app.version, at: app.at } as never });
    expect(heard()).toEqual(["Ben, ub: suggested a version"]);
    await asha.setUsed(asha.suggested(key)[0], 3);
    expect(heard()).toEqual(["Asha, ua: used a suggested version"]);
    await asha.offerHand(key, "I am on leave"); await ben.takeHand(key, "b2");
    expect(heard()).toEqual(["Asha, ua: asked who can carry on with it", "Ben, ua: carries on with it"]);
    await asha.keepHand(key); expect(heard()).toEqual(["Asha, ua: carries on with it after all"]);
    await asha.say(asha.list().find((x) => x.key === key) as never, "Sort by floor"); heard();
    const todo = ben.comments(key).at(-1) as never;
    await ben.takeWork(todo); expect(heard()).toEqual(["Ben, ua: is doing what a comment asks for"]);
    await ben.leaveWork((todo as { id: string }).id); expect(heard()).toEqual([]);
  });
  it("says nothing of what did not reach the team", async () => {
    const { ben, show } = await two(), told: string[] = [];
    await show(2, "One");
    const away = tellingTeam({ ...ben, say: async () => { throw new Error("Your team didn't get this."); } }, (_, words) => told.push(words));
    await expect(away.say(ben.list()[0], "Hello")).rejects.toThrow("didn't get this");
    expect(told).toEqual([]);
  });
  it("fits in the line Mini has for it", async () => {
    const { asha, ben, show, told } = await two();
    await show(99_999, "One", { other: { number: 99_998, page: page("Two") } }); await show(99_999, "One");
    const app = ben.list()[0];
    await ben.answer(app, true); await ben.answer(app, false); await asha.offerHand(app.key, "");
    for (const t of told) expect(t.split(": ")[1].length).toBeLessThanOrEqual(DID_MAX);
  });
});
