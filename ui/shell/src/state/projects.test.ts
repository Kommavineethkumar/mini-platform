import { describe, expect, it } from "vitest";
import {
  addItems, addProject, briefOf, hasItem, addRows, appsOf, canHold, deleteProject, emptyProjects, followLive, folderName, freeName, heldBy, holds, insideWords, itemKey, keysFor, listProjects, MAX_ITEMS, MAX_PROJECTS, nextColor, outside, paired, pageUrl, pairProjects, parseProjects, removeItems, restoreItems, serializeProjects, shelvesOf, stripesOf, toggleApp, updateProject, type Project, type ProjectsState, followMoves, looseOf,
} from "./projects";
import { fileWords, itemOfHit, itemsOfHits } from "./projectSearch";
import { keyOf, type SbEntry } from "./sidebarModel";

const B = "dev.mini.browser", N = "dev.mini.notes";
const tab = (id: string, url: string | undefined = `https://${id}.test/`, x: Partial<SbEntry> = {}): SbEntry => ({ appId: B, id, kind: "tab", title: id, ...(url ? { url } : {}), ...x });
const note = (id: string, x: Partial<SbEntry> = {}): SbEntry => ({ appId: N, id, kind: "item", title: id, ...x });
const project = (id: string, x: Partial<Project> = {}): Project => ({ id: `pj_${id.padEnd(8, "0")}`, name: id, color: "blue", apps: [], items: [], openedAt: 0, createdAt: 0, ...x });
const withRows = (rows: SbEntry[]): { s: ProjectsState; p: Project } => {
  const s = addRows(addProject(emptyProjects(), project("trip")), "pj_trip0000", rows, 1).state;
  const p = s.projects[0];
  if (!p) throw new Error("no project");
  return { s, p };
};

describe("what may go in a project", () => {
  it("never takes a private tab, a hidden row, a run or a tab with no page", () => {
    // The Browser publishes a private tab with no address and the title "Private tab".
    expect(canHold({ appId: B, id: "p", kind: "tab", title: "Private tab", subtitle: "Private" })).toBe(false);
    expect(canHold(tab("a", undefined, { private: true }))).toBe(false);
    expect(canHold(tab("a", "https://a.test/", { private: true }))).toBe(false);
    expect(canHold(note("a", { redacted: true }))).toBe(false);
    expect(canHold({ appId: "dev.mini.agent", id: "r", kind: "run", title: "Run" })).toBe(false);
    expect(canHold(note("found:x"))).toBe(false);
    expect(canHold(tab("n", "about:blank"))).toBe(false);
    expect(canHold(tab("a"))).toBe(true);
    expect(canHold(note("a"))).toBe(true);
    expect(withRows([tab("a", "https://a.test/", { private: true })]).p.items).toEqual([]);
  });

  it("keeps a page's address without what signs someone in", () => {
    expect(pageUrl("https://me:pw@a.test/x?id=4&token=abc&q=lisbon")).toBe("https://a.test/x?id=4&q=lisbon");
    expect(pageUrl("https://a.test/cb?code=1&state=2&access_token=3&authToken=4&X-Amz-Signature=5&page=2")).toBe("https://a.test/cb?page=2");
    expect(pageUrl("https://a.test/#access_token=abc")).toBe("https://a.test/");
    expect(pageUrl("https://a.test/doc#section-2")).toBe("https://a.test/doc#section-2");
    expect(pageUrl("https://a.test/?keyword=tram&author=ana")).toBe("https://a.test/?keyword=tram&author=ana");
    for (const u of ["about:blank", "file:///etc/hosts", "mini:settings", "javascript:alert(1)", "", undefined]) expect(pageUrl(u)).toBeUndefined();
  });
});

