import { describe, expect, it, vi } from "vitest";
import type { Item } from "../src/core";
import { parseCsv } from "../src/csv";
import { MAX_IMPORT_BYTES, exportCsv, exportFileName, fileProblem, formatLabel, readLoginCsv, runImport, skipSummary, type ImportPlan } from "../src/transferCore";

const chrome = 'name,url,username,password,note\nExample,https://example.com/login,ava@example.com,"p,a""ss\nword",\nShop,https://shop.example/,ava,shop-pass,"Card on file"\n';
const firefox = '"url","username","password","httpRealm","formActionOrigin","guid","timeCreated","timeLastUsed","timePasswordChanged"\r\n"https://accounts.example.org","ava","fx-pass",,"https://accounts.example.org","{d6c1}","1700000000000","1700000000001","1700000000002"\r\n';
const bitwarden = 'folder,favorite,type,name,notes,fields,reprompt,login_uri,login_username,login_password,login_totp\nWork,,login,Mail,"two\nlines",,0,https://mail.example,ava,bw-pass,JBSWY3DPEHPK3PXP\n,,note,Door code,1234,,0,,,,\n,1,login,Bank,,,0,"https://bank.example,https://bank2.example",ava,bank-pass,\n';
const onePassword = '﻿Title,Url,Username,Password,OTPAuth,Favorite,Archived,Tags,Notes\r\nForum,https://forum.example,ava,1p-pass,otpauth://totp/Forum?secret=JBSWY3DPEHPK3PXP,false,false,social,"Joined 2020"\r\n';

const plan = (text: string, existing: Item[] = []): ImportPlan => {
  const read = readLoginCsv(text, existing);
  if (!read.ok) throw new Error(read.error);
  return read.plan;
};
const login = (id: string, site: string, username?: string): Item => ({ id, kind: "login", name: id, site, username, hasTotp: false });

