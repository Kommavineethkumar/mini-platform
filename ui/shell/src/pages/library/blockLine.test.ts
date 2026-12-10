// LIB-23: what a blocked or yanked app's card says (blockLine.ts). Only what the catalogue sends is said; with none of the three
// fields the card says nothing new, and nothing here claims an installed copy was stopped or rolled back.
import { describe, expect, it } from "vitest";
import type { ShellApp } from "../../api/client";
import { blockLine, installedBlockNote, onDay, type BlockEntry } from "./blockLine";

const AT = Date.UTC(2026, 11, 3, 12);
const DAY = new Date(AT).toLocaleDateString(undefined, { year: "numeric", month: "short", day: "numeric" });
const entry = (o: Partial<BlockEntry> = {}): BlockEntry => ({
  packageId: "dev.acme.pie", version: "1.1.0", name: "Pie-O-Matic", publisher: "Gradient Co", description: "Pie charts.", category: "productivity",
  scopeKind: "org", scopeId: "org_1", availability: "available", installed: false, updateAvailable: false, source: "portal:prt_1", ...o,
} as BlockEntry);
/** The line, or a failed test saying none was there. */
function must<T>(v: T | null | undefined): T { if (v == null) throw new Error("missing block line"); return v; }
const app = (o: Partial<ShellApp> = {}) => ({ id: "dev.acme.pie", version: "1.0.0", source: "portal:prt_1", enabled: true, ...o }) as ShellApp;

