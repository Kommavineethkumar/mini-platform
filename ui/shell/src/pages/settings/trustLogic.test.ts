// The Trust ledger's logic (TRUST-SPEC.md 6.11): lines from rules, struck lines kept for 30 days, views, groups and words.
import { describe, expect, it } from "vitest";
import type { TrustLine as HostTrustLine, Rule } from "@mini/types";
import { HostError } from "../../api/client";
import { endText, endTone, groupLines, hostLedgerLines, ledgerLines, parseStruck, restoreBody, restoreRefusal, showsNoEnd, struckMessage, summary, viewLines } from "./trustLogic";

const DAY = 86_400_000;
const NOW = 100 * DAY;
const rule = (o: Partial<Rule> = {}): Rule => ({ id: "r1", actorKind: "agent", actionPattern: "notes.*", where: "*", decision: "allow", source: "local", createdAt: NOW - DAY, ...o });

describe("ledger lines", () => {
  it("puts org lines first, locked, and struck lines last", () => {
    const rules = [rule({ id: "a" }), rule({ id: "o", source: "org:o1", actionPattern: "mail.*" })];
    const struck = [{ rule: rule({ id: "s", actionPattern: "editor.write.v1", where: "~/p" }), struckAt: NOW - 60_000 }];
    const v = viewLines(ledgerLines(rules, struck, NOW, () => "Halden Studio"), "yes");
    expect(v.map((l) => l.ref.id)).toEqual(["o", "a", "s"]);
    expect(v[0].locked?.orgName).toBe("Halden Studio");
    expect(v[2].status).toBe("revoked");
  });

  it("drops a struck line once its rule is back", () => {
    const struck = [{ rule: rule({ id: "a" }), struckAt: NOW }];
    expect(ledgerLines([rule({ id: "a" })], struck, NOW)).toHaveLength(1);
  });

  it("shows yeses by default and ask and deny lines under Blocks", () => {
    const lines = ledgerLines([rule({ id: "a" }), rule({ id: "d", decision: "deny" }), rule({ id: "k", decision: "ask" })], [], NOW);
    expect(viewLines(lines, "yes").map((l) => l.ref.id)).toEqual(["a"]);
    expect(viewLines(lines, "blocks").map((l) => l.ref.id).sort()).toEqual(["d", "k"]);
  });

  it("searches the sentence and the place", () => {
    const lines = ledgerLines([rule({ id: "a" }), rule({ id: "b", actionPattern: "editor.write.v1", where: "~/Projects/mini-docs" })], [], NOW);
    expect(viewLines(lines, "yes", "mini-docs").map((l) => l.ref.id)).toEqual(["b"]);
    expect(viewLines(lines, "yes", "notes").map((l) => l.ref.id)).toEqual(["a"]);
  });

  it("groups by who the yes is for", () => {
    const lines = ledgerLines([rule({ id: "a" }), rule({ id: "g", actorKind: "external" })], [], NOW);
    expect(groupLines(viewLines(lines, "yes")).map((g) => g.who).sort()).toEqual(["External agents", "The agent"]);
  });
});

describe("struck lines", () => {
  it("are kept for 30 days and then forgotten", () => {
    const raw = JSON.stringify([{ rule: rule(), struckAt: NOW - 29 * DAY }, { rule: rule({ id: "old" }), struckAt: NOW - 31 * DAY }]);
    expect(parseStruck(raw, NOW).map((s) => s.rule.id)).toEqual(["r1"]);
    expect(parseStruck("not json", NOW)).toEqual([]);
    expect(parseStruck(null, NOW)).toEqual([]);
  });

  it("restore the same pattern, place, who and decision", () => {
    expect(restoreBody(rule({ where: "" }))).toEqual({ actorKind: "agent", actionPattern: "notes.*", where: "*", decision: "allow" });
  });
});

