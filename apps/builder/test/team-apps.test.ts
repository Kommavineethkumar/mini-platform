// Apps shown to the team while they are being made: what goes into the rooms, what is taken from them, and whose word counts for what.
import { describe, expect, it, vi } from "vitest";
import { faceOf } from "../src/core/appIcon";
import type { AppHeader } from "../src/core/app/format";
import { commit, snapshotSha, undo, withApp } from "../src/core/app/history";
import { draftOf } from "../src/core/blueprints";
import { revive } from "../src/core/edit";
import { answerLines, beforePublish, olderAnswers, people } from "../src/core/teamAnswers";
import { APPS_ROOM, openTeamApps, pagePieces, readPage, type Showing, type TeamAnswer, type TeamApps } from "../src/core/teamApps";
import { teamCopy } from "../src/core/teamCopy";
import { threads } from "../src/ui/TeamComments";
import { aheadOf, asksMore, baseOf, keptPage, newSince, suggestTo, takenOut, whatChanged, withNewer, withSuggested } from "../src/core/teamSuggest";
import type { AppDraft, Draft } from "../src/core/types";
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
  it("puts a comment that was taken back in its place again, with the answers under it; nobody else can take it back", async () => {
    const { asha, ben } = await two();
    await asha.show(app());
    const shown = ben.list()[0];
    await ben.say(shown, "Bigger, please"); await asha.reply(shown, ben.comments(shown.key)[0], "How big?");
    const said = ben.comments(shown.key)[0];
    expect(await asha.unsay(said.id)).toBeUndefined();
    const back = await ben.unsay(said.id);
    expect(asha.comments(shown.key).map((c) => c.text)).toEqual(["How big?"]);
    await back?.();
    expect(asha.comments(shown.key).find((c) => c.text === "Bigger, please")).toMatchObject({ id: said.id, by: "Ben" });
    expect(asha.comments(shown.key).find((c) => c.text === "How big?")?.to).toBe(said.id);
  });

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
  it("keeps a person's own name beside You, for their picture", async () => {
    const { asha, ben } = await two();
    await asha.show(app());
    await ben.say(ben.list()[0], "Bigger title");
    const key = ben.list()[0].key;
    expect([asha.list()[0].by, asha.list()[0].face, ben.list()[0].by, ben.list()[0].face]).toEqual(["You", "Asha", "Asha", undefined]);
    expect([ben.comments(key)[0].by, ben.comments(key)[0].face, asha.comments(key)[0].by, asha.comments(key)[0].face]).toEqual(["You", "Ben", "Ben", undefined]);
  });
  it("says what is new in a version, as the maker wrote it, and drops it with the next one", async () => {
    const { asha, ben } = await two();
    await asha.show(app()); expect(ben.list()[0]).not.toHaveProperty("changed");
    await asha.show(app({ number: 5, page: page("<h1>New</h1>"), changed: ` Bigger title\n${"x".repeat(400)}` }));
    expect(ben.list()[0].changed).toMatch(/^Bigger title x+$/); expect(ben.list()[0].changed).toHaveLength(300);
    await asha.show(app({ number: 6, page: page("<h1>Newer</h1>") }));
    expect(ben.list()[0]).not.toHaveProperty("changed");
  });
  it("starts what is new with what was asked for since the version that the team has", async () => {
    let made: AppDraft | undefined;
    for (const [i, ask] of ["A habit tracker", "Make it blue.", "Sort the list", "Add a due date"].entries()) made = await commit(made, { ...page(String(i)), ask, status: "done", at: i });
    const at = (number: number) => ({ number, version: made?.turns[number - 1]?.sha ?? "" });
    expect(newSince(made, at(2))).toBe("Sort the list; Add a due date");
    expect(newSince(made, at(4))).toBe(""); expect(newSince(undefined, at(1))).toBe("");
    expect(newSince(made && undo(made), at(2))).toBe("Sort the list");
    expect(newSince(made && undo(made), at(4))).toBe("");
    // The team has version 4, which was undone and made again another way: the number is the same, and the ask after it is what is new.
    const other = made && await commit(undo(made), { ...page("another"), ask: "Add a start date", status: "done", at: 9 });
    expect(newSince(other, at(4))).toBe("Add a start date");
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
  it("keeps an answer to a comment with that comment, from either side", async () => {
    const { asha, ben, team } = await two();
    await asha.show(app()); const [card] = ben.list();
    await ben.say(card, "The title is small");
    await asha.reply(asha.list()[0], asha.comments(card.key)[0], " Bigger how? ");
    const [first, answer] = ben.comments(card.key);
    expect(answer).toMatchObject({ text: "Bigger how?", by: "Asha", to: first.id });
    // An answer to an answer stands under the same comment, and an empty one is not sent.
    await ben.reply(card, answer, "Twice"); await ben.reply(card, answer, "  ");
    expect(ben.comments(card.key).map((c) => c.to)).toEqual([undefined, first.id, first.id]);
    expect(threads(ben.comments(card.key)).map((t) => [t.c.text, t.replies.map((r) => r.text)])).toEqual([["The title is small", ["Bigger how?", "Twice"]]]);
    // What it answers is another person's word: anything but a comment's id is left out.
    team.put(APPS_ROOM, "say~zz~ux", "ux", { v: 1, app: card.key, text: "Odd", by: "X", number: 3, version: card.version, to: "../../etc" });
    expect(ben.comments(card.key).at(-1)).not.toHaveProperty("to");
    // When the comment is deleted, what was said under it still stands.
    await ben.unsay(first.id);
    expect(threads(ben.comments(card.key)).map((t) => t.c.text)).toEqual(["Bigger how?", "Twice", "Odd"]);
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
    team.state.refuse = undefined; await asha.show(app()); const mine = asha.list()[0], pieces = team.of("team-app-0f0f-aa").size;
    team.state.status = "offline"; await expect(asha.show(app())).rejects.toThrow("You are offline");
    // Taking it back half would leave the page with the team and no card to take it back from.
    await expect(asha.takeBack(mine.key)).rejects.toThrow("You are offline"); expect(asha.list()).toHaveLength(1); expect(team.of("team-app-0f0f-aa").size).toBe(pieces);
  });
});

