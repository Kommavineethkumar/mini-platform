// Round two hundred and twenty: the Trust ledger's remembered Sort and Source picks (trustPick.ts), per place, in memory only.
import { afterEach, describe, expect, it } from "vitest";
import type { Rule } from "@mini/types";
import type { TrustLine } from "../../state/trustModel";
import { ledgerLines } from "./trustLogic";
import { DEFAULT_PICK, PICK_QUERY_MAX, forgetLedgerPicks, ledgerPlace, openingQuery, openingSource, rememberPick, rememberedPick } from "./trustPick";

const DAY = 86_400_000;
const NOW = 1_800_000_000_000;
const line = (o: Partial<TrustLine>): TrustLine => ({
  id: "rule:x", decision: "allow", source: "you", status: "active", expiresAt: NOW + 20 * DAY, givenAt: NOW - DAY, ...o,
} as unknown as TrustLine);

afterEach(() => { forgetLedgerPicks(); });

describe("remembered ledger picks", () => {
  it("starts at the defaults and keeps each place apart", () => {
    expect(rememberedPick("settings")).toEqual(DEFAULT_PICK);
    rememberPick("sheet", { source: "task" });
    rememberPick("sheet", { sort: "used" });
    // Round two hundred and thirty-two: a pick now also holds the list and the search, at their defaults here.
    expect(rememberedPick("sheet")).toEqual({ sort: "used", source: "task", view: "yes", query: "" });
    expect(rememberedPick("settings")).toEqual({ sort: "expiry", source: "all", view: "yes", query: "" });
  });

  it("hands out a copy, so a caller can't change what is kept", () => {
    rememberPick("settings", { sort: "newest" });
    const p = rememberedPick("settings");
    p.sort = "used";
    expect(rememberedPick("settings").sort).toBe("newest");
  });

  it("forgets every place", () => {
    rememberPick("settings", { source: "guest" });
    rememberPick("sheet", { sort: "newest" });
    forgetLedgerPicks();
    expect(rememberedPick("settings")).toEqual(DEFAULT_PICK);
    expect(rememberedPick("sheet")).toEqual(DEFAULT_PICK);
  });

  it("names the place by whether the ledger is narrowed to an app", () => {
    expect(ledgerPlace()).toBe("settings");
    expect(ledgerPlace({ id: "dev.mini.notes", name: "Notes", actions: [] })).toBe("sheet");
  });
});

describe("the source a ledger opens with", () => {
  const lines = [
    line({ id: "a", source: "task" }),
    line({ id: "b", source: "guest", decision: "deny" }),
    line({ id: "c", source: "app", status: "revoked", revokedAt: NOW - DAY }),
  ];
  it("keeps a source that Yeses holds, a struck yes too since it is listed there", () => {
    expect(openingSource(lines, "task", NOW)).toBe("task");
    expect(openingSource(lines, "app", NOW)).toBe("app");
  });
  it("opens with every source when only Blocks, or nothing, holds it", () => {
    expect(openingSource(lines, "guest", NOW)).toBe("all");
    expect(openingSource(lines, "org", NOW)).toBe("all");
    expect(openingSource([], "task", NOW)).toBe("all");
  });
  it("keeps All sources as it is", () => {
    expect(openingSource(lines, "all", NOW)).toBe("all");
  });
});

// Round two hundred and thirty-two: the Yeses or Blocks tab and the search are kept per place too.
describe("the remembered list and search", () => {
  it("keeps the tab and the search per place, beside the sort and source", () => {
    rememberPick("sheet", { view: "blocks" });
    rememberPick("sheet", { query: "phone" });
    rememberPick("sheet", { sort: "newest" });
    expect(rememberedPick("sheet")).toEqual({ sort: "newest", source: "all", view: "blocks", query: "phone" });
    expect(rememberedPick("settings")).toEqual(DEFAULT_PICK);
    forgetLedgerPicks();
    expect(rememberedPick("sheet")).toEqual(DEFAULT_PICK);
  });

  it("keeps a long search cut", () => {
    rememberPick("settings", { query: "x".repeat(PICK_QUERY_MAX + 50) });
    expect(rememberedPick("settings").query).toHaveLength(PICK_QUERY_MAX);
  });

  // Whole lines as an older host builds them from rules, so the search reads their sentences.
  const rule = (o: Partial<Rule>): Rule => ({ id: "r", actorKind: "agent", actionPattern: "notes.*", where: "*", decision: "allow", source: "local", createdAt: NOW - DAY, ...o });
  const lines = ledgerLines([rule({ id: "a", actionPattern: "notes.create.v1" }), rule({ id: "b", actionPattern: "mail.send.v1", decision: "deny" })], [], NOW)
    .map((l) => ({ ...l, source: l.decision === "allow" ? "task" : "guest" } as TrustLine));
  it("checks a remembered source against the list the ledger opens on", () => {
    expect(openingSource(lines, "guest", NOW, "blocks")).toBe("guest");
    expect(openingSource(lines, "task", NOW, "blocks")).toBe("all");
    expect(openingSource(lines, "task", NOW, "yes")).toBe("task");
  });

  it("opens with a remembered search only where that list holds a match", () => {
    expect(openingQuery(lines, "notes", NOW, "yes")).toBe("notes");
    expect(openingQuery(lines, "notes", NOW, "blocks")).toBe("");
    expect(openingQuery(lines, "mail", NOW, "blocks")).toBe("mail");
    expect(openingQuery(lines, "   ", NOW, "yes")).toBe("");
    expect(openingQuery([], "notes", NOW)).toBe("");
  });
});