describe("a project only points", () => {
  it("holds one thing once, and one thing can be in several projects", () => {
    const { s } = withRows([tab("a"), tab("a"), note("n")]);
    expect(s.projects[0]?.items.map((i) => i.id)).toEqual(["a", "n"]);
    const two = addRows(addProject(s, project("work")), "pj_work0000", [note("n")], 2).state;
    expect(two.projects.map((p) => holds(p, note("n")))).toEqual([true, true]);
    const less = removeItems(two, "pj_work0000", new Set([keyOf(note("n"))]));
    expect(less.projects.map((p) => holds(p, note("n")))).toEqual([true, false]);
  });

  it("follows a page that was closed and opened again under another id", () => {
    const { s, p } = withRows([tab("a", "https://tram.test/28")]);
    const again = tab("zz", "https://tram.test/28");
    expect(heldBy(p, []).map((h) => h.live)).toEqual([null]);
    expect(heldBy(p, [again])[0]?.live).toBe(again);
    expect(holds(p, again)).toBe(true);
    expect([...keysFor(p, again)]).toEqual([itemKey({ appId: B, id: "a" })]);
    expect(followLive(s, [again], true).projects[0]?.items[0]).toMatchObject({ id: "zz", url: "https://tram.test/28", addedAt: 1 });
  });

  it("gives each open page to one thing only", () => {
    const { p } = withRows([tab("a", "https://x.test/1"), tab("b", "https://x.test/2")]);
    // Tab a went to the page tab b had, and b was closed.
    const live = heldBy(p, [tab("a", "https://x.test/2")]);
    expect(live.map((h) => h.live?.id ?? null)).toEqual(["a", null]);
  });

  it("follows names and addresses only while nobody else may be looking, and never into a private or blank page", () => {
    const { s } = withRows([tab("a"), note("n")]);
    const next = [tab("a", "https://a.test/next", { title: "Next page" }), note("n", { title: "Renamed" })];
    expect(followLive(s, next, false)).toBe(s);
    expect(followLive(s, next, true).projects[0]?.items.map((i) => [i.title, i.url])).toEqual([["Next page", "https://a.test/next"], ["Renamed", undefined]]);
    expect(followLive(s, [note("n", { title: "A note", redacted: true })], true)).toBe(s);
    expect(followLive(s, [tab("a", "about:blank", { title: "New tab" })], true)).toBe(s);
    expect(followLive(s, [tab("a"), note("n")], true)).toBe(s);
  });

  it("puts taken out things back where they were", () => {
    const { s } = withRows([]);
    const at = [tab("a"), tab("b"), tab("c")].reduce((x, e, i) => addRows(x, "pj_trip0000", [e], i).state, s);
    const was = (at.projects[0]?.items ?? []).filter((i) => i.id === "b");
    const out = removeItems(at, "pj_trip0000", new Set(was.map(itemKey)));
    expect(restoreItems(out, "pj_trip0000", was).projects[0]?.items.map((i) => i.id)).toEqual(["a", "b", "c"]);
    expect(restoreItems(at, "pj_trip0000", was)).toBe(at);
  });

  it("says when it is full instead of dropping what is in it", () => {
    const { s } = withRows(Array.from({ length: MAX_ITEMS }, (_, i) => note(`n${i}`)));
    const r = addRows(s, "pj_trip0000", [note("one more"), note("n3")], 2);
    expect(r).toMatchObject({ full: 1, added: [] });
    expect(r.state).toBe(s);
  });
});

