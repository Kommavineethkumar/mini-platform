import { describe, expect, it } from "vitest";
import type { Item } from "../src/core";
import type { Rated } from "../src/healthCore";
import { nameList, tidyCount, tidyGroups, type TidyKind } from "../src/tidyCore";

const DAY = 86_400_000, NOW = 1_800_000_000_000;
const login = (id: string, over: Partial<Item> = {}): Item => ({ id, kind: "login", name: id, site: `https://${id}.example`, username: "ava", hasTotp: false, updatedAt: NOW - DAY, ...over });
const note = (id: string, name: string, updatedAt = NOW - DAY): Item => ({ id, kind: "note", name, hasTotp: false, updatedAt });
const find = (items: Item[], reused = new Map<string, string[]>(), left = new Set<string>()) => tidyGroups(items, reused, left, NOW);
const rows = (items: Item[], kind: TidyKind, reused?: Map<string, string[]>) => find(items, reused).find(g => g.kind === kind)?.rows ?? [];

it("finds nothing in a vault that is in order, whatever else is in it", () => {
  expect(find([login("bank"), login("mail"), note("n", "Wi-Fi Home"), { id: "k", kind: "api_key", name: "Key", site: "OpenAI", hasTotp: false }, { id: "p", kind: "portal_token", name: "Mini", site: "http://portal.example", hasTotp: false, updatedAt: 1 }])).toEqual([]);
  expect(find([])).toEqual([]);
});

describe("same site and username", () => {
  it("puts them in one row, the one changed last first, www and capitals aside", () => {
    const [row, ...more] = rows([login("bank"), login("old bank", { site: "http://www.bank.example/login", username: "Ava ", updatedAt: NOW - 90 * DAY }), login("bank 3", { site: "bank.example", updatedAt: NOW })], "twins");
    expect(more).toEqual([]);
    expect(row).toMatchObject({ press: "compare", title: "bank 3, bank and 1 more", why: "3 logins for bank.example with the username ava." });
    expect(row?.items.map(i => i.id)).toEqual(["bank 3", "bank", "old bank"]);
  });

  it("does not call two people on one site the same, nor logins without a username or a site", () => {
    expect(rows([login("a", { site: "x.example" }), login("b", { site: "x.example", username: "ben" })], "twins")).toEqual([]);
    expect(rows([login("a", { site: "x.example", username: "" }), login("b", { site: "x.example", username: undefined }), login("c", { site: "" }), login("d", { site: undefined })], "twins")).toEqual([]);
  });
});

it("names logins with no site or no username once each", () => {
  expect(rows([login("a", { site: " " }), login("b", { username: undefined }), login("c", { site: undefined, username: "" })], "gaps").map(r => [r.title, r.why, r.press])).toEqual([
    ["a", "No site, so Mini cannot offer it anywhere.", "settings"],
    ["b", "No username for b.example.", "settings"],
    ["c", "No site and no username, so Mini cannot offer it anywhere.", "settings"],
  ]);
});

it("names sites saved with http, but not addresses at home, and never what is written before the host", () => {
  const http = rows([login("shop", { site: "HTTP://ava:hunter2@shop.example/in" }), login("router", { site: "http://192.168.1.1" }), login("nas", { site: "http://nas.local" }), login("dev", { site: "http://localhost:3000" }), login("bank"), login("bare", { site: "bare.example" })], "http");
  expect(http.map(r => r.title)).toEqual(["shop"]);
  expect(http[0]?.why).toBe("Saved as http://shop.example. Most sites have a safer address that starts with https.");
});

it("names logins not changed for over a year, and only those with a date", () => {
  expect(rows([login("a", { updatedAt: NOW - 400 * DAY }), login("b", { updatedAt: NOW - 364 * DAY }), login("c", { updatedAt: undefined })], "old").map(r => [r.title, r.why, r.press])).toEqual([["a", "Last changed 13 months ago.", "change"]]);
});

