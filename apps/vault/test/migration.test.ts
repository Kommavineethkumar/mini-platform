// The export of an authenticator app, read byte by byte: what is there, what Vault cannot make codes for, and what is damaged.
import { expect, it } from "vitest";
import { firstChoices } from "../src/AddMany";
import type { Item } from "../src/core";
import { base32, gather, isExport, readExport, type ExportPart } from "../src/migration";
import { readSetup } from "../src/otpauth";
import { code, exported } from "./exported";

const part = (link: string): ExportPart => { const r = readExport(link); if (!r.ok) throw new Error(r.why); return r.part; };

it("reads an export that another tool made", () => {
  const link = "otpauth-migration://offline?data=CjEKCkhlbGxvId6tvu8SGEV4YW1wbGU6YWxpY2VAZ29vZ2xlLmNvbRoHRXhhbXBsZTAC";
  expect([isExport(link), isExport("otpauth://totp/a?secret=b")]).toEqual([true, false]);
  const [one] = part(link).codes;
  expect(one).toMatchObject({ issuer: "Example", account: "alice@google.com", why: "", setup: { digits: 6, period: 30, algorithm: "SHA1" } });
  expect(one?.setup?.secret).toContain("secret=JBSWY3DPEHPK3PXP&");
});

it("keeps digits and algorithm, names odd accounts safely, and gives links that Vault itself can read", () => {
  const { codes } = part(exported([code({ name: "Harbor & Co: ava+x@mail.example", algorithm: 2, digits: 2 }), code({ name: "ünï", issuer: "", key: [1, 2, 3, 4, 5, 6, 7] })]));
  expect(codes.map(c => [c.issuer, c.account])).toEqual([["Harbor & Co", "ava+x@mail.example"], ["", "ünï"]]);
  for (const c of codes) {
    const again = readSetup(c.setup?.secret ?? "");
    expect(again).toMatchObject({ ok: true, setup: { issuer: c.issuer, account: c.account, digits: c.setup?.digits, algorithm: c.setup?.algorithm } });
  }
  expect(codes[0]?.setup).toMatchObject({ digits: 8, algorithm: "SHA256" });
  // RFC 4648, without padding.
  expect(["f", "fo", "foo", "foob", "fooba", "foobar"].map(t => base32(new TextEncoder().encode(t)))).toEqual(["MY", "MZXQ", "MZXW6", "MZXW6YQ", "MZXW6YTB", "MZXW6YTBOI"]);
});

it("says why a code cannot be added", () => {
  const { codes } = part(exported([code({ type: 1 }), code({ algorithm: 4 }), code({ digits: 9 }), code({ type: 0 }), code({ key: [] })]));
  expect(codes.every(c => !c.setup)).toBe(true);
  expect(codes.map(c => c.why)).toEqual(["its codes count up instead of following the clock", "it uses MD5, which Vault cannot make codes with", "its codes have a length that Vault cannot make", "Vault does not know this kind of code", "it has no key"]);
});

it("refuses a damaged export whole", () => {
  const good = exported([code({})]), data = decodeURIComponent(good.split("data=")[1] ?? "");
  const cut = `otpauth-migration://offline?data=${encodeURIComponent(btoa(atob(data).slice(0, 12)))}`;
  for (const link of [cut, "otpauth-migration://offline?data=", "otpauth-migration://offline?data=%%%", "otpauth-migration://offline", `otpauth-migration://offline?data=${btoa("hello")}`, exported([]), exported([code({})], { size: 2, index: 2 }), "https://a.example?data=CjEK"]) expect(readExport(link).ok, link).toBe(false);
  // A "+" that came through as a space, and the letters of web addresses.
  expect(part(good.replace(/%2B/g, " ").replace(/%2F/g, "_")).codes.length).toBe(1);
});

it("puts the pictures of one export together, each code once, and says how many are missing", () => {
  const first = part(exported([code({ name: "a" }), code({ name: "b" })], { size: 3, index: 0, batch: 77 })), last = part(exported([code({ name: "c" })], { size: 3, index: 2, batch: 77 }));
  expect(gather([first])).toMatchObject({ missing: 2 });
  const both = gather([first, last, first]);
  expect([both.missing, both.codes.map(c => c.account)]).toEqual([1, ["a", "b", "c"]]);
});

it("ticks only a login that a code surely fits, never the same one twice, and never one that has 2FA", () => {
  const login = (id: string, name: string, username: string, hasTotp = false) => ({ id, kind: "login", name, site: `https://${name.toLowerCase()}.example`, username, hasTotp }) as Item;
  const logins = [login("m", "Mail", "ava"), login("n", "Mail", "bo"), login("s", "Shop", "ava", true), login("t", "Trains", "")];
  const { codes } = part(exported(["Mail:ava", "Mail:eva", "Shop:ava", "Trains:ava", "Trains:bo", "Forum:ava"].map((name, i) => code({ name, key: [9, i, 1, 2, 3] }))));
  expect(firstChoices(codes, logins)).toEqual([{ on: true, login: "m" }, { on: false, login: "" }, { on: false, login: "s" }, { on: true, login: "t" }, { on: false, login: "" }, { on: false, login: "" }]);
});