describe("how a project shows", () => {
  it("groups things by app, open ones first in their app's order", () => {
    const { p } = withRows([tab("a"), note("n"), tab("b"), tab("c")]);
    const rows = [tab("c"), tab("a")];
    expect(shelvesOf(heldBy(p, rows), rows).map((s) => [s.appId, s.held.map((h) => h.item.id)])).toEqual([[B, ["c", "a", "b"]], [N, ["n"]]]);
    expect(stripesOf(p).map((x) => [x.appId, x.n])).toEqual([[B, 3], [N, 1]]);
    expect(appsOf({ ...p, apps: ["dev.mini.canvas", N] })).toEqual([B, N, "dev.mini.canvas"]);
    expect(insideWords(p, () => "Notes")).toBe("3 pages, 1 in Notes");
    expect(insideWords(project("x"), () => "")).toBe("empty");
  });

  it("offers what is in front or was opened since, and nothing that was there before", () => {
    const { p } = withRows([tab("a")]);
    const old = tab("old", undefined, { openedAt: 5 }), was = tab("was", "https://was.test/", { openedAt: 500 });
    const now = tab("new", "https://new.test/", { openedAt: 200 }), front = note("front", { selected: true, openedAt: 1 });
    const priv = tab("priv", undefined, { openedAt: 300, private: true });
    expect(outside(p, [tab("a"), old, was, now, front, priv], { before: new Set([keyOf(was)]), since: 100 })).toEqual([now, front]);
  });

  it("lists a team's projects without them being made, and keeps the person's things when the team removes one", () => {
    const s: ProjectsState = { v: 1, projects: [project("mine", { openedAt: 5 }), project("web", { team: "p1", name: "Old name", openedAt: 9, items: withRows([note("n")]).p.items }), project("gone", { team: "p9", openedAt: 1, items: withRows([note("m")]).p.items })] };
    const list = listProjects(s, [{ id: "p1", name: "Website" }, { id: "p2", name: "App" }]);
    expect(list.map((p) => [p.name, p.team, p.items.length])).toEqual([["Website", "p1", 1], ["mine", undefined, 0], ["gone", undefined, 1], ["App", "p2", 0]]);
    expect(list.at(-1)?.id).toBe("team:p2");
  });

  it("picks a free name and the colour used least", () => {
    expect(freeName([{ name: "untitled project" }])).toBe("Untitled project 2");
    expect(nextColor([])).toBe("blue");
    expect(nextColor([{ color: "blue" }, { color: "purple" }])).toBe("green");
  });
});

describe("things that are not open", () => {
  const page = (url: string) => ({ appId: B, id: `page:${url}`, kind: "tab" as const, title: "Found", url, addedAt: 9 });
  it("go in once, a page by its address, and take the tab's id when opened", () => {
    const { s } = withRows([tab("a", "https://a.test/")]);
    expect(addItems(s, "pj_trip0000", [page("https://a.test/")]).state).toBe(s);
    const r = addItems(s, "pj_trip0000", [page("https://b.test/"), page("https://b.test/")]);
    expect(r.added).toHaveLength(1);
    const p = r.state.projects[0];
    if (!p) throw new Error("no project");
    expect(hasItem(p, page("https://b.test/"))).toBe(true);
    expect(followLive(r.state, [tab("t9", "https://b.test/")], true).projects[0]?.items[1]).toMatchObject({ id: "t9" });
  });

  it("are found by the palette's search, only as things a project can point at", () => {
    const hit = (kind: string, x: object) => ({ id: "h", kind, title: " A  thing ", appId: "app", ...x }) as never;
    expect(itemOfHit(hit("note", { ref: "n1" }), 5)).toEqual({ appId: "app", id: "n1", kind: "item", title: "A thing", addedAt: 5 });
    expect(itemOfHit(hit("history", { url: "https://a.test/?token=1" }), 5)).toMatchObject({ kind: "tab", url: "https://a.test/", id: "page:https://a.test/" });
    expect(itemOfHit(hit("history", { url: "file:///x" }), 5)).toBeNull();
    expect(itemOfHit(hit("bot", { ref: "b" }), 5)).toBeNull();
    expect(itemOfHit(hit("chat", {}), 5)).toBeNull();
  });
});

