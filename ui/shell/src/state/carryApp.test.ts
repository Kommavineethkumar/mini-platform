import { describe, expect, it } from "vitest";
import { carryNotes, carryPlaces, copyWords, goesWords, missingApps, missingWords, readCopies, readParcel, staysWords } from "./carryApp";

const sha = "a".repeat(64);
const good = { project: "p1", name: "Tally", about: "Counts", picture: "data:image/svg+xml,%3Csvg%3E", header: { name: "Tally" }, html: "<h1>x</h1>", number: 5, version: sha, keeps: true, uses: ["board.cards.list.v1"], fromTeam: false, shown: false };
const app = (id: string, name: string, actions: string[], enabled = true) => ({ id, enabled, manifest: { name, actions: actions.map((a) => ({ id: a })) } }) as never;

describe("the parcel, read again", () => {
  it("keeps what is named and nothing else", () => {
    expect(readParcel({ ...good, type: "mini.builder.carry", chat: ["secret"], turns: [1] })).toEqual(good);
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
  expect(copyWords([row], good, "Garden")).toEqual({ same: false, said: "Garden has a copy from version 3.", changed: "It was changed there since. Your version goes on top, and Undo there brings the changes back." });
  expect(copyWords([{ ...row, version: sha, changed: false }], good, "Garden")).toMatchObject({ same: true, said: "Garden has a copy of this version already." });
  expect(copyWords([row, row], good, "Garden").said).toBe("Garden has 2 copies. The latest is from version 3.");
  expect(copyWords(readCopies("x"), good, "Garden").said).toBe("");
});