describe("reading a password export", () => {
  it("parses Chrome, Firefox, Bitwarden and 1Password CSV exports", () => {
    const c = plan(chrome);
    expect(c.format).toBe("chrome");
    expect(c.logins).toEqual([
      { line: 2, name: "Example", site: "https://example.com/login", username: "ava@example.com", password: 'p,a"ss\nword' },
      { line: 4, name: "Shop", site: "https://shop.example/", username: "ava", password: "shop-pass", notes: "Card on file" },
    ]);

    const f = plan(firefox);
    expect(f.format).toBe("firefox");
    expect(f.logins).toEqual([{ line: 2, name: "accounts.example.org", site: "https://accounts.example.org", username: "ava", password: "fx-pass" }]);

    const b = plan(bitwarden);
    expect(b.format).toBe("bitwarden");
    expect(b.logins).toEqual([
      { line: 2, name: "Mail", site: "https://mail.example", username: "ava", password: "bw-pass", totpSecret: "JBSWY3DPEHPK3PXP", notes: "two\nlines" },
      { line: 5, name: "Bank", site: "https://bank.example", username: "ava", password: "bank-pass" },
    ]);
    expect(b.skipped).toEqual([{ line: 4, label: "Door code", reason: "not_login" }]);

    const o = plan(onePassword);
    expect(o.format).toBe("1password");
    expect(o.logins).toEqual([{ line: 2, name: "Forum", site: "https://forum.example", username: "ava", password: "1p-pass", totpSecret: "otpauth://totp/Forum?secret=JBSWY3DPEHPK3PXP", notes: "Joined 2020" }]);
  });

  it("finds the columns by their header, whatever their order or letter case", () => {
    const p = plan("PASSWORD, Username ,URL,Name\nsecret,ava,https://a.example,A\n");
    expect(p.format).toBe("chrome");
    expect(p.logins).toEqual([{ line: 2, name: "A", site: "https://a.example", username: "ava", password: "secret" }]);
    const older = plan("title,website,username,password,notes\nA,a.example,ava,secret,\n");
    expect(older.format).toBe("1password");
    expect(older.logins[0]).toMatchObject({ name: "A", site: "a.example" });
    const other = plan("website;user;password\nhttps://a.example;ava;secret\n");
    expect(other.format).toBe("other");
    expect(other.logins).toEqual([{ line: 2, name: "a.example", site: "https://a.example", username: "ava", password: "secret" }]);
  });

  it("a row without a password is skipped with a reason", () => {
    const p = plan("name,url,username,password\nNo pass,https://a.example,ava,\nBlank pass,https://b.example,ava,   \nNo site,,ava,secret\nGood,https://c.example,ava,secret\nshort row\n");
    expect(p.logins.map(l => l.name)).toEqual(["Good"]);
    expect(p.skipped).toEqual([
      { line: 2, label: "No pass", reason: "no_password" },
      { line: 3, label: "Blank pass", reason: "no_password" },
      { line: 4, label: "No site", reason: "no_site" },
      { line: 6, label: "short row", reason: "no_site" },
    ]);
    expect(p.total).toBe(5);
    expect(skipSummary(p.skipped)).toEqual([
      { reason: "no_password", count: 2, text: "2 rows have no password" },
      { reason: "no_site", count: 2, text: "2 rows have no site address" },
    ]);
  });

  it("keeps a password exactly as written, spaces included", () => {
    expect(plan('name,url,username,password\nA, https://a.example , ava ," lead and trail "\n').logins[0]).toEqual({ line: 2, name: "A", site: "https://a.example", username: "ava", password: " lead and trail " });
  });

  it("skips exact duplicates: rows repeated in the file and logins already in the vault", () => {
    const text = "name,url,username,password\nA,https://a.example/,ava,one\nA again,https://A.example,ava,one\nA other password,https://a.example,ava,two\nB,https://b.example,ava,one\nC,https://c.example,bo,three\n";
    const p = plan(text, [login("v1", "https://b.example/", "ava"), login("v2", "https://c.example", "someone-else"), { id: "v3", kind: "api_key", name: "k", site: "https://c.example", username: "bo", hasTotp: false }]);
    expect(p.logins.map(l => l.name)).toEqual(["A", "A other password", "C"]);
    expect(p.skipped).toEqual([
      { line: 3, label: "A again", reason: "repeat" },
      { line: 5, label: "B", reason: "in_vault" },
    ]);
    expect(skipSummary(p.skipped).map(s => s.text)).toEqual(["1 row is repeated in this file", "1 login is already in your vault (same site and username)"]);
  });

  it("skips a row with a field the vault would refuse as too long", () => {
    const p = plan(`name,url,username,password\nLong,https://a.example,ava,${"x".repeat(16 * 1024 + 1)}\n${"n".repeat(501)},https://b.example,ava,ok\nFine,https://c.example,ava,ok\n`);
    expect(p.logins.map(l => l.name)).toEqual(["Fine"]);
    expect(p.skipped.map(s => s.reason)).toEqual(["too_long", "too_long"]);
    expect(p.skipped[1]?.label.length).toBeLessThanOrEqual(81);
  });

  it("reads the rows before a quote that never closes and reports the rest as unread", () => {
    const p = plan('name,url,username,password\nA,https://a.example,ava,one\nB,https://b.example,ava,"never closed\nC,https://c.example,ava,three\n');
    expect(p.logins.map(l => l.name)).toEqual(["A"]);
    expect(p.skipped).toEqual([{ line: 3, label: "", reason: "unreadable" }]);
    expect(skipSummary(p.skipped)[0]?.text).toBe("The file could not be read from line 3 on: a quoted field never closes");
  });

  it("refuses an empty file, a file with only a header, and a file that is not a password export, in plain words", () => {
    expect(readLoginCsv("", [])).toEqual({ ok: false, error: "This file is empty." });
    expect(readLoginCsv("﻿\r\n\r\n", [])).toEqual({ ok: false, error: "This file is empty." });
    expect(readLoginCsv("name,url,username,password\n", [])).toEqual({ ok: false, error: "This file has column names but no logins under them." });
    expect(readLoginCsv("date,amount,payee\n2026-01-01,12,Shop\n", [])).toEqual({ ok: false, error: "This does not look like a password export. Vault needs a CSV file from Chrome, Firefox, Bitwarden or 1Password, with a column for the site and one for the password." });
    expect(readLoginCsv("\u0000\u0001PK\u0003\u0004 binary", [])).toMatchObject({ ok: false });
  });

  it("refuses a 50 MB file, or one that is not a CSV, before reading it", () => {
    expect(fileProblem("passwords.csv", 50 * 1024 * 1024)).toBe("This file is too large to import (over 10 MB). A password export is usually much smaller.");
    expect(fileProblem("passwords.csv", MAX_IMPORT_BYTES + 1)).not.toBeNull();
    expect(fileProblem("passwords.csv", MAX_IMPORT_BYTES)).toBeNull();
    expect(fileProblem("passwords.csv", 0)).toBe("This file is empty.");
    expect(fileProblem("export.1pux", 2000)).toBe("Vault can import a CSV file only. In your browser or password manager, choose to export as CSV.");
    expect(fileProblem("Passwords.CSV", 2000)).toBeNull();
    expect(fileProblem("passwords.txt", 2000)).toBeNull();
  });

  it("names each kind of export in plain words", () => {
    expect((["chrome", "firefox", "bitwarden", "1password", "other"] as const).map(formatLabel)).toEqual(["Chrome", "Firefox", "Bitwarden", "1Password", "a CSV file"]);
  });
});