describe("where a project's downloads go", () => {
  it("is a folder name all three systems can keep", () => {
    expect(["Lisbon", "Q3: plan / budget?", "..hidden", "../../etc", "a\u202Eb\nc", "Trip.", "con", "com1.x", "///", "résumé 📄"].map(folderName))
      .toEqual(["Lisbon", "Q3 plan budget", "hidden", "etc", "a b c", "Trip", "Project con", "Project com1.x", "Project", "résumé 📄"]);
    for (const n of [`${"x".repeat(59)} y`, "a. . ."]) expect(folderName(folderName(n))).toBe(folderName(n));
  });
  it("is read back with care, and gone when nothing is said any more", () => {
    const read = (downloads: unknown) => parseProjects(JSON.stringify({ v: 1, projects: [{ ...project("trip"), downloads }] })).state.projects[0]?.downloads;
    expect(read({ folder: "Lisbon", always: true, more: 1 })).toEqual({ folder: "Lisbon", always: true });
    expect(read({ folder: "Trips/Lisbon" })).toEqual({ folder: "Trips/Lisbon" });
    for (const bad of ["x", null, [], {}, { folder: "../out" }, { folder: "/a" }, { folder: "a//b" }, { folder: ".ssh" }, { folder: 4, always: "yes" }]) expect(read(bad)).toBeUndefined();
    const lisbon = updateProject(addProject(emptyProjects(), project("trip")), "pj_trip0000", { downloads: { folder: "Lisbon" } });
    expect(followMoves(followMoves(lisbon, "Lisbon", "Trips/Lisbon"), "Trips", "Old trips").projects[0]?.downloads).toEqual({ folder: "Old trips/Lisbon" });
    expect(followMoves(lisbon, "Lis", "Porto")).toBe(lisbon);
    const s = updateProject(addProject(emptyProjects(), project("trip")), "pj_trip0000", { downloads: { always: true } });
    expect(s.projects[0]?.downloads).toEqual({ always: true });
    expect(updateProject(s, "pj_trip0000", { downloads: {} }).projects[0]).not.toHaveProperty("downloads");
  });
});

describe("what the Agent is handed when the person asks about a project", () => {
  it("is names and addresses, never what is inside, and a bounded list", () => {
    const { p } = withRows([tab("a", "https://a.test/?session=1&q=tram"), note("n")]);
    expect(briefOf({ ...p, about: "A week away" }, () => "Notes")).toBe("Project: trip\nWhat it is for: A week away\nIn it, by name only:\n- Page: a (https://a.test/?q=tram)\n- Notes: n");
    const many = withRows(Array.from({ length: 70 }, (_, i) => note(`n${i}`))).p;
    expect(briefOf(many, () => "Notes").split("\n").at(-1)).toBe("and 10 more");
    expect(briefOf(project("x"), () => "")).toContain("Nothing is in it yet.");
  });
});

describe("edits", () => {
  it("answers the same state when nothing changed", () => {
    const { s } = withRows([note("n")]);
    expect(updateProject(s, "pj_trip0000", { name: " trip " })).toBe(s);
    expect(updateProject(s, "pj_trip0000", { name: "   " })).toBe(s);
    expect(updateProject(s, "pj_trip0000", { color: "url(x)" })).toBe(s);
    expect(updateProject(s, "nope", { name: "x" })).toBe(s);
    expect(deleteProject(s, "nope")).toBe(s);
    expect(updateProject(s, "pj_trip0000", { about: " For March " }).projects[0]?.about).toBe("For March");
    expect(toggleApp(toggleApp(s, "pj_trip0000", N), "pj_trip0000", N).projects[0]?.apps).toEqual([]);
  });
});

describe("what is saved", () => {
  it("reads back what it wrote", () => {
    const s = updateProject(toggleApp(withRows([tab("a"), note("n")]).s, "pj_trip0000", "dev.mini.canvas"), "pj_trip0000", { about: "Trip" });
    expect(parseProjects(serializeProjects(s))).toEqual({ state: s, keep: false });
    expect(parseProjects(null)).toEqual({ state: emptyProjects(), keep: false });
  });

  it("leaves out what does not read without losing the rest, and cleans addresses again", () => {
    const raw = JSON.stringify({ v: 1, projects: [null, { id: "bad" }, { id: "pj_00000001", name: "Ok", color: "no", apps: [3, N, N], items: [{}, { appId: B, id: "t", kind: "tab", title: "T", url: "https://a.test/?token=1" }, { appId: B, id: "u", kind: "tab", url: "file:///x" }, { appId: N, id: "n", kind: "item" }, { appId: N, id: "n", kind: "item" }] }, { id: "pj_00000001", name: "Twice" }] });
    const { state, keep } = parseProjects(raw);
    expect(keep).toBe(false);
    expect(state.projects).toEqual([{ id: "pj_00000001", name: "Ok", color: "blue", apps: [N], openedAt: 0, createdAt: 0, items: [{ appId: B, id: "t", kind: "tab", title: "T", url: "https://a.test/", addedAt: 0 }, { appId: N, id: "n", kind: "item", title: "Untitled", addedAt: 0 }] }]);
  });

  it("asks to be left alone when a newer Mini wrote it, or it is damaged", () => {
    for (const raw of ['{"v":2,"projects":[]}', "{", "[]", '{"v":1}']) expect(parseProjects(raw).keep).toBe(true);
  });

  it("holds a bounded number of projects", () => {
    let s = emptyProjects();
    for (let i = 0; i < MAX_PROJECTS + 5; i++) s = addProject(s, project(String(i), { id: `pj_${String(i).padStart(8, "0")}` }));
    expect(s.projects).toHaveLength(MAX_PROJECTS);
  });
});

