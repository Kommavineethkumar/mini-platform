import { describe, expect, it } from "vitest";
import type { Item } from "../src/core";
import { folderTag, MAX_ENTRIES, readPasswordCsv } from "../src/importFormats";
import { addMade, importWords, newImport, readLastImport, sortOut, takeBack, takenBackWords } from "../src/importUndo";
import { itemWords, readLoginFile, skipSummary, type ImportPlan } from "../src/transferCore";

// Made-up files with the column names and shapes each tool writes, from memory of those exports.
const plan = (text: string, existing: Item[] = []): ImportPlan => {
  const read = readLoginFile(text, existing);
  if (!read.ok) throw new Error(read.error);
  return read.plan;
};
const refusal = (text: string): string => { const read = readLoginFile(text, []); return read.ok ? "" : read.error; };
const KEY = "JBSWY3DPEHPK3PXP";

describe("each tool's own file", () => {
  it("Apple Passwords and Safari", () => {
    const p = plan(`Title,URL,Username,Password,Notes,OTPAuth\r\n"mail.example (ava)",https://mail.example/,ava,pw-1,"Kept, since 2020",otpauth://totp/Mail?secret=${KEY}\r\nshop.example,https://shop.example/,ava,pw-2,,\r\n`);
    expect(p.format).toBe("apple");
    expect(p.logins).toEqual([
      { line: 2, name: "mail.example (ava)", site: "https://mail.example/", username: "ava", password: "pw-1", totpSecret: `otpauth://totp/Mail?secret=${KEY}`, notes: "Kept, since 2020" },
      { line: 3, name: "shop.example", site: "https://shop.example/", username: "ava", password: "pw-2" },
    ]);
  });

  it("LastPass, where it wrote & < and > as a web page has them, and only there", () => {
    const head = "url,username,password,totp,extra,name,grouping,fav", read = (rows: string[], h = head) => { const r = readPasswordCsv([h, ...rows].join("\n")); if (!r.ok) throw new Error(r.error); return r.file.entries.map((e) => [e.sites[0], e.username, e.password, e.notes, e.name, e.tags[0]]); };
    expect(read(["https://a.example/?x=1&y=2,ava,p&amp;q&lt;r&gt;&amp;lt;,,Tom &amp; Jo,A &amp; B,R&amp;D,0"])).toEqual([["https://a.example/?x=1&y=2", "ava", "p&q<r>&lt;", "Tom & Jo", "A & B", "R&D"]]);
    // One of them by itself anywhere: this export writes them as they are, and what reads like the others is what was typed.
    for (const other of ["https://b.example,bo,x&y,,,B,,0", "https://b.example,bo,x,,a < b,B,,0"]) expect(read(["https://a.example,ava,p&amp;q,,,A,,0", other])[0]?.[2]).toBe("p&amp;q");
    // Another program's file is never touched.
    expect(read(["https://a.example,ava,p&amp;q,A"], "url,username,password,name")[0]?.[2]).toBe("p&amp;q");
  });
  it("LastPass, with its secure notes", () => {
    const p = plan(`url,username,password,totp,extra,name,grouping,fav\nhttps://mail.example,ava,"p,w",${KEY},line one,Mail,Work\\Mail,1\nhttp://sn,,,,"NoteType:Server\nHostname:h1",Server,,0\n`);
    expect(p.format).toBe("lastpass");
    expect(p.logins).toEqual([{ line: 2, name: "Mail", site: "https://mail.example", username: "ava", password: "p,w", totpSecret: KEY, notes: "line one", tags: ["Work/Mail"] }]);
    expect(p.notes).toEqual([{ line: 3, name: "Server", text: "NoteType:Server\nHostname:h1" }]);
    expect(p.tags).toEqual(["Work/Mail"]);
    expect(p.leftBehind).toEqual([]);
  });

  it("Dashlane, whose other sign-in names go into the notes", () => {
    const p = plan(`username,username2,username3,title,password,note,url,category,otpSecret\nava@example.com,ava,,Mail,pw-1,,https://mail.example,,${KEY}\n,bo,,Shop,pw-2,hello,https://shop.example,,\n`);
    expect(p.format).toBe("dashlane");
    expect(p.logins).toEqual([
      { line: 2, name: "Mail", site: "https://mail.example", username: "ava@example.com", password: "pw-1", totpSecret: KEY, notes: "Other sign-in names: ava" },
      { line: 3, name: "Shop", site: "https://shop.example", username: "bo", password: "pw-2", notes: "hello" },
    ]);
    expect(p.extrasInNotes).toBe(1);
  });

  it("KeePassXC", () => {
    const p = plan(`"Group","Title","Username","Password","URL","Notes","TOTP","Icon","Last Modified","Created"\n"Root/Web","Mail","ava","pw ""1""","https://mail.example","","otpauth://totp/x?secret=${KEY}&period=30&digits=6","0","2026-01-01T00:00:00Z","2026-01-01T00:00:00Z"\n`);
    expect(p.format).toBe("keepass");
    expect(p.logins).toEqual([{ line: 2, name: "Mail", site: "https://mail.example", username: "ava", password: 'pw "1"', totpSecret: `otpauth://totp/x?secret=${KEY}&period=30&digits=6`, tags: ["Web"] }]);
  });

  it("KeePass, whose older CSV writes quotes and backslashes with a backslash", () => {
    const p = plan('"Account","Login Name","Password","Web Site","Comments"\n"Mail","ava","a\\"b\\\\","https://mail.example","say \\"hi\\""\n"Next","bo","plain","https://next.example",""\n');
    expect(p.format).toBe("keepass");
    expect(p.logins.map((l) => [l.name, l.username, l.password, l.notes])).toEqual([["Mail", "ava", 'a"b\\', 'say "hi"'], ["Next", "bo", "plain", undefined]]);
    // A backslash anywhere else is just a character.
    expect(plan('name,url,username,password\nA,https://a.example,ava,"a\\\\b"\n').logins[0]?.password).toBe("a\\\\b");
  });

  it("Proton Pass: a login by its email, notes, and what has no place here", () => {
    const p = plan(`type,name,url,email,username,password,note,totp,createTime,modifyTime,vault\nlogin,Mail,"https://mail.example, https://webmail.example",ava@example.com,,pw-1,,otpauth://totp/M?secret=${KEY},1700000000,1700000000,Personal\nlogin,Both,https://b.example,ava@example.com,ava,pw-2,,,1,1,Personal\nnote,Door,,,,,Code 12,,1,1,Personal\nalias,Alias,,x@alias.example,,,,,1,1,Personal\ncreditCard,Card,,,,,,,1,1,Personal\n`);
    expect(p.format).toBe("proton");
    expect(p.logins).toEqual([
      { line: 2, name: "Mail", site: "https://mail.example", username: "ava@example.com", password: "pw-1", totpSecret: `otpauth://totp/M?secret=${KEY}`, notes: "Other addresses: https://webmail.example", tags: ["Personal"] },
      { line: 3, name: "Both", site: "https://b.example", username: "ava", password: "pw-2", notes: "Email: ava@example.com", tags: ["Personal"] },
    ]);
    expect(p.notes).toEqual([{ line: 4, name: "Door", text: "Code 12", tags: ["Personal"] }]);
    expect(skipSummary(p.skipped).map((s) => s.text)).toEqual(["2 rows are cards, identities or other things with nothing in them that Vault can read"]);
  });

  it("NordPass: folders, cards, notes and more addresses", () => {
    const head = "name,url,additional_urls,username,password,note,cardholdername,cardnumber,cvc,pin,expirydate,zipcode,folder,full_name,phone_number,email,address1,address2,city,country,state,type,custom_fields";
    const row = (cells: Record<string, string>): string => head.split(",").map((h) => { const v = cells[h] ?? ""; return /[",]/.test(v) ? `"${v.replaceAll('"', '""')}"` : v; }).join(",");
    const p = plan([head,
      row({ name: "Mail", url: "https://mail.example", additional_urls: '["https://m.example"]', username: "ava", password: "pw-1", folder: "Home", type: "password" }),
      row({ name: "Home", type: "folder" }),
      row({ name: "Visa", cardnumber: "4111", type: "credit_card" }),
      row({ name: "Door", note: "Code 12", type: "note" }),
      row({ name: "Old card", cardnumber: "4111" }),
      row({ name: "Old note", note: "x" }),
    ].join("\n"));
    expect(p.format).toBe("nordpass");
    expect(p.logins).toEqual([{ line: 2, name: "Mail", site: "https://mail.example", username: "ava", password: "pw-1", notes: "Other addresses: https://m.example", tags: ["Home"] }]);
    expect(p.notes.map((n) => n.name)).toEqual(["Visa", "Door", "Old card", "Old note"]);
    expect(p.notes[0]?.text).toBe("Card number: 4111");
    expect(p.skipped).toEqual([]);
    expect(p.madeNotes).toBe(2);
    expect(p.leftBehind).toEqual([]);
  });

  it("another tool: a column Vault has no field for goes into the notes, and what the tool only counts for itself does not", () => {
    const p = plan('Name,Url,Login,Password,Email,Security question,Recovery codes,Favorite,timeCreated,Tags\nMail,https://mail.example,ava,pw-1,ava@mail.example,First pet?,"11-22\n33-44",1,1700000000,Work\nShop,https://shop.example,bo,pw-2,,,,,,\n');
    expect(p.logins).toEqual([
      { line: 2, name: "Mail", site: "https://mail.example", username: "ava", password: "pw-1", notes: "Email: ava@mail.example\nSecurity question: First pet?\nRecovery codes: 11-22\n33-44", tags: ["Work"] },
      { line: 4, name: "Shop", site: "https://shop.example", username: "bo", password: "pw-2" },
    ]);
    expect(p.extrasInNotes).toBe(1);
  });

  it("NordPass: the fields a person added themselves", () => {
    const fields = JSON.stringify([{ label: "PIN", type: "hidden", value: "4711" }, { label: "", type: "text", value: "x" }, { label: "Empty", type: "text", value: "" }]).replaceAll('"', '""');
    const p = plan(`name,url,additional_urls,username,password,note,type,custom_fields\nMail,https://mail.example,[],ava,pw,,password,"${fields}"\nShop,https://shop.example,,ava,pw2,,password,[]\nOdd,https://odd.example,,ava,pw3,,password,not a list\n`);
    expect(p.logins.map((l) => l.notes)).toEqual(["PIN: 4711\nField: x", undefined, "custom_fields: not a list"]);
  });

  it("a row with more cells than there are columns is left out and counted: its password could be half of one", () => {
    const p = plan("name,url,username,password\nMail,https://mail.example,ava,pa,ss\nShop,https://shop.example,ava,pw,,\n");
    expect(p.logins.map((l) => l.name)).toEqual(["Shop"]);
    expect(skipSummary(p.skipped).map((s) => s.text)).toEqual(["1 row has more cells than the file has columns, so its password could be read wrongly"]);
  });

  it("Edge, Brave and Opera write what Chrome writes", () => {
    expect(plan("name,url,username,password,note\nA,https://a.example,ava,pw,\n").format).toBe("chrome");
  });

  it("Bitwarden JSON", () => {
    const p = plan(JSON.stringify({ encrypted: false, folders: [], items: [
      { id: "1", folderId: "f1", type: 1, reprompt: 0, name: "Mail", notes: null, favorite: true, fields: [{ name: "PIN", value: "12", type: 1 }, { name: "Empty", value: null, type: 0 }], login: { uris: [{ match: null, uri: "https://mail.example" }, { uri: "androidapp://com.mail" }], username: "ava", password: " pw ", totp: KEY, fido2Credentials: [{ credentialId: "x" }] } },
      { id: "2", type: 2, name: "Door", notes: "Code 12", secureNote: { type: 0 } },
      { id: "3", type: 3, name: "Visa", card: { number: "4111" } },
      { id: "4", type: 1, name: "No uris", login: { username: "ava", password: "x" } },
    ] }));
    expect(p).toMatchObject({ format: "bitwarden", word: "item", total: 4, leftBehind: ["folders", "passkeys"], extrasInNotes: 1 });
    expect(p.logins).toEqual([{ line: 1, name: "Mail", site: "https://mail.example", username: "ava", password: " pw ", totpSecret: KEY, notes: "Other addresses: androidapp://com.mail\nPIN: 12" }]);
    expect(p.notes).toEqual([{ line: 2, name: "Door", text: "Code 12" }, { line: 3, name: "Visa", text: "Card number: 4111" }, { line: 4, name: "No uris", text: "Username: ava\nPassword: x" }]);
    expect(p.skipped).toEqual([]);
  });

  it("what Vault has no kind for comes as a note with every part under a name, and nothing is left behind", () => {
    const p = plan(JSON.stringify({ items: [
      { type: 3, name: "Visa", notes: "Shared with Bo", card: { cardholderName: "Ava K", brand: "Visa", number: "4111 1111", expMonth: "3", expYear: "2029", code: "123" }, fields: [{ name: "Limit", value: "500" }] },
      { type: 4, name: "Me", identity: { firstName: "Ava", lastName: "K", passportNumber: "X1", address1: null } },
      { type: 5, name: "Server", sshKey: { privateKey: "-----BEGIN KEY-----\nabc\n-----END KEY-----", publicKey: "ssh-ed25519 AAA" } },
      { type: 1, name: "Router", login: { username: "admin", password: " pw ", totp: KEY }, notes: "In the hall" },
      { type: 1, name: "Only words", login: { uris: [{ uri: "https://a.example" }] }, notes: "Ask at the desk" },
      { type: 1, name: "Signs in with another", login: { uris: [{ uri: "https://b.example" }], username: "ava" } },
    ] }));
    expect(p.notes.map((n) => n.text)).toEqual([
      "Name on the card: Ava K\nBrand: Visa\nCard number: 4111 1111\nSecurity code: 123\nValid until: 3/2029\nLimit: 500\nShared with Bo",
      "First name: Ava\nLast name: K\nPassport number: X1",
      "Private key: -----BEGIN KEY-----\nabc\n-----END KEY-----\nPublic key: ssh-ed25519 AAA",
      `Username: admin\nPassword:  pw \n2FA setup key: ${KEY}\nIn the hall`,
      "Site: https://a.example\nAsk at the desk",
    ]);
    expect(p.madeNotes).toBe(5);
    expect(p.skipped).toEqual([{ line: 6, label: "Signs in with another", reason: "no_password" }]);
  });

  it("RoboForm: its password column is called Pwd, and the boxes it fills run on past the last column name", () => {
    const p = plan('Name,Url,MatchUrl,Login,Pwd,Note,Folder,RfFieldsV2\nMail,https://mail.example,https://mail.example,ava,"p,w",Main one,/Home,"User ID$,,,txt,ava","Password$,,,pwd,p,w","Customer number$,,,txt,12,34","Stay$,,,chk,1"\nOld,https://old.example,,bo,x,,,-no-name-:1:y:z\n');
    expect(p.format).toBe("roboform");
    expect(p.skipped).toEqual([]);
    expect(p.logins).toEqual([
      { line: 2, name: "Mail", site: "https://mail.example", username: "ava", password: "p,w", notes: "Main one\nCustomer number: 12,34", tags: ["Home"] },
      { line: 3, name: "Old", site: "https://old.example", username: "bo", password: "x", notes: "Field: y:z" },
    ]);
  });

  it("an email beside an empty sign-in name is what they sign in with", () => {
    const p = plan("title,website,username,email,password\nA,https://a.example,,ava@example.com,pw\nB,https://b.example,bo,bo@example.com,pw2\n");
    expect(p.logins.map((l) => [l.username, l.notes])).toEqual([["ava@example.com", undefined], ["bo", "email: bo@example.com"]]);
  });
});

describe("folders", () => {
  it("come along as tags: with the folders they are in, each once, and none for the place that holds everything", () => {
    const keepass = plan('"Group","Title","Username","Password","URL","Notes"\n"Root/Work/Email","Mail","ava","pw-1","https://mail.example",""\n"Root","Shop","ava","pw-2","https://shop.example",""\n');
    expect(keepass.logins.map((l) => l.tags)).toEqual([["Work/Email"], undefined]);
    const one = plan("Title,Url,Username,Password,OTPAuth,Favorite,Archived,Tags,Notes\nMail,https://mail.example,ava,pw-1,,false,false,Work;Clients;work,\n");
    expect(one.logins[0]?.tags).toEqual(["Work", "Clients"]);
    expect(one.tags).toEqual(["Work", "Clients"]);
    expect(folderTag("Projects/A very long name for a folder/Another long one")).toBe("Another long one");
    expect(folderTag("x".repeat(60))).toHaveLength(40);
    expect(folderTag("Shops, food")).toBe("Shops food");
  });
  it("Bitwarden JSON says them by id, and a name of a folder or collection is looked up", () => {
    const p = plan(JSON.stringify({ folders: [{ id: "f1", name: "Home/Bills" }], collections: [{ id: "c1", name: "Shared" }], items: [
      { type: 1, name: "Power", folderId: "f1", collectionIds: ["c1"], login: { uris: [{ uri: "https://power.example" }], username: "ava", password: "x" } },
      { type: 2, name: "Door", folderId: "f1", notes: "Code 12" },
      { type: 2, name: "Gate", folderId: null, notes: "Code 13" },
    ] }));
    expect(p.logins[0]?.tags).toEqual(["Home/Bills", "Shared"]);
    expect(p.notes.map((n) => n.tags)).toEqual([["Home/Bills"], undefined]);
    expect(p.leftBehind).toEqual([]);
  });
});

describe("a file nobody can trust", () => {
  it("is refused in plain words when it is encrypted, damaged, empty or something else", () => {
    expect(refusal('{"encrypted":true,"passwordProtected":true,"data":"x"}')).toContain("This Bitwarden file is encrypted");
    expect(refusal('{"encrypted":false,"items":[')).toBe("This file is damaged, so it could not be read.");
    expect(refusal('{"encrypted":false,"items":[]}')).toBe("This file has no items in it.");
    expect(refusal('[{"name":"x"}]')).toContain("does not look like a Bitwarden export");
    expect(refusal('{"accounts":[]}')).toContain("does not look like a Bitwarden export");
  });

  it("is refused when it holds more than a vault can", () => {
    const rows = "A,https://a.example,ava,pw\n".repeat(MAX_ENTRIES + 1);
    expect(refusal(`name,url,username,password\n${rows}`)).toContain("more than 10,000 entries");
    expect(refusal(JSON.stringify({ items: Array.from({ length: MAX_ENTRIES + 1 }, () => ({ type: 1 })) }))).toContain("more than 10,000 entries");
  });

  it("cannot reach past its own fields, and wrong kinds of values read as nothing", () => {
    const p = plan('{"items":[{"__proto__":{"polluted":1},"type":1,"name":"A","login":{"uris":"no","username":5,"password":["x"]}},null,"text",{"type":1,"name":"constructor","login":{"__proto__":{"password":"x"},"uris":[{"uri":"https://a.example"}]}}]}');
    expect(p.logins).toEqual([]);
    expect(p.skipped.map((s) => s.reason)).toEqual(["no_site", "not_login", "not_login", "no_password"]);
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
    expect(plan("name,url,username,password,__proto__,constructor\n__proto__,https://a.example,ava,pw,x,y\n").logins[0]?.name).toBe("__proto__");
  });

  it("never keeps a script or a file as the address of a login", () => {
    const p = plan("name,url,username,password\nA,javascript:alert(1),ava,pw\nB, DATA:text/html;base64,ava,pw\nC,chrome://FirefoxAccounts,ava,pw\nD,android://hash@com.app/,ava,pw\n");
    expect(p.logins.map((l) => l.name)).toEqual(["D"]);
    expect(skipSummary(p.skipped).map((s) => s.text)).toEqual(["3 rows have an address that is not a website"]);
    // A good address beside a bad one is used, and the bad one is dropped.
    const two = plan(JSON.stringify({ items: [{ type: 1, name: "A", login: { uris: [{ uri: "javascript:alert(1)" }, { uri: "https://a.example" }], password: "x" } }] }));
    expect(two.logins[0]).toEqual({ line: 1, name: "A", site: "https://a.example", username: "", password: "x" });
  });

  it("keeps formula cells and markup as the words they are", () => {
    const p = plan('name,url,username,password\n"=HYPERLINK(""http://x"")",https://a.example,<b>ava</b>,=1+1\n');
    expect(p.logins[0]).toMatchObject({ name: '=HYPERLINK("http://x")', username: "<b>ava</b>", password: "=1+1" });
  });
});

describe("notes", () => {
  it("are known by their name once they are in the vault, and dropped when empty or repeated in the file", () => {
    const text = JSON.stringify({ items: [{ type: 2, name: "Door", notes: "1" }, { type: 2, name: "Gate", notes: "2" }, { type: 2, name: "Gate", notes: "2" }, { type: 2, name: "Gate", notes: "3" }, { type: 2, name: "Blank" }] });
    const p = plan(text, [{ id: "n", kind: "note", name: "door", hasTotp: false }]);
    expect(p.notes.map((n) => n.text)).toEqual(["2", "3"]);
    expect(p.skipped.map((s) => s.reason)).toEqual(["note_in_vault", "repeat", "empty_note"]);
  });
  it("are counted beside logins", () => {
    expect([itemWords(1, 0), itemWords(0, 2), itemWords(3, 1)]).toEqual(["1 login", "2 secure notes", "3 logins and 1 secure note"]);
  });
});

describe("the way back", () => {
  const item = (id: string, updatedAt?: number): Item => ({ id, kind: "login", name: id, hasTotp: false, updatedAt });
  const made = () => {
    const last = newImport("Bitwarden", 1_766_000_000_000);
    addMade(last, { id: "a", updatedAt: 1000 }, "login");
    addMade(last, { id: "b", updatedAt: 1001 }, "login");
    addMade(last, { id: "c", updatedAt: 1002 }, "note");
    addMade(last, { id: "d" }, "login");
    return last;
  };

  it("takes back only what is as the import left it", async () => {
    const vault = [item("a", 1000), item("b", 2000), item("d", 1003), item("mine", 1000)];
    // b changed, c is gone, d never had a time to compare with.
    expect(sortOut(made(), vault)).toEqual({ same: ["a"], changed: 2, gone: 1 });
    const removed: string[] = [];
    const out = await takeBack(made(), vault, async (id) => { removed.push(id); });
    expect(removed).toEqual(["a"]);
    expect(takenBackWords(out)).toBe("Took back 1 item. 2 items stay, because they changed since the import.");
  });

  it("goes on past an item that went away meanwhile, and stops at anything else", async () => {
    const vault = [item("a", 1000), item("b", 1001), item("c", 1002)];
    const gone = await takeBack(made(), vault, async (id) => { if (id === "a") throw Object.assign(new Error("gone"), { code: "not_found" }); });
    expect(gone).toMatchObject({ removed: ["a", "b", "c"], changed: 0 });
    const locked = Object.assign(new Error("locked"), { code: "forbidden" });
    const stopped = await takeBack(made(), vault, async (id) => { if (id === "b") throw locked; });
    expect(stopped).toEqual({ removed: ["a"], changed: 0, stopped: locked });
  });

  it("is read back from storage as it was, and anything else in its place is ignored", () => {
    const last = made();
    expect(readLastImport(JSON.parse(JSON.stringify(last)))).toEqual(last);
    for (const bad of [null, "x", {}, { ...last, items: "no" }, { ...last, items: [] }, { ...last, logins: -1 }, { ...last, at: "today" }]) expect(readLastImport(bad)).toBeNull();
    expect(importWords(last, 1_766_000_000_000)).toBe("3 logins and 1 secure note from Bitwarden, today");
  });

  it("fits in one stored value even for a full vault", () => {
    const last = newImport("Bitwarden");
    for (let i = 0; i < MAX_ENTRIES; i++) addMade(last, { id: `vit_${"x".repeat(26)}`, updatedAt: 1_766_000_000_000 + i }, "login");
    expect(JSON.stringify(last).length).toBeLessThan(1024 * 1024);
  });
});
