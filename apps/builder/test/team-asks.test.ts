// Apps that someone in the team asks for: who may say what about an ask, and what the list makes of it.
import { describe, expect, it } from "vitest";
import { openTeamApps, type TeamApps } from "../src/core/teamApps";
import { askLine, changesFor, makingLine, MAX_ASK } from "../src/core/teamAsks";
import { fakeTeam } from "./fakeTeam";

async function three() {
  const team = fakeTeam(), open = async (id: string, name: string) => (await openTeamApps(team.person(id, name))) as TeamApps;
  return { team, asha: await open("ua", "Asha"), ben: await open("ub", "Ben"), chen: await open("uc", "Chen") };
}
const page = { header: { name: "Keys", description: "", icon: "", permissions: [] }, html: "<!doctype html><html><head><title>Keys</title></head><body>Keys</body></html>" };

describe("suggesting a change to an app that the team uses", () => {
  const app = "com.acme.sales-0a1b2c";
  it("stays with that app, until whoever keeps it says that the change is in it", async () => {
    const { asha, ben, chen } = await three();
    await ben.ask("A due date on every deal", { app, name: "Sales" });
    const [ask] = asha.asks();
    expect(ask).toMatchObject({ text: "A due date on every deal", by: "Ben", about: { app, name: "Sales" }, makers: [] });
    expect(ask.answer).toBeUndefined();
    await chen.want(ask.id, true);
    expect(changesFor(asha.asks(), app).map((a) => a.id)).toEqual([ask.id]);
    expect(changesFor(asha.asks(), "com.acme.other-0a1b2c")).toEqual([]);
    // One's own suggestion is no news to oneself.
    expect(changesFor(ben.asks(), app)).toEqual([]);
    await asha.tell(ask.id, "P-1", { in: true });
    expect(ben.asks()[0]).toMatchObject({ answer: { is: "in", by: "Asha", mine: false }, mine: true });
    expect(makingLine(ben.asks()[0])).toBe("Asha says that it is in the newest version");
    expect(makingLine(asha.asks()[0])).toBe("You say that it is in the newest version");
    expect(changesFor(asha.asks(), app)).toEqual([]);
    // Nobody waits for an app to be made.
    expect(asha.waitingFor("P-1")).toEqual([]);
  });
  it("says that it is worked on, or why it will not be for now, and takes the newest word", async () => {
    const { team, asha, ben, chen } = await three();
    await ben.ask("A due date on every deal", { app, name: "Sales" });
    const id = asha.asks()[0].id, line = () => makingLine(ben.asks()[0]);
    await asha.tell(id, "P-1", { doing: true });
    expect(line()).toBe("Asha is working on it");
    expect(changesFor(asha.asks(), app)).toHaveLength(1);
    await asha.tell(id, "P-1", { no: "After the stock count" });
    expect(line()).toBe("Asha says not now: After the stock count");
    expect(changesFor(asha.asks(), app)).toEqual([]);
    await chen.tell(id, "P-7", { in: true });
    expect(line()).toBe("Chen says that it is in the newest version");
    // Ben still sees it go wrong and says so: what was answered before that is over.
    team.put("team-apps", id, "ub", { v: 1, text: "Still no due date", by: "Ben", about: { app, name: "Sales" }, kind: "problem" });
    expect(asha.asks()[0]).toMatchObject({ text: "Still no due date", problem: true });
    expect(asha.asks()[0].answer).toBeUndefined();
    expect(changesFor(asha.asks(), app)).toHaveLength(1);
  });
  it("takes an app only by a proper id and name, and a finished change only for a suggestion", async () => {
    const { team, asha, ben } = await three();
    await ben.ask("Bigger", { app: "../x", name: "Sales" });
    expect(asha.asks()[0]).toMatchObject({ text: "Bigger" }); expect(asha.asks()[0].about).toBeUndefined();
    await asha.tell(asha.asks()[0].id, "P-1", { in: true });
    expect(ben.asks()[0].makers).toEqual([]);
    team.put("team-apps", "ask~zz~uc", "uc", { v: 1, text: "Odd", by: "Chen", about: { app, name: { a: 1 } } });
    expect(asha.asks().find((a) => a.text === "Odd")?.about).toBeUndefined();
  });
});