describe("importing", () => {
  const three = () => plan("name,url,username,password\nA,https://a.example,ava,one\nB,https://b.example,ava,\nC,https://c.example,ava,one\nD,https://d.example,ava,four\n");
  const fail = (code: string, message = "no") => Object.assign(new Error(message), { code });

  it("imports logins, skips exact duplicates, and reports taken/skipped counts", async () => {
    const saved: unknown[] = [];
    const create = vi.fn(async (item: unknown) => { saved.push(item); return { id: `v${saved.length}` }; });
    const p = plan("name,url,username,password\nA,https://a.example,ava,one\nA,https://a.example,ava,one\nB,https://b.example,ava,two\nGone,https://c.example,ava,\n", [login("v0", "https://b.example", "ava")]);
    const progress: number[] = [];
    const out = await runImport(p, create, done => progress.push(done));
    expect(saved).toEqual([{ kind: "login", name: "A", site: "https://a.example", username: "ava", password: "one" }]);
    expect(out.added).toBe(1);
    expect(out.total).toBe(4);
    expect(out.skipped.map(s => [s.line, s.reason])).toEqual([[3, "repeat"], [4, "in_vault"], [5, "no_password"]]);
    expect(out.stopped).toBeUndefined();
    expect(out.created).toEqual(["v1"]);
    expect(progress).toEqual([1]);
    expect(out.added + out.skipped.length).toBe(out.total);
  });

  it("skips a row Mini refuses as invalid and carries on", async () => {
    const create = vi.fn(async (item: { name: string }) => { if (item.name === "A") throw fail("invalid_input", "site is required"); return { id: item.name }; });
    const out = await runImport(three(), create);
    expect(out.added).toBe(2);
    expect(out.skipped.map(s => [s.label, s.reason])).toEqual([["B", "no_password"], ["A", "refused"]]);
    expect(out.stopped).toBeUndefined();
  });

  it("keeps a login whose 2FA key Mini refuses, without the key, and says so", async () => {
    const calls: Record<string, unknown>[] = [];
    const create = vi.fn(async (item: Record<string, unknown>) => { calls.push(item); if (item.totpSecret) throw fail("invalid_input", "invalid TOTP secret"); return { id: "v1" }; });
    const out = await runImport(plan("name,login_uri,login_username,login_password,login_totp\nA,https://a.example,ava,one,not-base32!\n"), create);
    expect(calls).toHaveLength(2);
    expect(calls[1]).toEqual({ kind: "login", name: "A", site: "https://a.example", username: "ava", password: "one" });
    expect(out.added).toBe(1);
    expect(out.withoutTotp).toEqual(["A"]);
  });

  it("stops when the vault locks or the person says no, and counts every row it did not add", async () => {
    let n = 0;
    const error = fail("request_denied");
    const create = vi.fn(async () => { if (++n === 2) throw error; return { id: `v${n}` }; });
    const out = await runImport(three(), create);
    expect(create).toHaveBeenCalledTimes(2);
    expect(out.added).toBe(1);
    expect(out.stopped).toBe(error);
    expect(out.skipped.map(s => [s.label, s.reason])).toEqual([["B", "no_password"], ["C", "not_tried"], ["D", "not_tried"]]);
    expect(out.added + out.skipped.length).toBe(out.total);
    expect(skipSummary(out.skipped).map(s => s.text)).toEqual(["1 row has no password", "2 logins were not added because the import stopped"]);
  });

  it("never puts a password in what it reports", async () => {
    const secret = "S3cret-never-shown";
    const p = plan(`name,url,username,password\nA,https://a.example,ava,${secret}\nA,https://a.example,ava,${secret}\n,,ava,${secret}\nLong,https://l.example,${"u".repeat(20000)},${secret}\n`);
    const out = await runImport(p, async () => { throw fail("invalid_input", `bad ${secret}`); });
    expect(JSON.stringify([out, p.skipped, skipSummary(out.skipped)])).not.toContain(secret);
    const saved = await runImport(plan(`name,url,username,password\nA,https://a.example,ava,${secret}\n`), async () => ({ id: "v1" }));
    expect(saved.created).toEqual(["v1"]);
    expect(JSON.stringify(saved)).not.toContain(secret);
  });
});

