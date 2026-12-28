// Two people building one app together (docs/design/builder-team-apps.md): what each sees of the other's changes, and that nothing of
// either is lost, whoever adds first.
import { describe, expect, it } from "vitest";
import type { AppHeader } from "../src/core/app/format";
import { sanitize } from "../src/core/app/sanitize";
import { commit, undo, withApp } from "../src/core/app/history";
import { DEFAULT_BLUEPRINT, draftOf } from "../src/core/blueprints";
import { revive } from "../src/core/edit";
import { openTeamApps } from "../src/core/teamApps";
import type { TeamBuild } from "../src/core/teamBuild";
import { fitsBoth, meeting, placeOf, type Side } from "../src/core/teamMerge";
import { bringIn, buildOf, caughtUp, commonPage, hasNow, joinBuilding, meetChange, meetNewest, nowAdded, pageOf, quoted, standing, stopBuilding, takeIn } from "../src/core/teamOwn";
import type { Draft } from "../src/core/types";
import { fakeTeam } from "./fakeTeam";

const HEADER: AppHeader = { name: "Habits", description: "Tick what you did", icon: "check", permissions: [] };
const html = (rows: readonly string[]) => sanitize(raw(rows)).html;
const raw = (rows: readonly string[]) => `<!doctype html>\n<html>\n<head>\n<title>Habits</title>\n<style>\nh1 { color: red; }\n</style>\n</head>\n<body>\n${rows.join("\n")}\n</body>\n</html>`;
const START = ["<h1>Habits</h1>", "<main>", "<p>List</p>", "</main>", "<footer>", "<p>Foot</p>", "</footer>"];
const project = (id: string): Draft => ({ ...draftOf(DEFAULT_BLUEPRINT), projectId: id, name: "Habits" });
const change = async (d: Draft, from: string, to: string, ask: string): Promise<Draft> => withApp(d, await commit(d.app, { html: (d.app?.html ?? "").replace(from, to), header: d.app?.header ?? HEADER, ask, status: "done" }));
const need = <T>(v: T | null | undefined): T => { if (v === null || v === undefined) throw new Error("missing"); return v; };

it("puts what someone asked for in a sentence, with single marks round words quoted in it", () => {
  expect(quoted("Change the heading “Tasks” by hand")).toBe("“Change the heading ‘Tasks’ by hand”");
  expect(quoted("")).toBe("a change");
});

/** Asha shows an app and starts building it together; Ben joins. */
async function two(start = html(START)) {
  const team = fakeTeam(), a = need(await openTeamApps(team.person("ua", "Asha"))), b = need(await openTeamApps(team.person("ub", "Ben")));
  let asha = withApp(project("p1"), await commit(undefined, { html: start, header: HEADER, ask: "A habit tracker", status: "done" }));
  const key = a.keyOf("p1");
  await a.show({ projectId: "p1", name: "Habits", about: "", number: 1, page: pageOf(need(asha.app)) });
  const ours = await a.startBuild(key, { page: pageOf(need(asha.app)), note: "A habit tracker" });
  asha = nowAdded(asha, need(ours.versions()[0]), key);
  const theirs = await b.openBuild(key), v = need(theirs.versions()[0]);
  const ben = await joinBuilding(project("p2"), need(b.list().find((x) => x.key === key)), v, await theirs.page(v));
  return { team, a, b, key, ours, theirs, asha, ben };
}
const share = async (room: TeamBuild, d: Draft) => { const s = need(standing(d, room.versions())); await room.share(s.changed ? { n: need(buildOf(d)).number, note: s.note, page: pageOf(need(d.app)) } : null); };
async function add(room: TeamBuild, d: Draft): Promise<Draft | "late"> {
  const s = need(standing(d, room.versions())), v = await room.add({ after: need(buildOf(d)).number, note: s.note, page: pageOf(need(d.app)), has: hasNow(d), ...(buildOf(d)?.left ? { left: true } : {}) });
  return v === "late" ? v : nowAdded(d, v);
}
async function bring(room: TeamBuild, d: Draft, side: Side = "theirs"): Promise<Draft> {
  const v = need(room.versions()[0]), page = await room.page(v);
  if (!standing(d, room.versions())?.changed) return bringIn(d, v, page);
  const met = need(meetNewest(d, room.versions(), page)), sides = met.places.map((p) => (side === "both" && !fitsBoth(p) ? "theirs" as const : side));
  return bringIn(d, v, page, { page: need(met.put(sides)), mine: sides.includes("mine"), theirs: sides.includes("theirs") });
}