describe("asking the team for an app", () => {
  it("says what is needed, who else wants it and who makes it, and leads to the app once it is shown", async () => {
    const { asha, ben, chen } = await three();
    await asha.ask("  Who has\u0000which key  ");
    const [ask] = ben.asks();
    expect(ask).toMatchObject({ text: "Who has which key", by: "Asha", mine: false, wanted: false, wants: [], makers: [] });
    expect(asha.asks()[0]).toMatchObject({ by: "You", mine: true });
    await ben.want(ask.id, true); await chen.want(ask.id, true); await ben.want(ask.id, true);
    expect(ben.asks()[0]).toMatchObject({ wanted: true, wants: ["You", "Chen"] });
    expect(asha.asks()[0].wants).toEqual(["Ben", "Chen"]);
    await chen.want(ask.id, false);
    await ben.making(ask.id, "P-1");
    expect(asha.asks()[0]).toMatchObject({ wants: ["Ben"], makers: [{ by: "Ben", mine: false }] });
    expect(ben.waitingFor("P-1")).toEqual(["Asha"]); expect(ben.waitingFor("P-2")).toEqual([]); expect(asha.waitingFor("P-1")).toEqual([]);
    await ben.show({ projectId: "P-1", name: "Keys", about: "", number: 1, page });
    expect(asha.asks()[0].makers[0].app).toMatchObject({ name: "Keys", by: "Ben" });
    await ben.takeBack(ben.keyOf("P-1"));
    expect(asha.asks()[0].makers).toEqual([{ by: "Ben", mine: false }]);
    await ben.making(ask.id, null);
    expect(asha.asks()[0].makers).toEqual([]);
  });
  it("puts what was made for the person first, then what most people want", async () => {
    const { asha, ben, chen } = await three();
    await asha.ask("One"); await asha.ask("Two"); await ben.ask("Three");
    const id = (text: string) => asha.asks().find((a) => a.text === text)?.id ?? "";
    expect(asha.asks().map((a) => a.text)).toEqual(["Three", "Two", "One"]);
    await chen.want(id("One"), true);
    expect(asha.asks().map((a) => a.text)).toEqual(["One", "Three", "Two"]);
    await ben.making(id("Two"), "p"); await ben.show({ projectId: "p", name: "Keys", about: "", number: 1, page });
    expect(asha.asks().map((a) => a.text)).toEqual(["Two", "One", "Three"]);
    expect(chen.asks().map((a) => a.text)).toEqual(["One", "Three", "Two"]);
  });
  it("lets only the person who asked take it back, with everything said to it", async () => {
    const { team, asha, ben } = await three();
    await asha.ask("One"); await asha.ask("Two");
    const [two, one] = ben.asks();
    await ben.want(one.id, true); await ben.making(one.id, "p"); await ben.want(two.id, true);
    await ben.unask(one.id);
    expect(asha.asks()).toHaveLength(2);
    await asha.unask(one.id);
    expect([...team.of("team-apps").keys()].sort()).toEqual([two.id, `want~${two.id}~ub`].sort());
    // Gone meanwhile: nothing is left behind for an ask that nobody sees.
    await ben.making(one.id, "p");
    expect(team.of("team-apps").size).toBe(2);
  });
  it("puts an ask that was taken back in its place again", async () => {
    const { asha, ben } = await three();
    await asha.ask("One");
    const one = asha.asks()[0];
    expect(await ben.unask(one.id)).toBeUndefined();
    const back = await asha.unask(one.id);
    expect(ben.asks()).toEqual([]);
    await back?.();
    expect(ben.asks()).toMatchObject([{ id: one.id, text: "One", by: "Asha" }]);
  });
  it("asks for nothing without words, and cuts what is too long", async () => {
    const { asha } = await three();
    await asha.ask(" \n ");
    expect(asha.asks()).toEqual([]);
    await asha.ask("x".repeat(900));
    expect(asha.asks()[0].text).toHaveLength(MAX_ASK);
  });
  it("leaves out what is under another person's name, or says something else than it is", async () => {
    const { team, asha, ben } = await three(), put = (id: string, by: string, v: unknown) => team.put("team-apps", id, by, v);
    put("ask~x1~ua", "ub", { v: 1, text: "Not hers", by: "Asha" });
    put("ask~x2~ub", "ub", { v: 1, text: 7, by: "Ben" }); put("ask~../x~ub", "ub", { v: 1, text: "Odd id", by: "Ben" });
    expect(asha.asks()).toEqual([]);
    await asha.ask("One");
    const [{ id }] = asha.asks();
    // Chen's word written by Ben, a second word from Ben, his about another ask, Asha for herself, and an app that is not his.
    put(`want~${id}~uc`, "ub", { v: 1, ask: id, by: "Chen" }); put(`want~${id}~ub~2`, "ub", { v: 1, ask: id, by: "Ben" }); put(`want~${id}~ub`, "ub", { v: 1, ask: "ask~x9~ua", by: "Ben" });
    put(`want~${id}~ua`, "ua", { v: 1, ask: id, by: "Asha" }); put(`make~${id}~ub`, "ub", { v: 1, ask: id, by: "Ben", as: "app~p~uc" });
    expect(ben.asks()[0]).toMatchObject({ wants: [], makers: [] });
    await asha.want(id, true);
    expect(asha.asks()[0].wanted).toBe(false);
  });
  it("says it in words", () => {
    expect(askLine({ wants: [] })).toBe("");
    expect(askLine({ wants: ["You"] })).toBe("You want it too");
    expect(askLine({ wants: ["Ben"] })).toBe("Ben wants it too");
    expect(askLine({ wants: ["You", "Ben"] })).toBe("You and Ben want it too");
    expect(askLine({ wants: ["Ben", "Chen", "Dev", "Eli"] })).toBe("Ben, Chen and 2 more want it too");
    expect(makingLine({ makers: [{ by: "You", mine: true }] })).toBe("You are making it");
    expect(makingLine({ makers: [{ by: "Ben", mine: false }] })).toBe("Ben is making it");
  });
});