describe("the file Mini writes for an export with passwords", () => {
  // Byte for byte what crates/mini-caps/src/vault_export.rs writes (its test pins the same text).
  const own = "\ufeffname,url,username,password,totp,note\r\n"
    + '"Mail, ""main""",https://mail.example,ava,"p,a""ss\nword",JBSWY3DPEHPK3PXP,"two\nlines"\r\n'
    + "\"'=HYPERLINK(\"\"http://evil.example\"\")\",bank.example,'+15550100,'-starts-with-dash,,\r\n"
    + "shop.example,shop.example,,''quoted start,,\r\n"
    + 'pad.example,pad.example,ava," spaces ",,\r\n';

  it("is read back with every password as it was saved", () => {
    const p = plan(own);
    expect(p.format).toBe("mini");
    expect(formatLabel(p.format)).toBe("Mini Vault");
    expect(p.skipped).toEqual([]);
    expect(p.logins).toEqual([
      { line: 2, name: 'Mail, "main"', site: "https://mail.example", username: "ava", password: 'p,a"ss\nword', totpSecret: "JBSWY3DPEHPK3PXP", notes: "two\nlines" },
      { line: 5, name: '=HYPERLINK("http://evil.example")', site: "bank.example", username: "+15550100", password: "-starts-with-dash" },
      { line: 6, name: "shop.example", site: "shop.example", username: "", password: "'quoted start" },
      { line: 7, name: "pad.example", site: "pad.example", username: "ava", password: " spaces " },
    ]);
  });

  it("leaves a leading apostrophe alone in a file from anywhere else", () => {
    const p = plan("name,url,username,password\nA,https://a.example,ava,'-mine\n");
    expect(p.format).toBe("chrome");
    expect(p.logins[0]?.password).toBe("'-mine");
  });
});

describe("exporting", () => {
  const items: Item[] = [
    { id: "v1", kind: "login", name: 'Work, "main"', site: "https://example.com", username: "ava", hasTotp: true },
    { id: "v2", kind: "api_key", name: "Model", site: "OpenAI", hasTotp: false },
    { id: "v3", kind: "note", name: "=HYPERLINK(\"http://evil.example\")", hasTotp: false },
    { id: "v4", kind: "login", name: "Phone", site: "https://p.example", username: "+15550100", hasTotp: false },
  ];

  it("writes names, sites and usernames, and no secret, id or password column", () => {
    const text = exportCsv(items);
    const rows = parseCsv(text).rows;
    expect(rows[0]).toEqual(["name", "kind", "site", "username", "two_factor"]);
    expect(rows[1]).toEqual(['Work, "main"', "Login", "https://example.com", "ava", "yes"]);
    expect(rows[2]).toEqual(["Model", "API key", "OpenAI", "", "no"]);
    expect(rows).toHaveLength(5);
    expect(text).not.toMatch(/v1|v2|password/i);
    expect(text.charCodeAt(0)).toBe(0xfeff);
  });

  it("keeps a spreadsheet from running a cell as a formula", () => {
    const rows = parseCsv(exportCsv(items)).rows;
    expect(rows[3]?.[0]).toBe("'=HYPERLINK(\"http://evil.example\")");
    expect(rows[4]?.[3]).toBe("'+15550100");
  });

  it("names the file by date", () => {
    expect(exportFileName(new Date(2026, 11, 16))).toBe("vault-list-2026-12-16.csv");
  });
});
