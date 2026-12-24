import { describe, expect, it } from "vitest";
import { HEAD_BYTES, countIn, extensionOf, headerCells, lookAt, passwordHeader, recognise, textOf } from "./recognise";

const b = (s: string) => new TextEncoder().encode(s);
const see = (name: string, body: string | Uint8Array, type = "") => { const bytes = typeof body === "string" ? b(body) : body; return recognise({ name, type, size: bytes.length }, bytes.subarray(0, HEAD_BYTES)); };
const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 13, 10, 26, 10, 0, 0, 0, 0]);
const ZIP = new Uint8Array([0x50, 0x4b, 3, 4, 0, 0, 0, 0]);

describe("what a file is", () => {
  it.each([
    ["paper.pdf", "%PDF-1.7\n", "pdf"], ["scan", "%PDF-1.4\n", "pdf"],
    ["team.ics", "BEGIN:VCALENDAR\r\nEND:VCALENDAR", "calendar"], ["export.txt", "\uFEFFBEGIN:VCALENDAR\n", "calendar"],
    ["meeting.md", "# Hello", "note"], ["todo.markdown", "- [ ] a", "note"], ["list.txt", "milk", "text"],
    ["Budget.csv", "Item,Amount\nRent,1200", "table"], ["Budget.tsv", "Item\tAmount", "table"],
    ["app.ts", "export {};", "code"], ["data.json", "{\"a\":1}", "code"], ["Makefile", "all:", "code"],
    ["Bookmarks.html", "<!DOCTYPE NETSCAPE-Bookmark-file-1>\n<DL>", "bookmarks"], ["Bookmarks", "{\"roots\":{\"bookmark_bar\":{}}}", "bookmarks"],
    ["page.html", "<!doctype html><p>Hi", "code"], ["drawing.svg", "<svg xmlns='x'></svg>", "picture"],
  ])("%s", (name, body, kind) => { expect(see(name, body).kind).toBe(kind); });

  it("knows a picture, an app and an archive by their first bytes", () => {
    expect(see("photo", PNG).kind).toBe("picture");
    expect(see("lunch.minipkg", ZIP).kind).toBe("package");
    expect(see("old.zip", ZIP).kind).toBe("other");
    expect([see("sums.xlsx", ZIP), see("sums.xls", ZIP)]).toEqual([{ kind: "sheet" }, { kind: "sheet", old: true }]);
  });
  it("says so when a file does not hold what its name says, or holds nothing", () => {
    expect(see("paper.pdf", "hello")).toEqual({ kind: "broken", meant: "PDF" });
    expect(see("team.ics", "hello")).toEqual({ kind: "broken", meant: "calendar file" });
    expect(see("photo.png", "hello")).toEqual({ kind: "broken", meant: "picture" });
    expect(see("lunch.minipkg", "hello")).toEqual({ kind: "broken", meant: "Mini app" });
    expect(see("notes.md", new Uint8Array([0x4d, 0xfc, 0x6c])).encoding).toBe(true);
    expect(see("empty.csv", "")).toEqual({ kind: "empty" });
  });
  it("does not mind a letter cut in half where the look ends", () => {
    const whole = b(`${"a".repeat(HEAD_BYTES - 1)}é and more`);
    expect(recognise({ name: "long.md", size: whole.length }, whole.subarray(0, HEAD_BYTES)).kind).toBe("note");
    expect(textOf(b("aé").subarray(0, 2))).toBeNull();
    expect(textOf(b("aé").subarray(0, 2), true)).toBe("a");
  });
});

describe("passwords", () => {
  const CHROME = "name,url,username,password,note\nmail,https://mail.example,rosa,INVENTED,";
  it("knows a list Vault can read by its first line, whatever the file is called", () => {
    for (const name of ["Chrome Passwords.csv", "export.txt", "x", "list.CSV"]) expect(see(name, CHROME).kind).toBe("passwords");
    expect(passwordHeader('"url";"username";"password"\n')).toBe("vault");
    expect(passwordHeader("folder,favorite,type,name,notes,fields,reprompt,login_uri,login_username,login_password,login_totp")).toBe("vault");
  });
  it("still calls it passwords when Vault cannot read it, so it is never kept in the open", () => {
    expect(see("team.csv", "who,pwd\nrosa,INVENTED").kind).toBe("passwordsOther");
    expect(see("vault.csv", "Titel,Benutzername,Passwort\n").kind).toBe("passwordsOther");
    expect(see("bitwarden.json", '{"encrypted":false,"items":[{"login":{"username":"r","password":"INVENTED"}}]}').kind).toBe("passwordsOther");
    expect(see("safe.kdbx", ZIP).kind).toBe("passwordsOther");
  });
  it("does not take a table for one because a cell under its first line says password", () => {
    expect(see("log.csv", "when,what\n1,password").kind).toBe("table");
  });
  it("gives back a count and no value", async () => {
    const found = await lookAt(new File([`${CHROME}\n"a, b",https://c.example,d,"two\nlines",\n`], "Chrome Passwords.csv"));
    expect(found).toEqual({ kind: "passwords", count: 2 });
    expect(JSON.stringify(found)).not.toContain("INVENTED");
  });
});

describe("counting", () => {
  it("counts events, rows and bookmarks", () => {
    expect(countIn("calendar", "BEGIN:VCALENDAR\r\nBEGIN:VEVENT\r\nEND:VEVENT\r\nBEGIN:VEVENT\r\nEND:VEVENT\r\n")).toBe(2);
    expect(countIn("table", "a,b\r\n1,2\r\n\r\n3,4\r\n")).toBe(2);
    expect(countIn("table", "a,b")).toBe(0);
    expect(countIn("bookmarks", '<A HREF="https://a.example">A</A><DT><A ADD_DATE="1" HREF="https://b.example">B</A>')).toBe(2);
  });
  it("leaves the count out of a file too large to read whole, and says when one cannot be read", async () => {
    const big = { name: "big.csv", size: 50_000_000, slice: () => new Blob(["a,b\n1,2"]), arrayBuffer: () => Promise.reject(new Error("read whole")) } as unknown as File;
    expect(await lookAt(big)).toEqual({ kind: "table" });
    const gone = { name: "gone.csv", size: 5, slice: () => { throw new Error("gone"); } } as unknown as File;
    expect(await lookAt(gone)).toEqual({ kind: "other", unreadable: true });
  });
  it("reads the first line in any of the usual separators", () => {
    expect(headerCells('\uFEFF"A, a";B;C\n1;2;3')).toEqual(["a, a", "b", "c"]);
    expect(extensionOf("a.b/Notes.MD")).toBe("md");
    expect(extensionOf("README")).toBe("");
  });
});
