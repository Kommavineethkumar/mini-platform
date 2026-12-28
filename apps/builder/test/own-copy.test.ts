// What is said before a change takes a person's own copy away from the app that others have (src/core/ownCopy.ts).
import { describe, expect, it } from "vitest";
import { commit } from "../src/core/app/history";
import type { AppHeader } from "../src/core/app/format";
import { type Around, type BuiltWith, type CopiedFrom, apartBefore, firstOwn, onlyHere } from "../src/core/ownCopy";
import { openTeamBuild, type BuildChange, type BuildVersion } from "../src/core/teamBuild";
import type { TeamPage } from "../src/core/teamApps";
import { fakeTeam } from "./fakeTeam";

const v = (n: number, by: string, note: string): BuildVersion => ({ n, owner: `u${by}`, by, mine: by === "You", version: `sha${n}`, note, at: n, has: [] });
const c = (by: string, note: string): BuildChange => ({ n: 1, owner: `u${by}`, by, mine: false, version: `c${note}`, note, at: 1 });
const built = (over: Partial<BuiltWith> & { behind?: BuildVersion[]; changed?: boolean } = {}): Around => ({ built: {
  standing: { behind: over.behind ?? [], changed: over.changed ?? false, note: "", apart: false }, changes: over.changes ?? [], here: over.here ?? [], canAdd: over.canAdd ?? true,
} });
const app = { key: "j~habits~ua", by: "Asha", name: "Habits", number: 5, version: "five", changed: "Weeks start on Monday" };
const copy = (over: Partial<CopiedFrom> = {}): Around => ({ copy: { app, base: 3, newer: false, suggested: [], ...over } });

describe("an app that several people build", () => {
  it("lets a change through while nobody else has anything new", () => {
    expect(apartBefore("Make the title bigger", built())).toBeUndefined();
    expect(apartBefore("Make the title bigger", built({ changes: [c("Ben", "Add a due date")], here: [{ id: "ub", by: "Ben", hue: 1 }] }))).toBeUndefined();
  });
  it("says first what somebody added, once for each new version", () => {
    const one = apartBefore("Make the title bigger", built({ behind: [v(2, "Ben", "Add a due date")] }));
    expect(one).toMatchObject({ is: "newer", say: "Ben added “Add a due date”. Your app doesn't have it yet." });
    expect(one?.maybeThere).toBeUndefined();
    const told = new Set([one?.id ?? ""]);
    expect(apartBefore("Make the title bigger", built({ behind: [v(2, "Ben", "Add a due date")] }), told)).toBeUndefined();
    expect(apartBefore("Make the title bigger", built({ behind: [v(3, "Priya", "Sort by name"), v(2, "Ben", "Add a due date")] }), told)?.say).toBe("Priya and Ben added 2 changes. Your app doesn't have them yet.");
  });
  it("says that what is asked for may be there by now", () => {
    expect(apartBefore("Please add due dates to each habit", built({ behind: [v(3, "Priya", "Sort by name"), v(2, "Ben", "Bigger title; Add a due date")] }))).toMatchObject({ is: "newer", maybeThere: true, say: "Ben added “Bigger title; Add a due date”, which sounds like this. Your app doesn't have it yet." });
  });
  it("says nothing of what the person added themselves and took back", () => {
    expect(apartBefore("Make the title bigger", built({ behind: [v(2, "You", "Add a due date")] }))).toBeUndefined();
  });
  it("says that a teammate made the same, or is making it", () => {
    expect(apartBefore("Show a due date", built({ changes: [c("Ben", "Add a due date")] }))).toMatchObject({ is: "same", say: "Ben made “Add a due date”, which sounds like this. It isn't in the app yet.", see: { owner: "uBen" } });
    const now = apartBefore("Show a due date", built({ here: [{ id: "ub", by: "Ben", hue: 1, doing: "Due dates please" }] }));
    expect(now?.say).toBe("Ben is making “Due dates please” right now, which sounds like this.");
    expect(now?.see).toBeUndefined();
  });
  it("tells whose app changes only while it is still the same as theirs", () => {
    expect(onlyHere(undefined, built())).toBe("This changes only your app. The others can look at it, and get it when you add it.");
    expect(onlyHere(undefined, built({ canAdd: false }))).toBe("This changes only your app. The others keep theirs as it is.");
    expect(onlyHere(undefined, built({ changed: true }))).toBeUndefined();
  });
});

