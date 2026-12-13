// Round two hundred and twenty: the Trust ledger's remembered Sort and Source picks (trustPick.ts), per place, in memory only.
import { afterEach, describe, expect, it } from "vitest";
import type { TrustLine } from "../../state/trustModel";
import { DEFAULT_PICK, forgetLedgerPicks, ledgerPlace, openingSource, rememberPick, rememberedPick } from "./trustPick";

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
    expect(rememberedPick("sheet")).toEqual({ sort: "used", source: "task" });
    expect(rememberedPick("settings")).toEqual({ sort: "expiry", source: "all" });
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
