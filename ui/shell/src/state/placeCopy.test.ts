// Where files may be copied to (docs/design/copy-to-workspace.md): the organisation rule and what the panel is given.
import { describe, expect, it } from "vitest";
import type { ContextsTree } from "@mini/types";
import { mayCopyTo, parsePlaceAsk, parsePlaceCopied, parsePlaceUndone } from "@mini/types/placeCopy";
import { copyPlaces, copyWords } from "./placeCopy";

const HOME = { workspace: "local:home" }, SIDE = { workspace: "local:side" };
const team = (org: string, ws: string, account = "acct_1") => ({ account, org, workspace: `${account}/${ws}` });
const org = (id: string, name: string, ws: string[], account = "acct_1") => ({ id, name, workspaces: ws.map((w) => ({ id: `${account}/${w}`, name: w, role: "member", projects: [], ...(w === "bare" ? {} : { folder: `/x/${w}` }) })) });
const TREE = {
  active: HOME, local: [{ id: "local:home", name: "Home", folder: "/h" }, { id: "local:side", name: "Side" }],
  accounts: [{ id: "acct_1", portalUrl: "", user: { id: "u", email: "", name: "" }, orgs: [org("acme", "Acme", ["design", "sales", "bare"]), org("beta", "Beta", ["lab"])] }, { id: "acct_2", portalUrl: "", user: { id: "v", email: "", name: "" }, orgs: [org("acme", "Acme", ["other"], "acct_2")] }],
} as unknown as ContextsTree;

describe("mayCopyTo", () => {
  it("lets a personal workspace copy anywhere but to itself", () => {
    expect(mayCopyTo(HOME, SIDE)).toBe("yes");
    expect(mayCopyTo(HOME, team("acme", "design"))).toBe("yes");
    expect(mayCopyTo(HOME, HOME)).toBe("same");
  });
  it("keeps an organisation's files in its own workspaces", () => {
    const at = team("acme", "design");
    expect(mayCopyTo(at, team("acme", "sales"))).toBe("yes");
    expect(mayCopyTo({ ...at, project: "p1" }, at)).toBe("same");
    for (const to of [HOME, team("beta", "lab"), team("acme", "other", "acct_2"), { account: "acct_1", workspace: "acct_1/sales" }]) expect(mayCopyTo(at, to)).toBe("organisation");
  });
  it("counts what is unclear as another organisation", () => {
    expect(mayCopyTo({ workspace: "acct_1/design" }, HOME)).toBe("organisation");
    expect(mayCopyTo({ account: "acct_1", workspace: "acct_1/design" }, { account: "acct_1", workspace: "acct_1/sales" })).toBe("organisation");
    expect(mayCopyTo(undefined, HOME)).toBe("organisation");
    expect(mayCopyTo(HOME, { workspace: "" })).toBe("organisation");
  });
});

it("offers a personal workspace every other one, and says which has no folder", () => {
  const p = copyPlaces(TREE, HOME);
  expect(p?.from).toMatchObject({ name: "Home", team: false });
  expect(p?.to.map((x) => [x.name, x.team, x.folder])).toEqual([["Side", false, false], ["design", true, true], ["sales", true, true], ["bare", true, false], ["lab", true, true], ["other", true, true]]);
  expect(p?.held).toBe(0);
});
it("offers a team workspace only its organisation's others, and counts what it holds back", () => {
  const p = copyPlaces(TREE, team("acme", "design"));
  expect(p?.from.org).toBe("Acme");
  expect(p?.to.map((x) => x.name)).toEqual(["sales", "bare"]);
  expect(p?.held).toBe(4);
});
it("offers nothing where there is one workspace, or for one that is not the person's", () => {
  expect(copyPlaces({ active: HOME, local: [{ id: "local:home", name: "Home" }], accounts: [] }, HOME)?.to).toEqual([]);
  expect(copyPlaces(TREE, { workspace: "local:gone" })).toBeNull();
  expect(copyPlaces(null, HOME)).toBeNull();
});
it("says what goes along and what stays", () => {
  expect(copyWords({ items: [{ kind: "file" }], left: 0 })).toEqual({ along: "The file as it is now", stays: "Its earlier versions, marks and comments" });
  expect(copyWords({ items: [{ kind: "dir" }], left: 1 })).toEqual({ along: "The folder as it is now, with what is in it", stays: "Their earlier versions, marks and comments, and 1 item Files keeps closed or can't copy" });
});

it("reads only well formed messages", () => {
  const ask = { id: "abcdefgh", items: [{ title: "a\u202e\nb", kind: "file", path: "secret/a" }], files: 1, bytes: 2, left: 0 };
  expect(parsePlaceAsk(ask)).toEqual({ ...ask, items: [{ title: "a b", kind: "file" }] });
  for (const bad of [{ id: "x" }, { items: [] }, { items: [{ title: "a", kind: "link" }] }, { items: Array(201).fill(ask.items[0]) }, { files: -1 }, { bytes: 1.5 }, { left: "1" }]) expect(parsePlaceAsk({ ...ask, ...bad })).toBeNull();
  expect(parsePlaceCopied({ id: "abcdefgh", items: [{ path: "Trip/a.md", kind: "file" }] })).toEqual({ id: "abcdefgh", items: [{ path: "Trip/a.md", kind: "file" }] });
  for (const path of ["", "/etc/x", "../x", "a/../b", "a//b", "a\nb"]) {
    expect(parsePlaceCopied({ id: "abcdefgh", items: [{ path, kind: "file" }] })).toBeNull();
    expect(parsePlaceUndone({ id: "abcdefgh", paths: [path] })).toBeNull();
  }
});