describe("a page on its way", () => {
  it("is cleaned when it arrives, and refused when it is not a page", () => {
    const sent = pagePieces({ header: HEADER, html: '<body><script src="https://example.com/x.js"></script><h1>Hi</h1></body>' }).join("");
    expect(readPage(sent)?.html).not.toContain("example.com"); expect(readPage(sent)?.html).toContain("<h1>Hi</h1>");
    for (const bad of ["", "{}", '{"v":1,"html":"","header":{}}', JSON.stringify({ v: 1, header: HEADER, html: "a".repeat(200_000) })]) expect(readPage(bad)).toBeUndefined();
  });
});

describe("what the team thinks of an app", () => {
  it("has one answer for each person, for the version they looked at", async () => {
    const { asha, ben, team } = await two();
    await asha.show(app());
    const [seen] = ben.list();
    await ben.answer(seen, true); await ben.answer(seen, false);
    expect(asha.answers(seen.key)).toMatchObject([{ by: "Ben", mine: false, good: false, number: 3, version: seen.version }]);
    expect(ben.answers(seen.key)).toMatchObject([{ by: "You", mine: true }]);
    await asha.show(app({ number: 4, page: page("<h1>New</h1>") }));
    expect(asha.answers(seen.key)[0].version).not.toBe(asha.list()[0].version);
    await ben.answer(seen, null);
    expect(asha.answers(seen.key)).toEqual([]);
    await ben.answer(seen, null);
    // A second one under a made-up id, one in another person's name and the maker's own do not count.
    const value = { v: 1, app: seen.key, good: true, by: "Ben", number: 3, version: seen.version };
    team.put(APPS_ROOM, `answer~${seen.key}~extra~ub`, "ub", value);
    team.put(APPS_ROOM, `answer~${seen.key}~uc`, "ub", value);
    team.put(APPS_ROOM, `answer~${seen.key}~ua`, "ua", value);
    expect(asha.answers(seen.key)).toEqual([]);
  });
  it("goes when the app is not shown any more", async () => {
    const { asha, ben, team } = await two();
    await asha.show(app()); await ben.answer(ben.list()[0], true);
    await asha.takeBack(asha.list()[0].key);
    expect(team.of(APPS_ROOM).size).toBe(0);
  });
  it("is said in whole sentences, those who want changes first and older versions apart", () => {
    const a = (by: string, good: boolean, version = "new", number = 3, at = 1): TeamAnswer => ({ by, mine: by === "You", at, good, number, version });
    expect(answerLines([], "new")).toEqual([]);
    expect(answerLines([a("Ben", true), a("Chen", false), a("You", true)], "new")).toEqual([{ good: false, text: "Chen wants changes." }, { good: true, text: "You and Ben say it looks good." }]);
    expect(answerLines([a("You", false)], "new")[0].text).toBe("You want changes.");
    expect(people(["Ben", "Chen", "Dia"])).toBe("Ben, Chen and Dia");
    expect(people(["Ben", "Chen", "Dia", "Eve"])).toBe("Ben, Chen and 2 more");
    expect(olderAnswers([a("Ben", false, "old", 2, 5), a("Chen", true, "old", 1, 2), a("Dia", true)], "new")).toEqual(["Ben wanted changes in version 2.", "Chen said version 1 looks good."]);
    // Undo gives a number out again.
    expect(olderAnswers([a("Ben", false, "old", 2, 5), a("Chen", true, "old", 1, 2)], "new", 2)).toEqual(["Ben wanted changes in an earlier version 2.", "Chen said version 1 looks good."]);
    expect(beforePublish([a("Ben", false), a("Chen", true)], "new")).toBe("Ben wants changes in this version.");
    expect(beforePublish([a("Ben", true)], "new")).toBe("Ben says it looks good.");
    expect(beforePublish([a("Ben", true, "old")], "new")).toBeUndefined();
  });
});

