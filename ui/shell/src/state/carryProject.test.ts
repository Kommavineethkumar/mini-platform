// Copy a project to another workspace (docs/design/projects.md): what goes, what stays, how it is kept there, and the words.
import { describe, expect, it } from "vitest";
import { alwaysWords, carryPlan, envToCarry, madeId, madeIn, madeWords, nothingGoes, pagesWords, partsWords, projectNotes, resultLine, resultWords, staysSentence, thingsWords, worthSaying } from "./carryProject";
import { copyName, emptyProjects, MAX_APPS, MAX_ITEMS, MAX_NAME, MAX_PROJECTS, parseProjects, type Project, type ProjectItem, type ProjectsState, receiveProject, serializeProjects } from "./projects";

const BUILDER_APP = "dev.mini.builder", B = "dev.mini.browser", N = "dev.mini.notes", A = "dev.mini.agent", C = "dev.mini.canvas";
const names: Record<string, string> = { [B]: "Browser", [N]: "Notes", [A]: "Agent", [C]: "Canvas", "dev.mini.board": "Board", "dev.mini.reader": "Reader" };
const appName = (id: string) => names[id] ?? id;
const item = (appId: string, id: string, x: Partial<ProjectItem> = {}): ProjectItem => ({ appId, id, kind: "item", title: `Thing ${id}`, addedAt: 1, ...x });
const page = (id: string, url = `https://${id}.test/`, x: Partial<ProjectItem> = {}) => item(B, id, { kind: "tab", title: `Page ${id}`, url, ...x });
const app = (id: string) => item(BUILDER_APP, `app:${id}`);
const project = (x: Partial<Project> = {}): Project => ({ id: "pj_aaaaaaaa", name: "Trip", color: "green", apps: [], items: [], openedAt: 1, createdAt: 1, ...x });
const env = { kind: "development" as const, guide: "Say what you change.", folder: "/w/trip", vars: [{ name: "PORT", value: "3000" }], setup: ["pnpm i"] };
const full = project({ about: "Lisbon", apps: [N, "dev.mini.board"], env, items: [page("a"), page("b"), app("x"), app("y"), item(N, "n1"), item(N, "n2"), item(A, "c1", { kind: "chat" }), item(C, "k1")] });

describe("what goes and what stays", () => {
  const facts = { made: madeIn(full), builder: true, on: new Set([N, BUILDER_APP]) };
  it("takes pages, apps made in Builder, the apps that are on there and its own words; the rest stays", () => {
    const plan = carryPlan(full, facts);
    expect(plan.pages.map((i) => i.url)).toEqual(["https://a.test/", "https://b.test/"]);
    expect(plan.made.map(madeId)).toEqual(["x", "y"]);
    expect(plan).toMatchObject({ about: true, apps: [N], appsLeft: ["dev.mini.board"], guide: true, parts: ["folder", "variables", "setup commands"], envThere: false });
    expect(plan.stays.map((i) => i.id)).toEqual(["n1", "n2", "c1", "k1"]);
  });
  it("leaves the apps made in Builder where they are while Builder is off there, or when they can't be copied", () => {
    for (const f of [{ ...facts, builder: false }, { ...facts, made: [] }]) {
      const plan = carryPlan(full, f);
      expect(plan.made).toEqual([]);
      expect(plan.stays.filter((i) => i.appId === BUILDER_APP)).toHaveLength(2);
    }
  });
  it("puts only what is missing in a project that is there, and leaves its own words and environment", () => {
    const into = { about: "Ours", apps: [N], env: { kind: "research" as const, vars: [], setup: [] }, items: [page("other", "https://a.test/")] };
    const plan = carryPlan(full, { ...facts, into });
    expect(plan.pages.map((i) => i.url)).toEqual(["https://b.test/"]);
    expect(plan).toMatchObject({ about: false, apps: [], guide: false, parts: [], envThere: true });
    // A page that is there already is not said to stay.
    expect(plan.stays.some((i) => i.kind === "tab")).toBe(false);
    expect(nothingGoes(carryPlan(project({ items: [page("a")] }), { made: [], builder: true, on: new Set(), into }))).toBe(true);
    expect(nothingGoes(plan)).toBe(false);
  });
  it("counts one page once, and takes a page's sign-in off again", () => {
    const plan = carryPlan(project({ items: [page("a", "https://a.test/?token=s3cret&q=1"), page("z", "https://a.test/?q=1")] }), { ...facts, made: [] });
    expect(plan.pages.map((i) => i.url)).toEqual(["https://a.test/?q=1"]);
  });
  it("sends of the environment only what is ticked", () => {
    expect(envToCarry(env, true, false)).toEqual({ kind: "development", guide: env.guide, vars: [], setup: [] });
    expect(envToCarry(env, false, true)).toEqual({ kind: "development", folder: "/w/trip", vars: env.vars, setup: env.setup });
    expect(envToCarry(env, true, true)).toEqual(env);
    expect(envToCarry(env, false, false)).toBeUndefined();
    expect(envToCarry({ kind: "research", guide: "x", vars: [], setup: [] }, false, true)).toBeUndefined();
    expect(envToCarry(undefined, true, true)).toBeUndefined();
  });
});

