// The Trust ledger's logic (TRUST-SPEC.md 6.11): lines from rules, struck lines kept for 30 days, views, groups and words.
import { describe, expect, it } from "vitest";
import type { TrustLine as HostTrustLine, Rule } from "@mini/types";
import { HostError } from "../../api/client";
import {
  HARNESS_ENDS, PI_ROW, emptyLineForm, endText, endTone, groupLines, hostLedgerLines, isHarnessLine, ledgerLines, lineDraft, lineEnd, lineEnds, lineProblems, lineRefusal,
  lineRisk, mismatchSentence, parseStruck, restoreBody, restoreRefusal, showsNoEnd, struckMessage, summary, typedBack, viewLines, type LineForm,
} from "./trustLogic";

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

  const harness = (o: Partial<HostTrustLine> = {}): HostTrustLine => line({
    id: "harness:ag1:1", ref: { store: "harness", id: "ag1:1" }, source: "harness", who: { kind: "harness", name: "Claude Code", harness: "claude" },
    action: "editor.write.v1", where: "~/p", whereLabel: "~/p", scope: { kind: "session", label: "This conversation" }, expiresAt: null,
    endsWith: "session", revocable: "end-session", ...o,
  });

  it("shows a harness line as ending with the conversation, never as a missing end (TRUST-HOST.md Part 3)", () => {
    const [h] = hostLedgerLines([harness()], NOW);
    expect(isHarnessLine(h)).toBe(true);
    expect(isHarnessLine(hostLedgerLines([line()], NOW)[0])).toBe(false);
    expect([endText(h, NOW), endTone(h), showsNoEnd(h)]).toEqual(["Ends with the conversation", "active", false]);
    expect(summary([h], NOW)).toBe("1 yes");
    expect(groupLines([h]).map((g) => g.who)).toEqual(["Claude Code"]);
    const [gone] = hostLedgerLines([harness({ status: "revoked", revokedAt: NOW - 60_000 })], NOW);
    expect(endText(gone, NOW)).toBe("Struck 1 min ago");
  });

  it("offers two ways to end the agent, after this turn first", () => {
    expect(HARNESS_ENDS.map((e) => [e.when, e.label])).toEqual([["after_turn", "End after this turn"], ["now", "End now"]]);
  });

  it("says when the agent ends after a harness strike", () => {
    const [h] = hostLedgerLines([harness()], NOW);
    expect(struckMessage(h, "after_turn")).toBe("Struck: Let Claude Code edit (editor.write) in ~/p. Mini ends Claude Code after this turn. Claude Code will ask again.");
    expect(struckMessage(h, "now")).toBe("Struck: Let Claude Code edit (editor.write) in ~/p. Mini ended Claude Code. Claude Code will ask again.");
    expect(struckMessage(hostLedgerLines([line()], NOW)[0])).toBe("Struck: Let the agent do anything in Notes. It will ask next time.");
  });

  it("has a plain Pi row with no dashes", () => {
    expect(PI_ROW).toBe("Pi runs without tools. Nothing to allow.");
  });

  it("says plainly why a restore was refused", () => {
    const e = new HostError(409, { code: "conflict" as never, message: "conflict", detail: { reason: "expired_while_struck" } });
    expect(restoreRefusal(e)).toMatch(/reached its end while it was struck/);
    expect(restoreRefusal(new HostError(409, { code: "conflict" as never, message: "x", detail: { reason: "harness_cannot_restore" } }))).toMatch(/can't come back/);
    expect(restoreRefusal(new HostError(500, { code: "internal", message: "x" }))).toBeUndefined();
  });
});