describe("a version suggested for a teammate's app", () => {
  const HTML = (words: string) => page(words).html;
  async function suggested() {
    const t = await two();
    await t.asha.show(app());
    const [from] = t.ben.list();
    const copy = await teamCopy({ ...draftOf("focus"), projectId: "ben-1" }, from, await t.ben.page(from));
    const changed = withApp(copy, await commit(copy.app, { html: HTML("<h1>Better</h1>"), ask: "Make it better.", status: "done" }));
    await t.ben.show({ projectId: "ben-1", name: "Habits", about: "", number: 2, question: whatChanged(changed.app), page: { header: HEADER, html: HTML("<h1>Better</h1>") }, of: baseOf(changed) });
    return { ...t, from, changed };
  }
  it("a copy has the maker's icon, and its colour goes along when the person gives the app another", async () => {
    const coloured = (hex: string) => ({ header: { ...HEADER, icon: "bell" }, html: HTML("<h1>Habits</h1>").replace("</head>", `<style>:root{--accent:${hex}}</style></head>`) });
    const from = { name: "Habits", key: "k", number: 1, version: "v", by: "Asha", mine: false, about: "" };
    const plain = await teamCopy({ ...draftOf("focus"), projectId: "ben-1" }, { ...from, mark: { glyph: "bell", colour: "#0d7c74" } }, coloured("#0d7c74"));
    expect(faceOf(plain)).toMatchObject({ glyph: "bell", colour: "#0d7c74" });
    const violet = withApp(plain, await commit(plain.app, { ...coloured("#6d5efc"), ask: "Violet", status: "done" }));
    expect(faceOf(violet).colour).toBe("#6d5efc");
    // What the maker chose for the icon alone is not in the page, so the copy keeps that.
    const chosen = await teamCopy({ ...draftOf("focus"), projectId: "ben-1" }, { ...from, mark: { glyph: "star", colour: "#112233" } }, coloured("#0d7c74"));
    expect(faceOf(chosen)).toMatchObject({ glyph: "star", colour: "#112233" });
  });
  it("knows where a copy came from, also after it was stored, and whom it can be suggested to", async () => {
    const { ben, asha, from, changed } = await suggested();
    expect(changed.fromTeam).toEqual({ app: from.key, number: 3, version: from.version });
    expect(revive(JSON.parse(JSON.stringify(changed)), "focus").fromTeam).toEqual(changed.fromTeam);
    expect(revive({ ...changed, fromTeam: { app: "../x", number: 1, version: from.version } } as Draft, "focus").fromTeam).toBeUndefined();
    expect(suggestTo(changed, ben.list())?.by).toBe("Asha");
    expect(suggestTo(changed, asha.list())).toBeUndefined();
    expect(suggestTo({}, ben.list())).toBeUndefined();
  });
  it("is with the app it is for, and says once its maker has used it", async () => {
    const { asha, ben, from, changed } = await suggested();
    const [idea] = asha.suggested(from.key);
    expect(idea).toMatchObject({ by: "Ben", question: "Make it better", of: { app: from.key, number: 3 } });
    expect((await asha.page(idea)).html).toContain("<h1>Better</h1>");
    await ben.setUsed(idea, 4);
    expect(asha.suggested(from.key)[0].used).toBeUndefined();
    await asha.setUsed(idea, 4);
    const own = ben.list().find((a) => a.key === idea.key);
    expect(own?.used).toMatchObject({ number: 4, version: idea.version });
    // Asha has not shown it yet: the copy is ahead of what the team has, and there is nothing to bring into it.
    const [hers] = ben.list().filter((a) => a.key === from.key);
    expect(aheadOf(changed, hers, own)).toBe(true); expect(aheadOf(changed, hers)).toBe(false);
    expect(aheadOf(changed, { version: "7".repeat(64), at: (own?.used?.at ?? 0) + 1 }, own)).toBe(false);
    // She goes back to before it, and it is there to use again.
    let mine = await commit(undefined, { ...page("<h1>Habits</h1>"), ask: "Habits", status: "done" });
    mine = await commit(mine, { html: HTML("<h1>Better</h1>"), ask: "Use the version that Ben suggested.", status: "done" });
    const used = own?.used as NonNullable<typeof own>["used"] & object;
    expect(takenOut(mine, used)).toBe(false); expect(takenOut(undo(mine), used)).toBe(true); expect(takenOut(undefined, used)).toBe(false);
    expect(takenOut(mine, { ...used, both: true })).toBe(true);
    await ben.dropUsed(asha.suggested(from.key)[0]); expect(asha.suggested(from.key)[0].used).toBeDefined();
    await asha.dropUsed(asha.suggested(from.key)[0]); expect(ben.list().find((a) => a.key === idea.key)?.used).toBeUndefined();
    await asha.setUsed(idea, 4);
    // The next one starts from the version that the maker took.
    expect(baseOf(changed, own)).toEqual({ app: from.key, number: 4, version: idea.version });
    await ben.show({ projectId: "ben-1", name: "Habits", about: "", number: 3, page: page("<h1>Third</h1>"), of: baseOf(changed, own) });
    expect(asha.suggested(from.key)[0]).toMatchObject({ number: 3, of: { number: 4 } });
    expect(asha.suggested(from.key)[0].used).toBeUndefined();
  });
  it("is nobody's own app under another name, and not used on another person's word", async () => {
    const { asha, team, from } = await suggested();
    const [idea] = asha.suggested(from.key);
    team.put(APPS_ROOM, `used~${idea.key}~ua`, "ub", { v: 1, app: idea.key, number: 4, version: idea.version });
    expect(asha.suggested(from.key)[0].used).toBeUndefined();
    const mine = team.of(APPS_ROOM).get(from.key)?.value as object;
    team.put(APPS_ROOM, from.key, "ua", { ...mine, of: { app: "app~other~ua", number: 1, version: from.version } });
    expect(asha.list().find((a) => a.key === from.key)?.of).toBeUndefined();
  });
  it("becomes the maker's next version under the maker's own name and icon, and says what more it asks for", async () => {
    const { asha, from } = await suggested(), [idea] = asha.suggested(from.key);
    let mine = await commit(undefined, { html: HTML("<h1>Habits</h1>"), header: { ...HEADER, icon: "check" }, ask: "Habits", status: "done" });
    mine = await commit(mine, { html: HTML("<h1>Mine</h1>"), ask: "More", status: "done" });
    const got = { header: { ...HEADER, name: "Ben's habits", icon: "star", permissions: ["notify" as const] }, html: HTML("<h1>Better</h1>") };
    const next = await withSuggested(withApp(draftOf("focus"), mine), idea, got);
    expect(next.app?.header).toMatchObject({ name: "Habits", icon: "check", permissions: ["notify"] });
    expect(next.app?.turns.map((t) => t.ask)).toEqual(["Habits", "More", "Use the version that Ben suggested."]);
    expect(undo(next.app as AppDraft).html).toContain("<h1>Mine</h1>");
    const reaches = (...hosts: string[]) => ({ header: { ...HEADER, permissions: ["net.fetch" as const] }, html: HTML(`<script>${hosts.map((h) => `mini.fetch("https://${h}/x");`).join("")}</script>`) });
    expect(asksMore(reaches("api.weather.gov"), page("x"))).toContain("api.weather.gov");
    const more = asksMore(reaches("api.weather.gov", "example.org"), reaches("api.weather.gov"));
    expect(more).toContain("example.org"); expect(more).not.toContain("weather");
    expect(asksMore(page("x"), reaches("api.weather.gov"))).toBe("");
  });
  it("takes in the maker's newer version, starts from there, and goes back with Undo", async () => {
    const { from, changed } = await suggested();
    const newer = { ...from, number: 5, version: "5".repeat(64), changed: "Sorts by day" }, theirs = page("<h1>Fifth</h1>"), both = page("<h1>Fifth, better</h1>");
    const next = await withNewer({ ...changed, name: "Habits" }, newer, theirs, both, true);
    expect(next.app?.turns.at(-1)).toMatchObject({ ask: "Add what is new in version 5 from Asha.", say: "Asha says: Sorts by day\n\nWhat you changed is still in it. Undo brings back the version you had." });
    expect(baseOf(next)).toEqual({ app: from.key, number: 5, version: newer.version });
    expect(keptPage(next, newer.version)).toBe(theirs.html); expect(keptPage(next, from.version)).toBeUndefined();
    // Taking it in is not a change of their own; what they asked for before it still is, unless the maker's version took its place.
    expect(whatChanged(next.app)).toBe("Make it better");
    expect(whatChanged((await withNewer(changed, newer, theirs, theirs)).app)).toBe("");
    // Kept with the draft, with one page of the maker's however many were taken in.
    const third = await withNewer(next, { ...newer, number: 6, version: "6".repeat(64) }, page("<h1>Sixth</h1>"), page("<h1>Sixth, better</h1>"), true);
    const kept = revive(JSON.parse(JSON.stringify(third)), "focus");
    expect(kept.fromTeam).toEqual(third.fromTeam);
    expect(JSON.stringify(kept.fromTeam)).not.toContain("Fifth");
    // Undo goes back to a version without it, and so does what the copy has.
    const back = withApp(kept, undo(kept.app as AppDraft)), first = withApp(kept, undo(back.app as AppDraft));
    expect([kept, back, first].map((d) => baseOf(d)?.number)).toEqual([6, 5, 3]);
    expect(baseOf(first, { version: kept.app?.turns.at(-1)?.sha ?? "", of: { app: from.key, number: 6, version: "6".repeat(64) } })?.number).toBe(3);
    const on = withApp(first, await commit(first.app, { html: HTML("<h1>Other</h1>"), ask: "Another way", status: "done" }));
    expect(baseOf(on)).toEqual({ app: from.key, number: 3, version: from.version });
  });
  it("starts the note with what was asked for since the copy, whole asks only", async () => {
    let a = await commit(undefined, { html: HTML("1"), header: HEADER, ask: "Start", status: "done" });
    expect(whatChanged(a)).toBe(""); expect(whatChanged(undefined)).toBe("");
    for (const ask of ["x".repeat(150), "Bigger title.", "Blue\nbuttons"]) a = await commit(a, { html: HTML(ask), ask, status: "done" });
    expect(whatChanged(a)).toBe("Bigger title; Blue buttons");
    // What Builder worded itself reads as what is in the app now, also to somebody else.
    for (const ask of ["Change “Done” to “Finished”", "Add what Ben changed to my version.", "Change the colour to blue"]) a = await commit(a, { html: HTML(ask), ask, status: "done" });
    expect(whatChanged(a)).toBe("Bigger title; Blue buttons; “Done” is now “Finished”; What Ben changed; Change the colour to blue");
  });
});