describe("kept in the other workspace", () => {
  const carried = { name: "Trip", color: "green", about: "Lisbon", apps: [N], env, pages: [page("t7", "https://a.test/?token=s3cret&q=1", { shareId: "snap_1" })] };
  const o = (s: ProjectsState, x = {}) => ({ id: "pj_bbbbbbbb", now: 50, named: s.projects, ...x });
  it("is a new project with its pages as links, and nothing of the tab, the team or whom it may ask", () => {
    const r = receiveProject(emptyProjects(), carried, o(emptyProjects()));
    expect(r).toMatchObject({ id: "pj_bbbbbbbb", name: "Trip", full: 0 });
    expect(r?.state.projects).toEqual([{ id: "pj_bbbbbbbb", name: "Trip", color: "green", about: "Lisbon", apps: [N], env, items: [{ appId: B, id: "page:https://a.test/?q=1", kind: "tab", title: "Page t7", url: "https://a.test/?q=1", addedAt: 50 }], openedAt: 50, createdAt: 50 }]);
    // It reads back as it was written.
    if (r) expect(parseProjects(serializeProjects(r.state))).toEqual({ state: r.state, keep: false });
  });
  it("gets a number when the name is taken, which still fits", () => {
    const s: ProjectsState = { v: 1, projects: [project()] };
    expect(receiveProject(s, carried, o(s))?.state.projects.map((p) => p.name)).toEqual(["Trip", "Trip 2"]);
    const long = "x".repeat(MAX_NAME), name = copyName([{ name: long }], long);
    expect(name).not.toBe(long);
    expect(name.length).toBeLessThanOrEqual(MAX_NAME);
  });
  it("goes in a project that is there without changing what that one says of itself", () => {
    const had = project({ about: "Ours", color: "red", team: "t1", asks: ["pj_cccccccc"], items: [page("t1", "https://a.test/?q=1")] }), s: ProjectsState = { v: 1, projects: [had] };
    const r = receiveProject(s, carried, o(s, { into: had }));
    expect(r?.state.projects).toEqual([{ ...had, apps: [N], env, openedAt: 50 }]);
  });
  it("makes the person's side of a team's project that nothing is in yet", () => {
    const bare = project({ id: "team:t9", name: "Trip", color: "blue", team: "t9" });
    expect(receiveProject(emptyProjects(), carried, o(emptyProjects(), { named: [bare], into: bare }))?.state.projects).toMatchObject([{ id: "pj_bbbbbbbb", team: "t9", name: "Trip", color: "blue", items: [{ url: "https://a.test/?q=1" }] }]);
  });
  it("keeps to the limits: no project too many, and what does not fit is counted", () => {
    const s: ProjectsState = { v: 1, projects: Array.from({ length: MAX_PROJECTS }, (_, n) => project({ id: `pj_${String(n).padStart(8, "0")}`, name: `P${n}` })) };
    expect(receiveProject(s, carried, o(s))).toBeNull();
    expect(receiveProject(s, carried, o(s, { into: s.projects[3] }))?.id).toBe("pj_00000003");
    const packed = project({ apps: Array.from({ length: MAX_APPS }, (_, n) => `a${n}`), items: Array.from({ length: MAX_ITEMS }, (_, n) => item(N, `n${n}`)) }), one: ProjectsState = { v: 1, projects: [packed] };
    const r = receiveProject(one, carried, o(one, { into: packed }));
    expect(r?.full).toBe(1);
    expect(r?.state.projects[0]?.items).toHaveLength(MAX_ITEMS);
    expect(r?.state.projects[0]?.apps).toHaveLength(MAX_APPS);
  });
});