describe("Add a line (spec 6.8)", () => {
  const form = (o: Partial<LineForm> = {}): LineForm => ({ ...emptyLineForm(), action: "editor.write.v1", where: "~/Projects", ...o });

  it("offers ends by risk: high 1, 7 or 30 days (7 first), medium up to 30, low up to 90 or never", () => {
    expect(lineEnds("high")).toEqual({ choices: [1, 7, 30], defaultEnd: 7 });
    expect(lineEnds("medium")).toEqual({ choices: [1, 7, 30], defaultEnd: 30 });
    expect(lineEnds("low")).toEqual({ choices: [1, 7, 30, 90, "never"], defaultEnd: 90 });
    expect(lineEnd(form({ risk: "high", end: 90 }))).toBe(7);
    expect(lineEnd(form({ risk: "medium", end: "never" }))).toBe(30);
    expect(lineEnd(form({ risk: "low", end: "never" }))).toBe("never");
  });

  it("never lets a line sit below its kind's floor", () => {
    expect(lineRisk("pay", "low")).toBe("high");
    expect(lineRisk("credential", "medium")).toBe("high");
    expect(lineRisk("send", "low")).toBe("medium");
    expect(lineRisk("edit", "low")).toBe("low");
    expect(lineEnd(form({ kind: "pay", risk: "low", end: "never" }))).toBe(7);
  });

  it("needs an exact action and a place for send, pay, delete, share and install, and a place at high risk", () => {
    expect(lineProblems(form({ kind: "send", action: "mail.*", where: "" }))).toMatchObject({ action: expect.stringMatching(/exact action/), where: expect.any(String) });
    expect(lineProblems(form({ kind: "send", action: "mail.send.v1", where: "*" })).where).toBeDefined();
    expect(lineProblems(form({ kind: "edit", risk: "high", where: "" })).where).toBeDefined();
    expect(lineProblems(form({ kind: "edit", action: "notes.*", where: "" }))).toEqual({});
    expect(lineProblems(form({ action: "" })).action).toBeDefined();
    expect(lineProblems(form({ where: "~/a*" })).where).toBeDefined();
  });

  it("needs an amount cap with a currency for pay", () => {
    const pay = form({ kind: "pay", action: "wallet.pay.v1", where: "northwind.example" });
    expect(Object.keys(lineProblems(pay)).sort()).toEqual(["amount", "currency"]);
    expect(lineProblems({ ...pay, amount: "-3", currency: "GBP" })).toEqual({ amount: expect.any(String) });
    expect(lineDraft({ ...pay, amount: "50", currency: "gbp" })).toEqual({
      who: "agent", action: "wallet.pay.v1", where: "northwind.example", kind: "pay", risk: "high", expiresInMs: 7 * DAY, amountMax: { value: 50, currency: "GBP" },
    });
  });

  it("builds the draft the host previews, with never only at low risk", () => {
    expect(lineDraft(form({ action: "" }))).toBeUndefined();
    expect(lineDraft(form({ risk: "low", end: "never", where: " " }))).toEqual({ who: "agent", action: "editor.write.v1", where: "*", kind: "edit", risk: "low", never: true });
    expect(lineDraft(form({ who: "external", risk: "medium", end: 7 }))).toEqual({ who: "external", action: "editor.write.v1", where: "~/Projects", kind: "edit", risk: "medium", expiresInMs: 7 * DAY });
    expect(lineDraft(form({ kind: "edit", amount: "5", currency: "GBP" }))).not.toHaveProperty("amountMax");
  });

  it("enables the confirm only when the sentence is typed back exactly", () => {
    const s = "Allow the agent to edit files in ~/Projects for 7 days";
    expect(typedBack(s, s)).toBe(true);
    expect(typedBack(`  ${s} `, s)).toBe(true);
    expect(typedBack(s.toLowerCase(), s)).toBe(false);
    expect(typedBack(s, undefined)).toBe(false);
    expect(typedBack("", "")).toBe(false);
  });

  it("says plainly why the host refused a line", () => {
    expect(lineRefusal(new HostError(400, { code: "invalid_input" as never, message: "x", detail: { reason: "confirm_mismatch" } }))).toMatch(/not the one shown/);
  });

  it("reads the host's own sentence from a confirm_mismatch", () => {
    const e = new HostError(400, { code: "invalid_input" as never, message: "x", detail: { reason: "confirm_mismatch", sentence: " Let the agent pay up to 50 GBP at shop.example " } });
    expect(mismatchSentence(e)).toBe("Let the agent pay up to 50 GBP at shop.example");
    expect(lineRefusal(e)).toMatch(/now the one shown/);
    expect(mismatchSentence(new HostError(400, { code: "invalid_input" as never, message: "x", detail: { reason: "confirm_mismatch" } }))).toBeUndefined();
    expect(mismatchSentence(new HostError(400, { code: "invalid_input" as never, message: "x", detail: { reason: "bad_line", sentence: "s" } }))).toBeUndefined();
    expect(mismatchSentence(new Error("x"))).toBeUndefined();
    expect(lineRefusal(new HostError(400, { code: "invalid_input" as never, message: "x", detail: { reason: "other" } }))).toBeUndefined();
  });
});