describe("a copy of an app that a teammate shows", () => {
  it("says first that the teammate shows a newer version, and what is new in it", () => {
    expect(apartBefore("Make the title bigger", copy())).toBeUndefined();
    expect(apartBefore("Make the title bigger", copy({ newer: true }))).toMatchObject({ is: "newer", say: "Asha shows version 5 of Habits now. Your copy has version 3.", more: "New in it: “Weeks start on Monday”. Bring it in first, so your change is made on the newest version." });
    expect(apartBefore("Let weeks start on a Monday", copy({ newer: true }))).toMatchObject({ maybeThere: true, say: "Asha's newer version may have this already: “Weeks start on Monday”." });
  });
  it("says that someone else suggested the same, and never the person's own", () => {
    const s = { key: "j~copy~up", by: "Priya", question: "A dark theme", mine: false, version: "p" };
    expect(apartBefore("Give it a dark theme", copy({ suggested: [s] }))).toMatchObject({ is: "same", say: "Priya suggested “A dark theme” to Asha, which sounds like this.", see: { app: "j~copy~up" } });
    expect(apartBefore("Give it a dark theme", copy({ suggested: [{ ...s, by: "You", mine: true }] }))).toBeUndefined();
  });
  it("knows the first change that is the copy's own", async () => {
    const header: AppHeader = { name: "Habits", description: "", icon: "check", permissions: [] }, html = (t: string) => `<!doctype html><html lang="en"><head><title>Habits</title></head><body><p>${t}</p></body></html>`;
    const start = await commit(undefined, { html: html("One"), header, ask: "Make my own copy of Habits by Asha.", status: "done" });
    expect(onlyHere(start, copy())).toBe("This changes only your copy. Asha's Habits stays as it is.");
    expect(firstOwn(start)).toBe(false);
    const mine = await commit(start, { html: html("Two"), ask: "Say two", status: "done" });
    expect(firstOwn(mine)).toBe(true);
    expect(onlyHere(mine, copy())).toBeUndefined();
    expect(firstOwn(await commit(mine, { html: html("Three"), ask: "Say three", status: "done" }))).toBe(false);
    // The teammate's newer version as it is takes the place of what the person had: the next change is the first again.
    const theirs = await commit(mine, { html: html("Four"), ask: "Use version 5 from Asha.", status: "done" });
    expect(firstOwn(theirs)).toBe(false);
    expect(onlyHere(theirs, copy())).toBeTruthy();
    expect(firstOwn(await commit(theirs, { html: html("Five"), ask: "Say five", status: "done" }))).toBe(true);
  });
});

describe("that people use the app, for those who build it with its maker", () => {
  const KEY = "j:a/o/w/p~p1~ua", page: TeamPage = { header: { name: "Habits", description: "", icon: "check", permissions: [] }, html: "<!doctype html><html><head><title>Habits</title></head><body></body></html>" };
  it("is heard from the maker's Builder, and from nobody else", async () => {
    const team = fakeTeam(), asha = await openTeamBuild(team.person("ua", "Asha"), KEY, { page, note: "A habit tracker" }), ben = await openTeamBuild(team.person("ub", "Ben"), KEY);
    expect(ben.used()).toBe(false);
    await ben.setUsed();
    expect(asha.used()).toBe(false);
    const room = [...team.rooms.keys()].find((k) => k.startsWith("team-build-")) ?? "";
    team.put(room, "used", "ub", { v: 1, used: true });
    expect(asha.used()).toBe(false);
    await asha.setUsed().catch(() => {});
    expect(team.of(room).get("used")?.by).toBe("ua");
    expect(ben.used()).toBe(true);
  });
});
