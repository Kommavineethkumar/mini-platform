import { describe, expect, it } from "vitest";
import { freeName, needsOf, plainName, wordsFor } from "./places";
import type { FileKind } from "./recognise";

const KINDS: FileKind[] = ["pdf", "calendar", "note", "text", "table", "picture", "code", "package", "bookmarks", "passwords", "passwordsOther", "sheet", "other", "empty", "folder", "broken"];

describe("where a file goes", () => {
  it("says what it is and what will happen, in whole sentences", () => {
    expect(wordsFor({ kind: "table", count: 3 }).what).toBe("Table, 3 rows");
    expect(wordsFor({ kind: "calendar", count: 1 }).what).toBe("1 event");
    for (const kind of KINDS) for (const p of wordsFor({ kind }).places) { expect(p.will, kind).toMatch(/\.$/); expect(p.verb, kind).not.toMatch(/[.!]/); }
    for (const kind of KINDS) { const w = wordsFor({ kind }); if (w.places.length) expect(w.what, kind).not.toMatch(/\.$/); else expect(w.what, kind).toMatch(/\.$/); }
  });
  it("sends passwords to Vault only, and never offers to keep a copy of them", () => {
    expect(wordsFor({ kind: "passwords", count: 12 }).places.map((p) => p.app)).toEqual(["vault"]);
    expect(wordsFor({ kind: "passwordsOther" }).places).toEqual([]);
  });
  it("offers nothing for a file with nothing in it", () => {
    for (const kind of ["calendar", "passwords", "bookmarks"] as const) expect(wordsFor({ kind, count: 0 }).places, kind).toEqual([]);
    expect(wordsFor({ kind: "other", unreadable: true }).places).toEqual([]);
  });
  it("names what is missing first: the app, then the folder", () => {
    const [table] = wordsFor({ kind: "table" }).places;
    expect(needsOf(table, { app: () => false, folder: false })).toEqual({ app: "files" });
    expect(needsOf(table, { app: () => true, folder: false })).toEqual({ folder: true });
    expect(needsOf(table, { app: () => true, folder: null })).toBeNull();
    expect(needsOf(wordsFor({ kind: "pdf" }).places[0], { app: () => true, folder: false })).toBeNull();
  });
  it("finds a free name and keeps a name to one part of a path", () => {
    expect([1, 2, 3].map((k) => freeName("a.b.csv", k))).toEqual(["a.b.csv", "a.b 2.csv", "a.b 3.csv"]);
    expect(freeName("README", 2)).toBe("README 2");
    expect(plainName("../../.ssh/id")).toBe("-..-.ssh-id");
    expect(plainName("  ..  ")).toBe("File");
    expect(plainName(`${"x".repeat(300)}.csv`)).toMatch(/^x{116}\.csv$/);
  });
});