describe("two people who build one app", () => {
  it("both start from the same version, and only where its maker started it", async () => {
    const { a, b, key, theirs, asha, ben } = await two();
    expect(a.built(key)).toBeDefined(); expect(b.built(key)).toBeDefined();
    expect(ben.app?.html).toBe(asha.app?.html);
    expect(ben).toMatchObject({ build: { app: key, number: 1 } });
    expect(ben.fromTeam).toBeUndefined();
    expect(standing(asha, theirs.versions())).toEqual({ behind: [], changed: false, note: "", apart: false });
    expect(standing(ben, theirs.versions())).toEqual({ behind: [], changed: false, note: "", apart: false });
    await expect(b.startBuild(key, { page: pageOf(need(ben.app)), note: "" })).rejects.toThrow("Show the app");
  });
  it("see what the other made before it is in the app, and it is in nobody else's app by that", async () => {
    const { ours, theirs, asha, ben } = await two();
    const bens = await change(ben, "<p>Foot</p>", "<p>Made by us</p>", "Change the footer");
    await share(theirs, bens);
    const seen = need(ours.changes()[0]);
    expect(seen).toMatchObject({ by: "Ben", mine: false, n: 1, note: "Change the footer" });
    expect((await ours.page(seen)).html).toBe(bens.app?.html);
    expect(ours.versions()).toHaveLength(1);
    expect(standing(asha, ours.versions())?.behind).toEqual([]);
    expect(theirs.changes()).toEqual([]); expect(theirs.own()?.note).toBe("Change the footer");
    // Undone, there is nothing to see any more.
    await share(theirs, { ...bens, app: undo(need(bens.app)) });
    expect(ours.changes()).toEqual([]);
  });
  it("keep both's work when both change it at once and add it at the same moment", async () => {
    const { team, ours, theirs, asha, ben } = await two();
    const ashas = await change(asha, "<h1>Habits</h1>", "<h1>My habits</h1>", "Rename the heading"), bens = await change(ben, "<p>Foot</p>", "<p>Made by us</p>", "Change the footer");
    const [one, other] = await Promise.all([add(ours, ashas), add(theirs, bens)]);
    expect([one, other].filter((r) => r === "late")).toHaveLength(1);
    expect(ours.versions().map((v) => v.n)).toEqual([2, 1]);
    // Whoever was second has theirs still, brings in the first and adds both.
    const [late, room, did, first] = one === "late" ? [ashas, ours, other, theirs] as const : [bens, theirs, one, ours] as const;
    expect(standing(late, room.versions())).toMatchObject({ changed: true, apart: true, behind: [{ n: 2 }] });
    const both = await bring(room, late);
    expect(both.app?.html).toBe(html(["<h1>My habits</h1>", ...START.slice(1, 5), "<p>Made by us</p>", "</footer>"]));
    expect(standing(both, room.versions())).toMatchObject({ changed: true, apart: false, behind: [] });
    expect(standing(both, room.versions())?.note).toBe(standing(late, room.versions())?.note);
    const done = await add(room, both);
    expect(done).not.toBe("late");
    const last = await bring(first, need(did === "late" ? undefined : did));
    expect(last.app?.html).toBe(both.app?.html);
    expect(standing(last, first.versions())).toEqual({ behind: [], changed: false, note: "", apart: false });
    // Nothing of a version that came too late stays behind.
    const entries = [...need([...team.rooms].find(([n]) => n.startsWith("team-build-")))[1].keys()];
    expect(entries.filter((k) => k.startsWith("v~2~"))).toHaveLength(1);
  });
  it("tell their changes apart also where a page was cleaned on its way", async () => {
    const { ours, theirs, asha, ben } = await two(raw(START));
    expect(ben.app?.html).not.toBe(asha.app?.html);
    expect(standing(asha, ours.versions())).toMatchObject({ behind: [], changed: false });
    await add(theirs, await change(ben, "<p>Foot</p>", "<p>Made by us</p>", "Change the footer"));
    const both = await bring(ours, await change(asha, "<h1>Habits</h1>", "<h1>My habits</h1>", "Rename the heading"));
    expect(both.app?.html).toBe(html(["<h1>My habits</h1>", ...START.slice(1, 5), "<p>Made by us</p>", "</footer>"]));
    expect(standing(need(await add(ours, both)) as Draft, ours.versions())).toMatchObject({ behind: [], changed: false });
  });
  it("choose where both changed the same, and what was not chosen is said and still there", async () => {
    const { ours, theirs, asha, ben } = await two();
    const ashas = need(await add(ours, await change(asha, "<h1>Habits</h1>", "<h1>My habits</h1>", "Call it My habits")));
    const bens = await change(ben, "<h1>Habits</h1>", "<h1>Our habits</h1>", "Call it Our habits"), v = need(theirs.versions()[0]), page = await theirs.page(v);
    const met = need(meetNewest(bens, theirs.versions(), page));
    expect(met.places).toHaveLength(1);
    expect(placeOf(need(commonPage(bens, theirs.versions())), need(met.places[0]))).toEqual({ about: "words", mine: "Our habits", theirs: "My habits" });
    expect(met.put(["theirs"])?.html).toBe(page.html);
    const kept = await bring(theirs, bens, "mine");
    expect(kept.app?.html).toContain("Our habits");
    expect(kept.app?.turns.at(-1)?.say).toContain("yours stayed");
    await add(theirs, kept);
    expect(ours.versions()[0]).toMatchObject({ by: "Ben", left: true });
    if (ashas === "late") throw new Error("late");
    const after = await bring(ours, ashas);
    expect(after.app?.html).toContain("Our habits");
    expect(undo(need(after.app)).html).toContain("My habits");
  });
  it("add a line each in the same place, and both stay", async () => {
    const { ours, theirs, asha, ben } = await two();
    await add(ours, await change(asha, "<p>List</p>", "<p>List</p>\n<p>Asha</p>", "Add Asha"));
    const both = await bring(theirs, await change(ben, "<p>List</p>", "<p>List</p>\n<p>Ben</p>", "Add Ben"), "both");
    expect(both.app?.html).toContain("<p>List</p>\n<p>Ben</p>\n<p>Asha</p>");
  });
  it("take in what the other has not added, and then it is not brought in a second time", async () => {
    const { ours, theirs, asha, ben } = await two();
    const bens = await change(ben, "<p>Foot</p>", "<p>Made by us</p>", "Change the footer");
    await share(theirs, bens);
    const ashas = await change(asha, "<h1>Habits</h1>", "<h1>My habits</h1>", "Rename the heading"), c = need(ours.changes()[0]);
    const met = need(meetChange(ashas, await ours.page(need(ours.versions()[0])), await ours.page(c)));
    expect(met.places).toEqual([]);
    const took = await takeIn(ashas, c, need(met.put([])), true);
    expect(hasNow(took)).toEqual([c.version]);
    expect(hasNow({ ...took, app: undo(need(took.app)) })).toEqual([]);
    await add(ours, took);
    // It is in the app: nobody is asked to look at it any more, and Ben's own is what the new version was made from.
    expect(ours.changes()).toEqual([]);
    const more = await change(bens, "<p>List</p>", "<p>A list</p>", "A better list");
    expect(commonPage(more, theirs.versions())).toBe(bens.app?.html);
    const all = await bring(theirs, more);
    expect(all.app?.html).toBe(html(["<h1>My habits</h1>", "<main>", "<p>A list</p>", "</main>", "<footer>", "<p>Made by us</p>", "</footer>"]));
  });
  it("go on from what is there when somebody else added it for them", async () => {
    const { ours, theirs, ben } = await two();
    const bens = await change(ben, "<p>Foot</p>", "<p>Made by us</p>", "Change the footer");
    await share(theirs, bens);
    const c = need(ours.changes()[0]);
    expect(await ours.add({ after: c.n, note: c.note, page: await ours.page(c), of: c.by })).toMatchObject({ n: 2, by: "You", of: "Ben" });
    expect(standing(bens, theirs.versions())).toEqual({ behind: [], changed: false, note: "", apart: false });
    const more = await change(bens, "<p>List</p>", "<p>A list</p>", "A better list"), known = caughtUp(more, theirs.versions());
    expect(standing(more, theirs.versions())).toMatchObject({ behind: [], changed: true, note: "A better list" });
    expect(buildOf(known)?.number).toBe(2);
    expect(buildOf({ ...known, app: undo(undo(need(known.app))) })?.number).toBe(1);
    expect(await add(theirs, known)).not.toBe("late");
  });
  it("go back with Undo to before what was brought in, and bring it in again", async () => {
    const { ours, theirs, asha, ben } = await two();
    await add(ours, await change(asha, "<h1>Habits</h1>", "<h1>My habits</h1>", "Rename the heading"));
    const got = await bring(theirs, ben), back = { ...got, app: undo(need(got.app)) };
    expect(standing(got, theirs.versions())).toMatchObject({ behind: [], changed: false });
    expect(standing(back, theirs.versions())).toMatchObject({ behind: [{ n: 2, note: "Rename the heading" }], changed: false });
    expect((await bring(theirs, back)).app?.html).toBe(got.app?.html);
  });
  it("lose nothing, whatever they do in whatever order", async () => {
    let seed = 11;
    const next = (n: number) => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed % n; };
    const { ours, theirs, asha, ben } = await two(), rooms = [ours, theirs];
    const people = [asha, ben], wrote: string[] = [];
    for (let i = 0; i < 60; i++) {
      const who = next(2), room = need(rooms[who]);
      let d = need(people[who]);
      const s = need(standing(d, room.versions()));
      if (next(3) === 0 && s.behind.length) d = await bring(room, d, "both");
      else if (next(3) === 0 && s.changed) { const r = await add(room, d); if (r === "late") expect(s.behind.length).toBeGreaterThan(0); else d = r; }
      else { const row = `<p>Row ${i} of ${who}</p>`, at = need(["<p>List</p>", "<p>Foot</p>", "<h1>Habits</h1>"][next(3)]); wrote.push(row); d = await change(d, at, `${at}\n${row}`, `Add row ${i}`); await share(room, d); }
      people[who] = d;
    }
    for (const who of [0, 1, 0]) { const room = need(rooms[who]); let d = need(people[who]); if (standing(d, room.versions())?.behind.length) d = await bring(room, d, "both"); if (standing(d, room.versions())?.changed) d = need(await add(room, d)) as Draft; people[who] = d; }
    expect(people[0]?.app?.html).toBe(need(people[1] && await bring(theirs, need(people[1]), "both").catch(() => people[1]))?.app?.html);
    for (const row of wrote) expect(people[0]?.app?.html.split(row)).toHaveLength(2);
  });
});