it("names logins that share a password, and not a second time for their age", () => {
  const items = [login("a", { updatedAt: NOW - 400 * DAY }), login("b"), login("c")];
  const reused = new Map([["a", ["b"]], ["b", ["a"]], ["gone", ["a"]]]);
  expect(rows(items, "reused", reused).map(r => [r.title, r.why, r.press])).toEqual([["a", "Uses the same password as b.", "change"], ["b", "Uses the same password as a.", "change"]]);
  expect(rows(items, "old", reused)).toEqual([]);
  expect(rows([items[0] as Item], "reused", new Map([["a", ["b"]]]))).toEqual([]); // the other one is gone
});

describe("copies kept from an unfinished password change", () => {
  const copyName = "Bank (ava): new password, not saved on the login yet";
  it("leads to the login, and says when it was changed since", () => {
    const bank = login("v1", { name: "Bank" });
    expect(rows([bank, note("n", copyName, NOW)], "kept")).toMatchObject([{ title: "Bank", press: "show", items: [{ id: "v1" }], why: "A new password was made and is not saved on this login yet. Vault has a copy." }]);
    expect(rows([bank, note("n", copyName, NOW - 2 * DAY)], "kept")[0]?.why).toContain("The login was changed after it");
  });
  it("leads to the copy itself when its login is gone", () => {
    expect(rows([note("n", copyName)], "kept")).toMatchObject([{ title: copyName, items: [{ id: "n" }] }]);
  });
});

it("keeps out what was left as it is, until there is something new about it", () => {
  const two = [login("a", { site: "x.example" }), login("b", { site: "x.example" })];
  const row = rows(two, "twins")[0];
  if (!row) throw new Error("no row");
  const left = new Set([row.key]);
  expect(find(two, new Map(), left)).toEqual([]);
  expect(tidyCount(find([...two, login("c", { site: "x.example" })], new Map(), left))).toBe(1);
});

it("shows what is half done first and what can wait last", () => {
  const all = find([
    login("a", { updatedAt: NOW - 400 * DAY }), login("b", { site: "http://b.example" }), login("c", { username: "" }), login("d", { site: "x.example" }), login("e", { site: "x.example" }), note("n", "Gone: new password, not saved on the login yet"),
  ], new Map([["b", ["c"]], ["c", ["b"]]]));
  expect(all.map(g => g.kind)).toEqual(["kept", "reused", "old", "twins", "gaps", "http"]);
  expect(tidyCount(all)).toBe(7);
});

describe("with what Mini says about each password", () => {
  const rated = (of: Record<string, Rated>) => new Map(Object.entries(of));
  it("puts each login in one group, the worst that is true of it, and the worst first", () => {
    const items = [login("fair"), login("weak"), login("mail"), login("easy", { updatedAt: NOW - 400 * DAY }), login("shop"), login("aged", { updatedAt: NOW - 400 * DAY }), login("older", { updatedAt: NOW - 900 * DAY })];
    const shared = new Map([["mail", ["shop", "easy"]], ["shop", ["mail", "easy"]], ["easy", ["mail", "shop"]]]);
    const found = tidyGroups(items, shared, new Set(), NOW, rated({ fair: { score: 2 }, weak: { score: 1, why: "short" }, easy: { score: 0, why: "common" }, mail: { score: 4 }, shop: { score: 4 }, aged: { score: 3 }, older: { score: 3 } }));
    expect(found.map(g => [g.kind, ...g.rows.map(r => r.title)])).toEqual([["weak", "easy", "weak"], ["reused", "mail", "shop"], ["old", "older", "aged"]]);
    expect(found[0]?.rows.map(r => [r.why, r.press])).toEqual([["Very weak. A common word with little added. Also used for mail and shop.", "change"], ["Weak. Too short to be hard to guess.", "change"]]);
  });
  it("does not hold two copies of one login against each other", () => {
    const two = [login("a", { site: "https://x.example" }), login("b", { site: "https://www.x.example/in", username: "Ava" })];
    const shared = new Map([["a", ["b"]], ["b", ["a"]]]);
    expect(find(two, shared).map(g => g.kind)).toEqual(["twins"]);
  });
});

it("lists names by at most two and a number", () => {
  expect([["A"], ["A", "B"], ["A", "B", "C", "D"]].map(nameList)).toEqual(["A", "A and B", "A, B and 2 more"]);
});
