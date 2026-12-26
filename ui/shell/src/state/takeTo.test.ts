// @vitest-environment happy-dom
// Taking something to another place: who may ask, where words and shapes may go, the order they are offered in, and the words shown.
import { beforeEach, describe, expect, it } from "vitest";
import type { Context, ContextsTree } from "@mini/types";
import { must } from "../testSupport";
import { canWriteIn, findPlaces, lastPlaces, mayTakeFrom, notePlace, placeAudience, placeKey, placeName, placeWhere, staysWords, takePlaces, takeWords } from "./takeTo";

const prj = (id: string, role = "member") => ({ id, name: `Project ${id}`, role });
const ws = (acc: string, id: string, role: string, ...projects: ReturnType<typeof prj>[]) => ({ id: `${acc}/${id}`, name: `Space ${id}`, role, projects });
const user = { id: "u", email: "", name: "Me" };
const tree: ContextsTree = {
  local: [{ id: "local:home", name: "Home" }, { id: "local:side", name: "Side" }],
  accounts: [
    { id: "acc", portalUrl: "", user, orgs: [
      { id: "acme", name: "Acme", role: "member", workspaces: [ws("acc", "design", "member", prj("d2"), prj("d1"), prj("d3", "viewer")), ws("acc", "art", "member"), ws("acc", "read", "viewer", prj("r1"))] },
      { id: "beta", name: "Beta", role: "member", workspaces: [ws("acc", "far", "member")] },
      { id: "visit", name: "Visit", role: "guest", workspaces: [ws("acc", "guest", "member")] },
    ] },
    // The same organisation id on another account is another organisation.
    { id: "two", portalUrl: "", user, orgs: [{ id: "acme", name: "Acme Two", role: "member", workspaces: [ws("two", "other", "member")] }] },
  ],
  active: { workspace: "local:home" },
};
const HOME: Context = { workspace: "local:home" };
const at = (workspace: string, project?: string): Context => ({ account: "acc", org: "acme", workspace: `acc/${workspace}`, ...(project ? { project } : {}) });
const names = (from: Context, carries: "words" | "shape", last?: string[]) => takePlaces(tree, from, carries, last).places.map(placeName);
const ALL = ["Home", "Project d1", "Project d2", "Side", "Space art", "Space design", "Space far", "Space other"];

beforeEach(() => localStorage.clear());

describe("who may ask", () => {
  it("is Creative alone", () => {
    expect(mayTakeFrom("dev.mini.creative")).toBe(true);
    for (const app of ["dev.mini.notes", "core", "constructor", ""]) expect(mayTakeFrom(app)).toBe(false);
  });
});

describe("where it may go", () => {
  it("offers every place the person can add to but the one it is in: words of their own, and any shape", () => {
    expect(names(HOME, "words")).toEqual(ALL.filter((n) => n !== "Home"));
    expect([...names(at("art"), "shape")].sort()).toEqual(ALL.filter((n) => n !== "Space art"));
    expect(takePlaces(tree, HOME, "words").stays).toBeUndefined();
    expect(takePlaces(tree, at("art"), "shape").stays).toBeUndefined();
  });
  it("keeps a team's words in its organisation, on the same account, and says whose rule it was", () => {
    expect(takePlaces(tree, at("design", "d1"), "words")).toMatchObject({ stays: "Acme" });
    expect(names(at("design", "d1"), "words")).toEqual(["Project d2", "Space art", "Space design"]);
  });
  it("sends words nowhere from a team place whose organisation is not known", () => {
    expect(takePlaces(tree, { account: "acc", workspace: "acc/design" }, "words").places).toEqual([]);
  });
  it("leaves out places the person can only read, without calling that the organisation's rule", () => {
    for (const [c, may] of [[at("design", "d3"), false], [at("read"), false], [at("read", "r1"), false], [{ account: "acc", org: "visit", workspace: "acc/guest" }, false], [at("art"), true], [HOME, true], [at("gone"), false], [at("design", "gone"), false], [{ workspace: "local:gone" }, false]] as const) expect(canWriteIn(tree, c)).toBe(may);
    const account = must(tree.accounts[0]), only: ContextsTree = { ...tree, local: [], accounts: [{ ...account, orgs: [{ ...must(account.orgs[0]), workspaces: [ws("acc", "design", "member"), ws("acc", "read", "viewer")] }] }] };
    expect(takePlaces(only, at("design"), "words")).toEqual({ places: [] });
  });
  it("is none while the workspaces are not known", () => { expect(takePlaces(null, HOME, "shape")).toEqual({ places: [] }); });
});

describe("the order", () => {
  it("is the projects of the same workspace, then the rest by name", () => {
    expect(names(at("design"), "shape")).toEqual(["Project d1", "Project d2", "Home", "Side", "Space art", "Space far", "Space other"]);
  });
  it("puts the places taken to last first, the newest of them leading", () => {
    notePlace({ workspace: "local:side" }); notePlace(at("art")); notePlace({ workspace: "local:side" });
    expect(lastPlaces()).toEqual([placeKey({ workspace: "local:side" }), placeKey(at("art"))]);
    expect(names(at("design"), "shape", lastPlaces()).slice(0, 4)).toEqual(["Side", "Space art", "Project d1", "Project d2"]);
    expect(names(at("design"), "words", lastPlaces())).toEqual(["Space art", "Project d1", "Project d2"]);
  });
  it("remembers five on this device, and nothing it cannot read", () => {
    for (let i = 0; i < 8; i++) notePlace({ workspace: `local:${i}` });
    expect(lastPlaces()).toHaveLength(5);
    for (const bad of ["{", "{}", "[1, null, \"\"]"]) { localStorage.setItem("mini.take.last.v1", bad); expect(lastPlaces()).toEqual([]); }
  });
});

describe("the words", () => {
  const all = takePlaces(tree, HOME, "shape").places, by = (name: string) => must(all.find((p) => placeName(p) === name));
  it("say where a place belongs and who sees what is added", () => {
    expect([placeWhere(by("Project d1")), placeAudience(by("Project d1"))]).toEqual(["Space design · Acme", "Everyone in Project d1"]);
    expect([placeWhere(by("Space art")), placeAudience(by("Space art"))]).toEqual(["Workspace · Acme", "Everyone in Space art"]);
    expect([placeWhere(by("Side")), placeAudience(by("Side"))]).toEqual(["Personal workspace", "Only you"]);
  });
  it("say what goes", () => {
    expect(takeWords("words", { title: "Names", lines: ["a"], count: 4 })).toBe("4 cards from “Names”");
    expect(takeWords("words", { title: "Names", count: 1 })).toBe("1 card from “Names”");
    expect(takeWords("words", { title: "Names" })).toBe("Cards from “Names”");
    expect(takeWords("shape", { title: "Names", count: 4 })).toBe("The shape of “Names”, with no cards");
    expect(staysWords("Acme")).toBe("Cards from Acme stay in Acme. A session's shape can go further.");
  });
  it("find a place by any of its names", () => {
    expect(findPlaces(all, " D1 design ").map(placeName)).toEqual(["Project d1"]);
    expect(findPlaces(all, "beta").map(placeName)).toEqual(["Space far"]);
    expect(findPlaces(all, "")).toHaveLength(all.length);
  });
});
