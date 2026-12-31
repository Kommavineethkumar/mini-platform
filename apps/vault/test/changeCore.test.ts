// What "Change password" may offer to save. Mini's `saveLogin` finds the login by site and sign-in name (vault_cap.rs), so each
// case that could reach another login, or make a second one, is refused here.
import { describe, expect, it } from "vitest";
import { changeFromParams, changedSince, isKept, keptFor, keptForEach, keptName, passwordPageUrl, savedId, saveTarget, siteHost } from "../src/changeCore";
import type { Item } from "../src/core";

const login = (id: string, site: string | undefined, username?: string): Item => ({ id, name: `Login ${id}`, kind: "login", site, username, hasTotp: false });

describe("the host a site is matched by", () => {
  it("follows the steps of host_of in vault.rs", () => {
    const cases: [string | undefined, string][] = [
      ["github.com", "github.com"], [" HTTPS://GitHub.com/login?a=b#c ", "github.com"], ["https://github.com:8443/x", "github.com"], ["localhost:3000", "localhost"],
      ["https://ava:pw@example.com/", "example.com"], ["www.example.com", "www.example.com"], ["bücher.example", "bücher.example"],
      ["the box in the hall", ""], ["https://[::1]:80", ""], ["", ""], [undefined, ""], ["x".repeat(254), ""],
    ];
    for (const [site, host] of cases) expect(siteHost(site), String(site)).toBe(host);
  });
});

describe("whether a save can only reach this login", () => {
  const mine = login("1", "https://Example.com/login", "ava");
  it("hands over the host and the sign-in name, never the rest of the address", () => {
    expect(saveTarget(mine, [mine, login("2", "example.com", "ben"), login("3", "www.example.com", "ava"), login("4", "other.example", "ava")])).toEqual({ ok: true, site: "example.com", username: "ava" });
  });
  it("refuses when another login has the same site and sign-in name, however the site is written", () => {
    for (const site of ["example.com", "http://EXAMPLE.com:8080/x", "https://u@example.com"]) {
      expect(saveTarget(mine, [mine, login("2", site, "ava")]), site).toEqual({ ok: false, why: "“Login 2” has the same site and username, so saving here could change the wrong one." });
    }
  });
  it("is not confused by an API key or a note for the same site", () => {
    expect(saveTarget(mine, [mine, { ...login("2", "example.com", "ava"), kind: "api_key" }]).ok).toBe(true);
  });
  it("refuses an empty sign-in name, one Mini would trim, a site with no host, and anything that is not a login", () => {
    for (const item of [login("1", "example.com"), login("1", "example.com", ""), login("1", "example.com", "ava "), login("1", "example.com", "\tava"), login("1", "the box in the hall", "ava"), login("1", undefined, "ava"), { ...mine, kind: "note" }]) {
      expect(saveTarget(item, [item]).ok, JSON.stringify(item)).toBe(false);
    }
  });
});

describe("the page to change a password on", () => {
  it("is the web standard's address on the same site", () => {
    expect(passwordPageUrl("example.com")).toBe("https://example.com/.well-known/change-password");
    expect(passwordPageUrl("http://example.com:8080/a/b?c=d#e")).toBe("http://example.com:8080/.well-known/change-password");
  });
  it("is none for what is not a web address, or an address that carries a name or password", () => {
    for (const site of [undefined, "", "the box in the hall", "ftp://example.com", "https://ava:pw@example.com/"]) expect(passwordPageUrl(site), String(site)).toBeNull();
  });
});

describe("a change handed to the side panel", () => {
  it("is taken when it was just made, and never from an old layout or odd params", () => {
    const now = 1_000_000;
    expect(changeFromParams({ changePassword: "v1", at: now - 1000 }, now)).toBe("v1");
    for (const p of [undefined, null, "v1", {}, { changePassword: "v1" }, { changePassword: "v1", at: now - 61_000 }, { changePassword: 7, at: now }, { changePassword: "x".repeat(201), at: now }, { changePassword: "v1", at: "now" }]) expect(changeFromParams(p, now), JSON.stringify(p)).toBeNull();
  });
});

describe("Mini's answer to a save", () => {
  it("names the login it changed, or nothing when it is not such an answer", () => {
    for (const status of ["updated", "unchanged", "created"]) expect(savedId({ status, item: { id: "v1" } })).toBe("v1");
    for (const a of [null, undefined, {}, { status: "updated" }, { status: "odd", item: { id: "v1" } }, { status: "updated", item: { id: 1 } }]) expect(savedId(a), JSON.stringify(a)).toBeNull();
  });
});

describe("the copy of a new password kept in the vault", () => {
  const mine = login("1", "example.com", "ava");
  const note = (id: string, name: string, updatedAt = 5): Item => ({ id, name, kind: "note", hasTotp: false, updatedAt });
  const numbered = (n: string) => `Login 1 (ava): new password${n}, not saved on the login yet`;
  const base = numbered("");
  it("is named after the login, and numbered while an earlier one is there", () => {
    expect(keptName(mine, [mine])).toBe(base);
    expect(keptName(mine, [mine, note("a", base), note("b", numbered(" 2"))])).toBe(numbered(" 3"));
    expect(keptName({ ...mine, name: "x".repeat(300), username: "y".repeat(300) }, []).length).toBeLessThan(150);
  });
  it("is found again by that name, and by no other", () => {
    const items = [mine, note("a", base), note("b", numbered(" 2")), note("c", "Login 1 (ava): door code"), note("d", "Login 2 (ava): new password, not saved on the login yet"), { ...note("e", base), kind: "api_key" }];
    expect(keptFor(mine, items).map(i => i.id)).toEqual(["a", "b"]);
    expect(items.filter(isKept).map(i => i.id)).toEqual(["a", "b", "d"]);
    expect(keptFor(note("a", base), items)).toEqual([]);
  });
  it("is given to neither of two logins it could belong to", () => {
    expect(keptFor(mine, [mine, { ...login("9", "other.example", "ava"), name: "Login 1" }, note("a", base)])).toEqual([]);
  });
  it("may be on the login already when the login was changed after it", () => {
    expect(changedSince({ ...mine, updatedAt: 6 }, note("a", base))).toBe(true);
    expect(changedSince({ ...mine, updatedAt: 5 }, note("a", base))).toBe(false);
    expect(changedSince({ ...mine, updatedAt: 6 }, { ...note("a", base), updatedAt: undefined })).toBe(false);
  });
});

it("finds the copies of every login as it does for one, and reads each name a few times however many logins there are", () => {
  let read = 0;
  const make = (id: string, kind: string, name: string, username?: string): Item => ({ id, kind, username, hasTotp: false, get name() { read++; return name; } });
  const items = [make("a", "login", "Bank", "ava"), make("b", "login", "Mail", "ava"), make("c", "login", "Mail", "ava"), make("d", "login", "Shop")];
  for (const login of items.slice(0, 4)) items.push(make(`n${login.id}`, "note", keptName(login, items), undefined));
  items.push(make("n2", "note", keptName(items[0] as Item, items)));
  const each = keptForEach(items);
  for (const item of items) expect(each(item)).toEqual(keptFor(item, items));
  expect(each(items[0] as Item).map(i => i.id)).toEqual(["na", "n2"]);
  expect(each(items[1] as Item)).toEqual([]);
  const many = Array.from({ length: 400 }, (_, i) => make(`l${i}`, "login", `Login ${i}`, "ava"));
  read = 0;
  const all = keptForEach(many);
  for (const login of many) all(login);
  expect(read).toBeLessThan(400 * 5);
});
