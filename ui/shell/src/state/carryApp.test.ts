import { describe, expect, it } from "vitest";
import { carryNotes, carryPlaces, copyChoices, goesWords, knownTo, missingApps, missingWords, readCopies, readParcel, staysWords } from "./carryApp";

const sha = "a".repeat(64);
const good = { project: "p1", name: "Tally", about: "Counts", picture: "data:image/svg+xml,%3Csvg%3E", header: { name: "Tally" }, html: "<h1>x</h1>", number: 5, version: sha, keeps: true, uses: ["board.cards.list.v1"], fromTeam: false, shown: false };
const app = (id: string, name: string, actions: string[], enabled = true) => ({ id, enabled, manifest: { name, actions: actions.map((a) => ({ id: a })) } }) as never;

describe("the parcel, read again", () => {
  it("keeps what is named and nothing else", () => {
    expect(readParcel({ ...good, type: "mini.builder.carry", chat: ["secret"], turns: [1] })).toEqual(good);
  });
  it("takes the tour along, and leaves one that is too big", () => {
    const tour = { steps: [{ title: "Hello", text: "" }] };
    expect(readParcel({ ...good, tour })?.tour).toEqual(tour);
    for (const bad of ["x", [1], { steps: "y".repeat(8001) }]) expect(readParcel({ ...good, tour: bad })).toEqual(good);
  });
  it("is refused when it is not an app, or too big", () => {
    for (const bad of [{ project: "../x" }, { project: 3 }, { html: "" }, { html: "x".repeat(96 * 1024 + 1) }, { header: null }, { header: { x: "y".repeat(70_000) } }, { number: 0 }, { number: 1.5 }, { version: "abc" }]) expect(readParcel({ ...good, ...bad })).toBeNull();
  });
  it("draws only a picture that is one, and drops what is not an action", () => {
    expect(readParcel({ ...good, picture: "https://evil.example/x.png", uses: ["x", 3, "a.b.v1", "a.b.v1"], keeps: "yes" })).toMatchObject({ picture: "", uses: ["a.b.v1"], keeps: false });
  });
});

it("offers every workspace but the one in front, and says whose each is", () => {
  const tree = { local: [{ id: "personal", name: "Home" }, { id: "side", name: "Side" }], accounts: [{ id: "acc", orgs: [{ id: "o", name: "Acme", workspaces: [{ id: "acc/g", name: "Garden", projects: [] }] }] }], active: { workspace: "personal" } } as never;
  expect(carryPlaces(tree, "personal").map((p) => [p.name, p.whose, p.team])).toEqual([["Side", "Personal", false], ["Garden", "Acme", true]]);
  expect(carryPlaces(null, "personal")).toEqual([]);
});

it("says what goes and what stays, and only what applies", () => {
  expect(goesWords(good)).toEqual(["The app as it is now, version 5", "Its name and icon", "What is written in the app itself"]);
  expect(staysWords({ keeps: false, shown: false })).toEqual(["Your chat with Builder and earlier versions"]);
  expect(staysWords({ keeps: true, shown: true })).toEqual(["What people put in it", "Your chat with Builder and earlier versions", "What the team said about it"]);
  expect(carryNotes({ fromTeam: false }, { name: "Side", team: false }, [])).toEqual([]);
  expect(carryNotes({ fromTeam: true }, { name: "Garden", team: true }, [])).toEqual(["Only you see it in Garden, until you show it to the team.", "It started from a teammate’s app, and what they wrote in it goes along."]);
});

it("names the apps it works with that are off or missing there", () => {
  const here = [app("b", "Board", ["board.cards.list.v1"]), app("n", "Notes", ["notes.list.v1"]), app("x", "Files", ["files.list.v1"])];
  const uses = ["board.cards.list.v1", "notes.list.v1"];
  expect(missingApps(uses, here, [app("b", "Board", [], false), app("n", "Notes", [])])).toEqual([{ name: "Board", off: true }]);
  expect(missingWords([{ name: "Board", off: true }], "Garden")).toBe("It works with Board, which is off in Garden. That part waits until Board is on.");
  expect(missingWords(missingApps(uses, here, []), "Garden")).toBe("It works with Board and Notes, which are off or not in Garden. Those parts wait until they are on.");
  expect(missingWords([], "Garden")).toBe("");
});

it("says which copy is there, and whether it was changed", () => {
  const [row] = readCopies({ copies: [{ project: "c", name: "Tally", number: 3, version: "b".repeat(64), changed: true }, { project: 1 }, null] });
  if (!row) throw new Error("no copy read");
  expect(copyChoices([row], good, "Garden")).toMatchObject({ said: "Garden has a copy from version 3.", choices: [{ how: "bring", sub: "It was changed there since. Your version goes on top, and Undo there brings the changes back." }, { how: "another" }] });
  expect(copyChoices([{ ...row, version: sha, changed: false }], good, "Garden")).toMatchObject({ said: "Garden has a copy of this version already.", choices: [{ how: "another" }] });
  expect(copyChoices([row, row], good, "Garden").said).toBe("Garden has 2 copies. The latest is from version 3.");
  expect(copyChoices(readCopies("x"), good, "Garden")).toEqual({ said: "", choices: [] });
});

describe("the app that this one was copied from", () => {
  const row = { project: "s", name: "Tally", number: 1, version: "b".repeat(64), changed: false, news: true, now: 5, at: "c".repeat(64), source: true };
  const ways = (over: object) => { const r = copyChoices(readCopies({ copies: [{ ...row, ...over }] }), good, "Home"); return [r.said, ...r.choices.map((c) => c.how)]; };
  it("is brought to this version first, or both are put together where that works, and never more than three choices", () => {
    expect(ways({})).toEqual(["Home has the app this was copied from.", "bring", "another"]);
    expect(ways({ changed: true, both: true })).toEqual(["Home has the app this was copied from.", "both", "bring", "another"]);
    expect(ways({ changed: true, both: false })).toEqual(["Home has the app this was copied from.", "bring", "another"]);
    expect(ways({ news: false })).toEqual(["Home has this version already, in the app this was copied from.", "another"]);
  });
  it("is where this one can get what is new, when only that one was changed, and only from a page that can be read", () => {
    const newer = { ...good, project: "s", number: 7 };
    expect(ways({ changed: true, news: false, newer })).toEqual(["The app this was copied from was changed in Home, and nothing is new here.", "fetch", "bring", "another"]);
    expect(ways({ changed: true, news: false, newer: { ...newer, html: "" } })).toEqual(["Home has the app this was copied from.", "bring", "another"]);
    expect(ways({ changed: true, news: false, newer: { ...newer, project: "other" } })).toEqual(["Home has the app this was copied from.", "bring", "another"]);
  });
  it("is read from the parcel, and each workspace is told only what came from it", () => {
    const took = (workspace: string) => ({ workspace, app: "s", number: 2, version: sha, page: sha, time: 9 });
    const p = readParcel({ ...good, origin: { workspace: "home", app: "s", more: 1 }, took: [took("home"), took("acc/y"), { ...took("home"), page: "x" }, null], since: 4, busy: true });
    expect(p).toEqual({ ...good, origin: { workspace: "home", app: "s" }, took: [took("home"), took("acc/y")], since: 4, busy: true });
    expect(p && knownTo(p, "home")).toEqual({ took: [took("home")], since: 4 });
    expect(readParcel({ ...good, origin: { workspace: "a b", app: "s" }, took: "x", since: "x", busy: 1 })).toEqual(good);
  });
});