describe("the room of an app that is built together", () => {
  it("believes nobody about another person, and nothing that no head leads to", async () => {
    const { team, ours, key } = await two(), room = need([...team.rooms.keys()].find((n) => n.startsWith("team-build-"))), v = need(ours.versions()[0]);
    const real = need(team.of(room).get("v~1~ua")).value as object;
    team.put(room, "mine~ua", "ub", { ...real, number: 1, note: "Not hers" });
    team.put(room, "v~2~ua", "ub", { ...real, number: 2, prev: "ua" });
    team.put(room, "v~2~ub", "ub", { ...real, number: 2, prev: "ua", note: "Never the head" });
    expect(ours.own()).toBeUndefined();
    expect(ours.versions()).toEqual([v]);
    team.put(room, "head", "ub", { v: 1, n: 2, owner: "ua" });
    expect(ours.versions()).toEqual([]);
    expect(key).toContain("ua");
  });
  it("keeps the pages of the newest versions only, and none that nobody needs", async () => {
    const { team, ours, asha } = await two(), room = need([...team.rooms.keys()].find((n) => n.startsWith("team-build-")));
    let d = asha;
    for (let i = 0; i < 9; i++) { d = await change(d, "<main>", `<main>\n<p>${i}</p>`, `Add ${i}`); await share(ours, d); d = need(await add(ours, d)) as Draft; }
    expect(ours.versions()).toHaveLength(10);
    expect([...team.of(room).keys()].filter((k) => k.startsWith("p~"))).toHaveLength(5);
    expect([...team.of(room).keys()].some((k) => k.startsWith("mine~"))).toBe(false);
  });
  it("goes when it is stopped or the app is not shown any more, and each keeps their own", async () => {
    const { team, a, b, key, ben } = await two(), room = need([...team.rooms.keys()].find((n) => n.startsWith("team-build-")));
    await b.stopBuild(key); expect(a.built(key)).toBeDefined();
    await a.stopBuild(key);
    expect(b.built(key)).toBeUndefined(); expect(team.of(room).size).toBe(0);
    expect(stopBuilding(ben)).not.toHaveProperty("build");
    const again = await two();
    await again.a.takeBack(again.key);
    expect(again.team.of(room).size).toBe(0); expect(again.b.built(again.key)).toBeUndefined();
  });
  it("tells who makes what now", async () => {
    const { ours, theirs } = await two();
    theirs.doing("Add a due date");
    expect(ours.here()).toMatchObject([{ by: "Ben", doing: "Add a due date" }]);
    theirs.doing(null);
    expect(ours.here()[0]?.doing).toBeUndefined();
    theirs.close(); expect(ours.here()).toEqual([]);
  });
  it("is found again after the app was closed", async () => {
    const { ours, theirs, asha, ben } = await two();
    await add(ours, await change(asha, "<h1>Habits</h1>", "<h1>My habits</h1>", "Rename the heading"));
    const d = await bring(theirs, await change(ben, "<p>Foot</p>", "<p>Made by us</p>", "Change the footer")), back = revive(JSON.parse(JSON.stringify(d)), "html");
    expect(back.build).toEqual(d.build);
    expect(standing(back, theirs.versions())).toEqual(standing(d, theirs.versions()));
    expect(revive({ ...d, build: { app: "nothing" } }, "html").build).toBeUndefined();
  });
});

describe("two pages from one", () => {
  it("are one choice for the whole app where they are apart and still do not work together", async () => {
    const page = (a: string, b: string) => ({ header: HEADER, html: html([`<div>${a}</div>`, "<p>1</p>", "<p>2</p>", "<p>3</p>", `<div>${b}</div>`]) });
    const met = meeting(page("", ""), page('<b id="x">1</b>', ""), page("", '<b id="x">2</b>'));
    expect(met.places).toHaveLength(1);
    expect(met.put(["mine"])?.html).toBe(page('<b id="x">1</b>', "").html);
    expect(met.put(["theirs"])?.html).toBe(page("", '<b id="x">2</b>').html);
    expect(placeOf(page("", "").html, need(met.places[0])).about).toBe("all");
    expect(placeOf(page("", "").html, { at: 6, was: ["h1 { color: red; }"], mine: ["h1 { color: blue; }"], theirs: [] }).about).toBe("look");
  });
});