describe("one project asking another", () => {
  const two = (): ProjectsState => addProject(addProject(emptyProjects(), project("trip")), project("budget"));
  const at = (s: ProjectsState, name: string) => s.projects.find((p) => p.name === name) as Project;
  it("is remembered for the two, on both, and taken back on both", () => {
    const yes = pairProjects(two(), "pj_trip0000", "pj_budget00", true);
    expect(paired(at(yes, "trip"), at(yes, "budget"))).toBe(true);
    expect(paired(at(yes, "budget"), at(yes, "trip"))).toBe(true);
    expect(pairProjects(yes, "pj_trip0000", "pj_budget00", true)).toEqual(yes);
    expect(pairProjects(yes, "pj_budget00", "pj_trip0000", false)).toEqual(two());
    expect(pairProjects(two(), "pj_trip0000", "pj_trip0000", true)).toEqual(two());
    expect(pairProjects(two(), "pj_trip0000", "pj_gone0000", true)).toEqual(two());
  });
  it("is kept on this device, and one side alone is no yes", () => {
    const yes = pairProjects(two(), "pj_trip0000", "pj_budget00", true);
    expect(parseProjects(serializeProjects(yes)).state).toEqual(yes);
    const half = { ...yes, projects: yes.projects.map((p) => (p.name === "budget" ? project("budget") : p)) };
    expect(paired(at(half, "trip"), at(half, "budget"))).toBe(false);
    const odd = parseProjects(JSON.stringify({ ...two(), projects: [{ ...project("trip"), asks: ["pj_trip0000", 4, "x", "pj_budget00", "pj_budget00"] }] }));
    expect(odd.state.projects[0]?.asks).toEqual(["pj_budget00"]);
  });
});

const F = "dev.mini.files", R = "dev.mini.reader", E = "dev.mini.editor";
const file = (appId: string, id: string, title = id.replace(/\/$/, "").split(/[/:]/).pop() ?? id): SbEntry => ({ appId, id, kind: "item", title });
const idsOf = (s: ProjectsState, n = 0) => s.projects[n]?.items.map((i) => i.id);

describe("a file that is renamed or moved", () => {
  it("is followed in Files, Reader and the Editor, in every project, and named as it is now", () => {
    const rows = [file(F, "open:docs/plan.md"), file(E, "docs/plan.md"), file(R, "open:docs/plan.md", "The plan of 1998"), note("docs/plan.md"), file(F, "open:docs/plan.md.bak")];
    const { s } = withRows(rows);
    const two = addRows(addProject(s, project("work")), "pj_work0000", [file(R, "docs/plan.md")], 2).state;
    const after = followMoves(two, "docs/plan.md", "trips/route.md");
    expect(idsOf(after)).toEqual(["open:trips/route.md", "trips/route.md", "open:trips/route.md", "docs/plan.md", "open:docs/plan.md.bak"]);
    expect(after.projects[0]?.items.map((i) => i.title)).toEqual(["route.md", "route.md", "The plan of 1998", "plan.md", "plan.md.bak"].map((t, i) => (i === 3 ? "docs/plan.md" : t)));
    expect(idsOf(after, 1)).toEqual(["trips/route.md"]);
    expect(followMoves(after, "trips/route.md", "docs/plan.md")).toEqual(two);
  });

  it("goes along with its folder, whose own pointer moves too, and nothing beside it does", () => {
    const { s } = withRows([file(F, "open:docs/"), file(F, "open:docs/deep/"), file(E, "docs/deep/a.md"), file(R, "docs/b.pdf"), file(F, "open:docs2/"), file(E, "docs.md")]);
    const after = followMoves(s, "docs", "old/papers");
    expect(idsOf(after)).toEqual(["open:old/papers/", "open:old/papers/deep/", "old/papers/deep/a.md", "old/papers/b.pdf", "open:docs2/", "docs.md"]);
    expect(after.projects[0]?.items[0]?.title).toBe("papers");
  });

  it("keeps the folder the Editor put in a shared name right", () => {
    const { s } = withRows([file(E, "docs/a.md", "a.md · docs")]);
    expect(followMoves(s, "docs", "notes").projects[0]?.items[0]?.title).toBe("a.md · notes");
  });

  it("is one thing when it lands on one the project has, and changes nothing that is not it", () => {
    const { s } = withRows([file(F, "open:a.md"), file(F, "open:b.md")]);
    expect(idsOf(followMoves(s, "a.md", "b.md"))).toEqual(["open:b.md"]);
    expect(followMoves(s, "c.md", "d.md")).toBe(s);
    expect(followMoves(s, "a.md", "a.md")).toBe(s);
  });
});