describe("blockLine", () => {
  it("says nothing when no block or yank is sent", () => {
    expect(blockLine(entry())).toBeUndefined();
    expect(blockLine(entry({ installed: true, installedVersion: "1.1.0" }))).toBeUndefined();
    expect(blockLine(entry({ blocked: null, listingBlock: null, withdrawn: null }))).toBeUndefined();
  });

  it("names the portal's operator and the day for an installed copy the operator blocked, and asks to ask an admin", () => {
    const b = must(blockLine(entry({ installed: true, installedVersion: "1.0.0", version: "1.0.0", blocked: { version: "1.0.0", blockedAt: AT } })));
    expect(b).toMatchObject({ kind: "blocked", pill: "Blocked", update: false });
    expect(b.who).toBe(`Blocked by your portal’s operator on ${DAY}.`);
    expect(b.line).toBe("Your copy (1.0.0) keeps working, but it can’t be installed again. The portal doesn’t say why: ask your admin.");
    expect(b.note).toBeUndefined();
  });

  it("keeps Update offered when a newer version moves the copy off the blocked one", () => {
    const b = must(blockLine(entry({ installed: true, installedVersion: "1.0.0", version: "1.1.0", updateAvailable: true, blocked: { version: "1.0.0", blockedAt: AT } })));
    expect(b.update).toBe(true);
    expect(b.line).toBe("Your copy (1.0.0) keeps working, but it can’t be installed again. Update to 1.1.0 to move off it.");
  });

  it("leaves the date out when it is unknown or malformed", () => {
    expect(must(blockLine(entry({ installed: true, installedVersion: "1.0.0", blocked: { version: "1.0.0", blockedAt: null } }))).who).toBe("Blocked by your portal’s operator.");
    expect(onDay(Number.NaN)).toBe("");
    expect(onDay("2026-12-03")).toBe("");
    expect(onDay(0)).toBe("");
  });

  it("ignores an operator block that is not about the copy here", () => {
    expect(blockLine(entry({ installed: false, blocked: { version: "1.0.0", blockedAt: AT } }))).toBeUndefined();
    expect(blockLine(entry({ installed: true, installedVersion: "0.9.0", blocked: { version: "1.0.0", blockedAt: AT } }))).toBeUndefined();
    expect(blockLine(entry({ installed: true, installedVersion: "1.0.0", blocked: { version: "1.0.0", blockedAt: AT } }), app({ source: "dev" }))).toBeUndefined();
  });

  it("names the admin, the day and their note for a listing an organisation blocked (documented shape)", () => {
    const b = must(blockLine(entry({ listingBlock: { decidedBy: { id: "u9", name: "Priya Nair" }, decidedAt: AT, note: "security review SR-14" } })));
    expect(b).toMatchObject({ kind: "blocked", pill: "Blocked", update: false, note: "security review SR-14" });
    expect(b.who).toBe(`Blocked by Priya Nair on ${DAY}.`);
    expect(b.line).toBe("It can’t be installed from here.");
    const mine = must(blockLine(entry({ installed: true, installedVersion: "1.0.0", listingBlock: { decidedBy: null, scopeName: "Halcyon Works" } })));
    expect(mine.who).toBe("Blocked by an admin of Halcyon Works.");
    expect(mine.line).toBe("Your copy (1.0.0) keeps working, but it can’t be installed again from here.");
    expect(must(blockLine(entry({ listingBlock: {} }))).who).toBe("Blocked by an admin.");
  });

  it("trims and shortens what the portal sends", () => {
    const b = must(blockLine(entry({ listingBlock: { decidedBy: { name: "  Priya\n Nair " }, note: "x".repeat(400) } })));
    expect(b.who).toBe("Blocked by Priya Nair.");
    expect(b.note).toHaveLength(200);
    expect(b.note?.endsWith("…")).toBe(true);
    expect(must(blockLine(entry({ listingBlock: { decidedBy: { name: "   " }, note: "  " } })))).toMatchObject({ who: "Blocked by an admin.", note: undefined });
  });

  it("says Yanked with who and when for a yanked installed version, and that it keeps working (documented shape)", () => {
    const b = must(blockLine(entry({ installed: true, installedVersion: "1.0.0", version: "1.0.0", withdrawn: { version: "1.0.0", status: "yanked", by: "Mini", at: AT } })));
    expect(b).toMatchObject({ kind: "yanked", pill: "Yanked", update: false });
    expect(b.who).toBe(`Yanked by Mini on ${DAY}.`);
    expect(b.line).toBe("Your copy (1.0.0) keeps working. No newer version is offered yet.");
    const up = must(blockLine(entry({ installed: true, installedVersion: "1.0.0", version: "1.1.0", updateAvailable: true, withdrawn: { version: "1.0.0", status: "yanked" } })));
    expect(up.who).toBe("Yanked by its publisher.");
    expect(up.line).toBe("Your copy (1.0.0) keeps working. Update to 1.1.0 to move off it.");
    expect(up.update).toBe(true);
  });

  it("does not claim an index-blocked copy was turned off, and offers the fixed version", () => {
    const b = must(blockLine(entry({ installed: true, installedVersion: "1.0.0", version: "1.0.1", updateAvailable: true, withdrawn: { version: "1.0.0", status: "blocked", by: "Mini", reason: "Loses data on sync" } })));
    expect(b).toMatchObject({ kind: "blocked", pill: "Blocked", update: true, note: "Loses data on sync", who: "Blocked by Mini." });
    expect(b.line).toBe("Your copy (1.0.0) can’t be installed again. Update to 1.0.1 to replace it.");
    expect(b.line).not.toMatch(/stopped|turned off|disabled|rolled back/i);
    expect(must(blockLine(entry({ installed: true, installedVersion: "1.0.0", version: "1.0.0", withdrawn: { version: "1.0.0", status: "blocked" } }))).line)
      .toBe("Your copy (1.0.0) can’t be installed again. No fixed version is offered yet.");
  });

  it("says a withdrawn version on offer can't be installed, and ignores one about another version or a malformed status", () => {
    expect(must(blockLine(entry({ version: "1.1.0", withdrawn: { version: "1.1.0", status: "yanked" } }))).line).toBe("Version 1.1.0 can’t be installed.");
    expect(blockLine(entry({ version: "1.1.0", withdrawn: { version: "1.0.0", status: "yanked" } }))).toBeUndefined();
    expect(blockLine(entry({ version: "1.1.0", withdrawn: { version: "1.1.0", status: "ok" as never } }))).toBeUndefined();
  });

  it("reads the operator's block first, then a listing block, then the index", () => {
    const all = entry({ installed: true, installedVersion: "1.0.0", blocked: { version: "1.0.0", blockedAt: AT }, listingBlock: { decidedBy: { name: "Priya Nair" } }, withdrawn: { version: "1.0.0", status: "yanked" } });
    expect(must(blockLine(all)).who).toContain("operator");
    expect(must(blockLine({ ...all, blocked: null })).who).toContain("Priya Nair");
    expect(must(blockLine({ ...all, blocked: null, listingBlock: null })).pill).toBe("Yanked");
  });
});

describe("installedBlockNote", () => {
  it("gives the Installed tab the pill and the words, for a copy from the same source", () => {
    const e = entry({ installed: true, listingBlock: { decidedBy: { name: "Priya Nair" }, note: "SR-14" } });
    expect(installedBlockNote(app(), e)).toEqual({ status: { kind: "danger", text: "Blocked" }, line: "Blocked by Priya Nair. “SR-14” Your copy (1.0.0) keeps working, but it can’t be installed again from here." });
    expect(installedBlockNote(app(), entry({ installed: true, withdrawn: { version: "1.0.0", status: "yanked", by: "Mini" } }))?.status).toEqual({ kind: "warn", text: "Yanked" });
  });

  it("says nothing for another source, another app, a dev copy or no entry", () => {
    const e = entry({ installed: true, listingBlock: { decidedBy: { name: "Priya Nair" } } });
    expect(installedBlockNote(app({ source: "local" }), e)).toBeUndefined();
    expect(installedBlockNote(app({ id: "dev.other" }), e)).toBeUndefined();
    expect(installedBlockNote(app({ source: "dev" }), { ...e, source: "dev" })).toBeUndefined();
    expect(installedBlockNote(app(), undefined)).toBeUndefined();
    expect(installedBlockNote(app(), entry({ installed: true }))).toBeUndefined();
  });
});