describe("the words", () => {
  it("say what stays by name and count", () => {
    const stays = [...Array.from({ length: 4 }, (_, n) => item(N, `n${n}`)), item(A, "c1", { kind: "chat" }), item(A, "c2", { kind: "chat" }), item(C, "k")];
    expect(staysSentence(stays, "Personal", appName)).toBe("4 notes, 2 chats and 1 board stay in Personal. They belong to that workspace.");
    expect(staysSentence([item(N, "n")], "Personal", appName)).toBe("1 note stays in Personal. It belongs to that workspace.");
    expect(staysSentence([], "Personal", appName)).toBe("");
    expect(thingsWords([item("dev.mini.reader", "r"), app("x")], appName)).toBe("1 in Reader and 1 app in Builder");
  });
  it("say what goes, one and many", () => {
    expect([pagesWords(1), pagesWords(3), madeWords(1), madeWords(2)]).toEqual(["1 page, as a link", "3 pages, as links", "1 app made in Builder", "2 apps made in Builder"]);
    expect(partsWords(["folder", "variables", "setup commands"])).toBe("Its folder, variables and setup commands");
    expect(partsWords(["folder"])).toBe("Its folder");
    expect(alwaysWords({ about: true, apps: [N] }, false, appName)).toEqual(["Its name, colour and what it is for", "Its app Notes"]);
    expect(alwaysWords({ about: false, apps: [N, "dev.mini.board"] }, false, appName)).toEqual(["Its name and colour", "Its apps Notes and Board"]);
    expect(alwaysWords({ about: true, apps: [] }, true, appName)).toEqual(["What it is for"]);
    expect(alwaysWords({ about: false, apps: [] }, true, appName)).toEqual([]);
  });
  it("say before the press who sees it and what is left out", () => {
    const at = { project: "Trip", appName, builderOff: 0, fromTeam: [], plan: { appsLeft: [], envThere: false } };
    expect(projectNotes({ ...at, place: { name: "Home", team: false } })).toEqual([]);
    expect(projectNotes({ ...at, place: { name: "Garden", team: true }, builderOff: 2, fromTeam: ["Tally"], plan: { appsLeft: ["dev.mini.board", "dev.mini.reader"], envThere: true } })).toEqual([
      "Only you see it in Garden. The team sees only what you press Share on.",
      "Builder is off in Garden, so the apps made in Builder stay here. Turn it on there to copy them too.",
      "Board and Reader are not on in Garden, so they are left out.",
      "Trip has an environment in Garden already. That one stays as it is.",
      "Tally started from a teammate’s app, and what they wrote in it goes along.",
    ]);
  });
  it("say after it what is there, what is not, and what was left alone", () => {
    const apps = [{ title: "Packing", how: "made" }, { title: "Tally", how: "kept" }, { title: "Costs", how: "raised", number: 3 }, { title: "Map", how: "failed", why: "Builder did not answer there." }] as const;
    const r = resultWords({ place: "Garden", project: "Trip", pages: 3, full: 2, apps });
    expect(r.there).toEqual(["3 pages, as links", "Packing", "Tally", "Costs, brought to version 3"]);
    expect(r.not).toEqual(["2 pages, because the project is full there", "Map. Builder did not answer there."]);
    expect(r.notes).toEqual(["Tally was changed in Garden since an earlier copy. That copy stays as it is, and is in Trip there."]);
    expect(resultLine({ place: "Garden", project: "Trip", full: 0, apps })).toBe("Trip is in Garden too. Map was not copied. Tally was changed there and stays as it is.");
    expect(resultLine({ place: "Garden", project: "Trip", full: 0, apps: [] })).toBe("Trip is in Garden too.");
    expect([worthSaying({ full: 0, apps: [{ title: "a", how: "same" }] }), worthSaying({ full: 0, apps: [{ title: "a", how: "kept" }] }), worthSaying({ full: 1, apps: [] })]).toEqual([false, true, true]);
  });
});
