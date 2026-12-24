// Apps shown to the team while they are being made: what goes into the rooms, what is taken from them, and whose word counts for what.
import { describe, expect, it, vi } from "vitest";
import type { AppHeader } from "../src/core/app/format";
import { snapshotSha } from "../src/core/app/history";
import { APPS_ROOM, openTeamApps, pagePieces, readPage, type Showing, type TeamApps } from "../src/core/teamApps";
import { fakeTeam } from "./fakeTeam";

const HEADER: AppHeader = { name: "Habits", description: "Tick what you did", icon: "", permissions: [] };
const page = (body: string) => ({ header: HEADER, html: `<!doctype html><html><head><title>Habits</title></head><body>${body}</body></html>` });
const PROJECT = "0F0F-aa";
const app = (o: Partial<Showing> = {}): Showing => ({ projectId: PROJECT, name: "Habits", about: "Tick what you did", number: 3, page: page("<h1>Habits</h1>"), ...o });
async function two() {
  const team = fakeTeam(), a = team.person("ua", "Asha"), b = team.person("ub", "Ben");
  const asha = (await openTeamApps(a)) as TeamApps, ben = (await openTeamApps(b)) as TeamApps;
  return { team, a, b, asha, ben };
}

describe("apps shown to the team", () => {
  it("has no team in a person's own copy, and opens no room there", async () => {
    const p = fakeTeam().person("ua", "Asha", { kind: "personal" });
    expect(await openTeamApps(p)).toBeNull(); expect(p.room).not.toHaveBeenCalled();
  });
  it("shows a teammate the app and its page, and nothing before it is shown", async () => {
    const { asha, ben, a } = await two();
    expect(ben.list()).toEqual([]);
    await asha.show(app({ question: "Is it\nclear?", mark: { glyph: "check", colour: "#112233" } }));
    const [shown] = ben.list();
    expect(shown).toMatchObject({ key: "app~0f0f-aa~ua", name: "Habits", about: "Tick what you did", by: "Asha", mine: false, number: 3, question: "Is it clear?", mark: { glyph: "check", colour: "#112233" } });
    expect(asha.list()[0]).toMatchObject({ by: "You", mine: true });
    expect(shown.version).toBe(await snapshotSha(app().page.html));
    expect((await ben.page(shown)).html).toContain("<h1>Habits</h1>");
    expect(a.room.mock.calls.every(([name]) => /^[a-z0-9][a-z0-9._-]{0,63}$/.test(name))).toBe(true);
  });
  it("sends a long page in pieces that keep every character whole, and puts it together again", async () => {
    const { asha, ben, team } = await two(), long = page(`<p>${"a😀".repeat(9000)}</p>`);
    await asha.show(app({ page: long }));
    const pieces = [...team.of("team-app-0f0f-aa").values()];
    expect(pieces.length).toBeGreaterThan(1);
    for (const p of pieces) { const { t } = p.value as { t: string }; expect(new TextDecoder().decode(new TextEncoder().encode(t))).toBe(t); expect(new TextEncoder().encode(JSON.stringify(p.value)).length).toBeLessThan(64 * 1024); }
    expect((await ben.page(ben.list()[0])).html).toContain("a😀".repeat(9000));
  });
  it("shows a new version in place of the old one, with no pieces of the old one left", async () => {
    const { asha, ben, team } = await two();
    await asha.show(app({ page: page("x".repeat(50_000)) })); await asha.show(app({ number: 4, page: page("<h1>New</h1>") }));
    expect(ben.list()).toHaveLength(1); expect(ben.list()[0].number).toBe(4);
    expect(team.of("team-app-0f0f-aa").size).toBe(1);
    expect((await ben.page(ben.list()[0])).html).toContain("<h1>New</h1>");
  });
  it("never shows a page that is not whole or not the maker's", async () => {
    const { asha, ben, team } = await two();
    await asha.show(app());
    const [id, piece] = [...team.of("team-app-0f0f-aa")][0];
    team.put("team-app-0f0f-aa", id, "ub", piece.value);
    await expect(ben.page(ben.list()[0])).rejects.toThrow("didn't arrive whole");
    team.put("team-app-0f0f-aa", id, "ua", { v: 1, t: "other" });
    await expect(ben.page(ben.list()[0])).rejects.toThrow("didn't arrive whole");
  });
  it("leaves out what is not under its writer's own name, or is not an app", async () => {
    const { asha, ben, team } = await two();
    await asha.show(app());
    const card = team.of(APPS_ROOM).get("app~0f0f-aa~ua")?.value as object;
    team.put(APPS_ROOM, "app~0f0f-aa~ua", "ub", { ...card, name: "Taken over" }); expect(ben.list()).toEqual([]);
    team.put(APPS_ROOM, "app~x~ub", "ub", { ...card, pieces: 900 }); team.put(APPS_ROOM, "app~y~ub", "ub", "nonsense"); expect(asha.list()).toEqual([]);
  });
  it("carries a comment on a part to the maker, and what the maker did about it back", async () => {
    const { asha, ben } = await two(); await asha.show(app());
    const [shown] = ben.list(), heard = vi.fn(), stop = asha.onChange(heard);
    await ben.say(shown, "  Make this bigger\n\n\n\nplease ", { label: "Button: Add habit", path: "main > button" });
    expect(heard).toHaveBeenCalled(); stop();
    const [said] = asha.comments(shown.key);
    expect(said).toMatchObject({ text: "Make this bigger\n\nplease", by: "Ben", mine: false, done: false, version: shown.version, part: { label: "Button: Add habit", path: "main > button" } });
    // Only the maker can say that it is dealt with.
    await ben.setDone(said.id, true); expect(ben.comments(shown.key)[0].done).toBe(false);
    await asha.setDone(said.id, true); expect(ben.comments(shown.key)[0].done).toBe(true);
    await asha.setDone(said.id, false); expect(ben.comments(shown.key)[0].done).toBe(false);
    // Nobody takes back what another person said.
    await asha.unsay(said.id); expect(asha.comments(shown.key)).toHaveLength(1);
    await ben.unsay(said.id); expect(asha.comments(shown.key)).toEqual([]);
  });
  it("sends no empty comment, and does not believe a done mark that is not the maker's", async () => {
    const { asha, ben, team } = await two(); await asha.show(app());
    const [shown] = ben.list();
    await ben.say(shown, " \n "); expect(ben.comments(shown.key)).toEqual([]);
    await ben.say(shown, "Nice"); const [c] = ben.comments(shown.key);
    team.put(APPS_ROOM, `done~${c.id}~ua`, "ub", { v: 1, app: shown.key }); expect(asha.comments(shown.key)[0].done).toBe(false);
  });
  it("takes the page, the card and the comments away when its maker stops showing it, and nothing else", async () => {
    const { asha, ben, team } = await two(); await asha.show(app()); await ben.show(app({ projectId: "other", name: "Trips" }));
    const mine = ben.list().find((a) => a.name === "Habits"); if (!mine) throw new Error("not shown");
    await ben.say(mine, "Nice"); await asha.setDone(asha.comments(mine.key)[0].id, true);
    await asha.takeBack(mine.key);
    expect(team.of("team-app-0f0f-aa").size).toBe(0); expect(ben.list().map((a) => a.name)).toEqual(["Trips"]); expect(team.of(APPS_ROOM).size).toBe(1);
    await expect(ben.page(mine)).rejects.toThrow("isn't shown any more");
  });
  it("says in words why the team did not get it", async () => {
    const { asha, team } = await two();
    for (const [code, words] of [["collab_forbidden", "not add to them"], ["collab_too_large", "as many apps as fit"], ["x", "Check your connection"]]) { team.state.refuse = code; await expect(asha.show(app())).rejects.toThrow(words); }
    team.state.refuse = undefined; team.state.status = "offline"; await expect(asha.show(app())).rejects.toThrow("You're offline");
  });
});

describe("a page on its way", () => {
  it("is cleaned when it arrives, and refused when it is not a page", () => {
    const sent = pagePieces({ header: HEADER, html: '<body><script src="https://example.com/x.js"></script><h1>Hi</h1></body>' }).join("");
    expect(readPage(sent)?.html).not.toContain("example.com"); expect(readPage(sent)?.html).toContain("<h1>Hi</h1>");
    for (const bad of ["", "{}", '{"v":1,"html":"","header":{}}', JSON.stringify({ v: 1, header: HEADER, html: "a".repeat(200_000) })]) expect(readPage(bad)).toBeUndefined();
  });
});