describe("words", () => {
  it("counts yeses and the ones with no end", () => {
    const lines = ledgerLines([rule({ id: "a" }), rule({ id: "b" })], [], NOW);
    expect(summary(lines, NOW)).toBe("2 yeses, 2 show no end");
    expect(summary([], NOW)).toBe("No lasting yeses.");
  });

  it("says when a line ends, and that a struck one asks again", () => {
    const [l] = ledgerLines([rule()], [], NOW);
    expect(endText(l, NOW)).toBe("No end date shown");
    expect(endText({ ...l, expiresAt: NOW + 2 * DAY }, NOW)).toBe("Ends in 2 days");
    expect(endText({ ...l, expiresAt: NOW + 30 * DAY }, NOW)).toMatch(/^Until .* \(30 days\)$/);
    expect(struckMessage(l)).toBe("Struck: Let the agent do anything in Notes. It will ask next time.");
  });
});

describe("lines from the host's read model", () => {
  const line = (o: Partial<HostTrustLine> = {}): HostTrustLine => ({
    id: "rule:a", ref: { store: "rule", id: "a" }, source: "you", decision: "allow", who: { kind: "agent", name: "Agent" }, kind: "edit",
    action: "notes.*", where: "*", whereLabel: "Anywhere", scope: { kind: "everywhere", label: "Everywhere" }, risk: "low", givenAt: NOW - DAY,
    expiresAt: NOW + 40 * DAY, revocable: "now", status: "active", ...o,
  });

  it("shows real ends: a date, amber within three days, the task, legacy and org", () => {
    const [far, soon, task, legacy, org] = hostLedgerLines([
      line(),
      line({ id: "rule:b", expiresAt: NOW + 2 * DAY, status: "expiring" }),
      line({ id: "req:t", ref: { store: "request", id: "t" }, source: "task", endsWith: "task", expiresAt: NOW + 8 * 3_600_000 }),
      line({ id: "rule:l", expiresAt: null, legacy: true }),
      line({ id: "rule:o", source: "org", locked: { orgId: "o1" }, revocable: "admin-only", expiresAt: null }),
    ], NOW, () => "Halden Studio");
    expect(endText(far, NOW)).toMatch(/^Until .* \(40 days\)$/);
    expect([endText(soon, NOW), endTone(soon)]).toEqual(["Ends in 2 days", "expiring"]);
    expect([endText(task, NOW), endTone(task), showsNoEnd(task)]).toEqual(["Ends with the task", "active", false]);
    expect([endText(legacy, NOW), endTone(legacy), showsNoEnd(legacy)]).toEqual(["Made before yeses had an end date", "never", true]);
    expect([endText(org, NOW), showsNoEnd(org), org.locked?.orgName]).toEqual(["Until your organisation changes it", false, "Halden Studio"]);
  });

  it("lists org lines first and struck lines last, task and app lines among the rest", () => {
    const lines = hostLedgerLines([
      line({ id: "rule:s", status: "revoked", revokedAt: NOW - 60_000 }),
      line({ id: "grant:g", ref: { store: "grant", id: "g" }, source: "app", who: { kind: "app", name: "Notes" }, action: "cap:vault.fill" }),
      line({ id: "rule:o", source: "org", locked: { orgId: "o1" }, revocable: "admin-only", expiresAt: null }),
      line({ id: "req:t", source: "task", endsWith: "task", expiresAt: NOW + 3_600_000 }),
    ], NOW);
    expect(viewLines(lines, "yes").map((l) => l.id)).toEqual(["rule:o", "req:t", "grant:g", "rule:s"]);
    expect(groupLines(viewLines(lines, "yes")).map((g) => g.who)).toContain("Notes");
  });

  it("counts only legacy lines as showing no end", () => {
    const lines = hostLedgerLines([line(), line({ id: "rule:l", expiresAt: null, legacy: true }), line({ id: "req:t", endsWith: "task", expiresAt: NOW + DAY })], NOW);
    expect(summary(lines, NOW)).toBe("3 yeses, 1 end this week, 1 show no end");
  });

  it("says plainly why a restore was refused", () => {
    const e = new HostError(409, { code: "conflict" as never, message: "conflict", detail: { reason: "expired_while_struck" } });
    expect(restoreRefusal(e)).toMatch(/reached its end while it was struck/);
    expect(restoreRefusal(new HostError(500, { code: "internal", message: "x" }))).toBeUndefined();
  });
});