describe("a PDF that is pinned", () => {
  const open = file(R, "open:a/b.pdf"), pin = file(R, "a/b.pdf");
  it("is the one that was open, for Reader only", () => {
    const { s, p } = withRows([open, pin]);
    expect(p.items).toHaveLength(1);
    expect(holds(p, pin)).toBe(true);
    expect(hasItem(p, { ...pin, addedAt: 0 } as never)).toBe(true);
    expect(heldBy(p, [pin])[0]?.live).toBe(pin);
    expect([...keysFor(p, pin)]).toEqual([keyOf(open)]);
    expect(looseOf([p], [pin])).toEqual([]);
    expect(idsOf(followLive(s, [pin], true))).toEqual(["a/b.pdf"]);
    expect(withRows([file(F, "open:x"), file(F, "x")]).p.items).toHaveLength(2);
  });
  it("saved twice before, has its row once and is taken out whole", () => {
    const p = { items: [open, pin].map((e) => ({ appId: R, id: e.id, kind: "item" as const, title: "b", addedAt: 0 })) };
    expect(heldBy(p, [pin]).map((h) => h.live)).toEqual([null, pin]);
    expect(keysFor(p, pin).size).toBe(2);
  });
});

describe("files that are not open", () => {
  const hit = (kind: string, appId: string, ref: string) => ({ id: `${kind}:${ref}`, kind, title: ref.split("/").pop(), appId, ref }) as never;
  const name = (id: string) => ({ [F]: "Files", [R]: "Reader", [E]: "Editor" })[id] ?? id;
  it("are found by the id their app's row has, but for a path too long for one", () => {
    expect(itemOfHit(hit("file", F, "a/b.md"), 5)).toEqual({ appId: F, id: "open:a/b.md", kind: "item", title: "b.md", addedAt: 5 });
    expect(itemOfHit(hit("document", R, "a/b.pdf"), 5)).toMatchObject({ appId: R, id: "open:a/b.pdf" });
    expect(itemOfHit(hit("file", F, "é".repeat(120)), 5)).toBeNull();
  });
  it("are listed once whoever found them, and say where they are and what opens them", () => {
    const hits = [hit("recent", E, "a/b.md"), hit("file", F, "a/b.md"), hit("file", F, "c.pdf"), hit("document", R, "c.pdf"), hit("recent", E, "only.ts")];
    const found = itemsOfHits(hits, { items: [] }, 1);
    expect(found.map((i) => [i.appId, i.id])).toEqual([[F, "open:a/b.md"], [R, "open:c.pdf"], [E, "only.ts"]]);
    expect(found.map((i) => fileWords(i, name))).toEqual(["a · Files", "Reader", "Editor"]);
    // One that is in the project already is that one, so it shows as in it.
    expect(itemsOfHits(hits, { items: [{ appId: E, id: "a/b.md", kind: "item", title: "b.md", addedAt: 0 }] }, 1)[0]?.appId).toBe(E);
  });
});
