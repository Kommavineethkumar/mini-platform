// The Trust ledger's logic (TRUST-SPEC.md 6.11): lines from rules, struck lines kept for 30 days, views, groups and words.
import { describe, expect, it } from "vitest";
import type { TrustLine as HostTrustLine, Rule } from "@mini/types";
import { HostError } from "../../api/client";
import {
  HARNESS_ENDS, PI_ROW, emptyLineForm, endText, endTone, groupCount, groupLines, hostLedgerLines, isHarnessLine, ledgerLines, lineDraft, lineEnd, lineEnds, lineProblems, lineRefusal,
  lineRisk, mismatchSentence, parseStruck, restoreBody, restoreRefusal, showsNoEnd, struckMessage, summary, typedBack, viewLines, type LineForm,
  EXPORT_FORMAT, detailRows, disconnectTarget, expiredWhileStruck, exportCsv, exportHostJson, exportJson, exportName, hasLiveTwin, isLegacyLine, ledgerRowId,
  gaveMessage, keptEnd, keptLineMessage, canRenew, canStrike, renewDaysTo, renewRefusal, renewedMessage, isConnectionLine, sessionWords, RENEW_MISSING, RENEW_GONE, renewGone,
  SAID_QUERY_MAX, searchElsewhere, searchElsewhereButton, searchElsewhereSaid, searchElsewhereText,
  sortOptions, usedSortSaid, usedText,
  expiringText, renewSoonLabel, renewingSaid, soonestToRenew,
  SOURCE_ALL_BUTTON, sourceChip, sourceEmptyText, sourceLabel, sourceOptions, sourceSaid,
  lineMatches, whoHeading,
  givenText, rowChipWords, scopeChips,
  goneCount, goneWords, searchMatchText,
  detailHits, detailOnlyText, detailSearchRows, matchesOnlyInDetails,
  DETAILS_OPEN_BUTTON, DETAILS_OPEN_MAX, detailsOpenAlone,
  LOAD_FAILED_SAFE, LOAD_FAILED_TITLE, LOADED_AFTER_FAILING, STILL_FAILING, loadFailedText,
  LOADED_AGAIN, lateFailedText,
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

  it("shows permissions by default and ask and deny lines under Blocked", () => {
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
  it("counts permissions and the ones with no end", () => {
    const lines = ledgerLines([rule({ id: "a" }), rule({ id: "b" })], [], NOW);
    expect(summary(lines, NOW)).toBe("2 permissions, 2 show no end");
    expect(summary([], NOW)).toBe("No permissions yet.");
  });

  it("counts a group's struck lines apart from its permissions, as the summary does", () => {
    const [a, b] = ledgerLines([rule({ id: "a" }), rule({ id: "b" })], [], NOW);
    const struck = { ...b!, status: "revoked" as const };
    expect(groupCount([a!, b!])).toBe("2");
    expect(groupCount([a!, struck])).toBe("1 · 1 removed");
    expect(groupCount([struck])).toBe("1 removed");
    expect(summary([struck], NOW)).toBe("No permissions yet.");
    // A line that ended (listed for 30 days, TRUST-HOST.md Part 6) is neither a yes nor struck.
    const ended = { ...a!, id: "rule:e", status: "expired" as const, expiresAt: NOW - DAY };
    expect(groupCount([a!, ended])).toBe("1 · 1 ended");
    expect(groupCount([struck, ended])).toBe("1 removed · 1 ended");
    expect(summary([ended], NOW)).toBe("No permissions yet.");
    expect(viewLines([ended, a!], "yes", "", "expiry", NOW).map((l) => l.id)).toEqual([a!.id, "rule:e"]);
  });

  it("says when a line ends, and that a struck one asks again", () => {
    const [l] = ledgerLines([rule()], [], NOW);
    expect(endText(l, NOW)).toBe("No end date shown");
    expect(endText({ ...l, expiresAt: NOW + 2 * DAY }, NOW)).toBe("Ends in 2 days");
    expect(endText({ ...l, expiresAt: NOW + 30 * DAY }, NOW)).toMatch(/^Until .* \(30 days\)$/);
    expect(struckMessage(l)).toBe("Removed: Let the agent do anything in Notes. It will ask next time.");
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
    const kept = { ...legacy, legacy: undefined, endsWith: "revoke" as const };
    expect([endText(kept, NOW), endTone(kept), showsNoEnd(kept)]).toEqual(["Until you take it back", "active", false]);
    expect([endText(legacy, NOW), endTone(legacy), showsNoEnd(legacy)]).toEqual(["Made before permissions had an end date", "never", true]);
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
    expect(summary(lines, NOW)).toBe("3 permissions, 1 end this week, 1 show no end");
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
    expect(summary([h], NOW)).toBe("1 permission");
    expect(groupLines([h]).map((g) => g.who)).toEqual(["Claude Code"]);
    const [gone] = hostLedgerLines([harness({ status: "revoked", revokedAt: NOW - 60_000 })], NOW);
    expect(endText(gone, NOW)).toBe("Removed 1 min ago");
  });

  it("shows an ended harness line as ended, as the host lists it with ?include=ended (trust.rs lines_with)", () => {
    // `harness_ended` keeps `line_from_harness` (no end date); the read sets status "ended", `endedAt`, and expiresAt = endedAt.
    const endedAt = NOW - 2 * 86_400_000;
    const [h] = hostLedgerLines([harness({ status: "ended", endedAt, expiresAt: endedAt })], NOW);
    const date = new Date(endedAt).toLocaleDateString([], { day: "numeric", month: "long" });
    expect([h.status, endText(h, NOW), endTone(h), canStrike(h)]).toEqual(["expired", `Ended ${date}. It asks again.`, "expired", false]);
  });

  it("offers two ways to end the agent, after this turn first", () => {
    expect(HARNESS_ENDS.map((e) => [e.when, e.label])).toEqual([["after_turn", "End after this turn"], ["now", "End now"]]);
  });

  it("says when the agent ends after a harness strike", () => {
    const [h] = hostLedgerLines([harness()], NOW);
    expect(struckMessage(h, "after_turn")).toBe("Removed: Let Claude Code edit (editor.write) in ~/p. Mini ends Claude Code after this turn. Claude Code will ask again.");
    expect(struckMessage(h, "now")).toBe("Removed: Let Claude Code edit (editor.write) in ~/p. Mini ended Claude Code. Claude Code will ask again.");
    expect(struckMessage(hostLedgerLines([line()], NOW)[0])).toBe("Removed: Let the agent do anything in Notes. It will ask next time.");
  });

  it("has a plain Pi row with no dashes", () => {
    expect(PI_ROW).toBe("Pi runs without tools. Nothing to allow.");
  });

  it("says plainly why a restore was refused", () => {
    const e = new HostError(409, { code: "conflict" as never, message: "conflict", detail: { reason: "expired_while_struck" } });
    expect(restoreRefusal(e)).toMatch(/reached its end after you removed it/);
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

// ---------------------------------------------------------------- the row menu, Export and legacy yeses (spec 6.10, 6.11, step 13)

const host = (o: Partial<HostTrustLine> = {}): HostTrustLine => ({
  id: "rule:r1", ref: { store: "rule", id: "r1" }, source: "you", decision: "allow", who: { kind: "agent", name: "the agent" }, kind: "edit",
  action: "editor.write.v1", where: "~/Projects/mini-docs", whereLabel: "~/Projects/mini-docs", scope: { kind: "everywhere", label: "Everywhere" },
  risk: "medium", givenAt: NOW - 20 * DAY, expiresAt: NOW + 2 * DAY, endsWith: "time", revocable: "now", status: "expiring", ...o,
});
const one = (o: Partial<HostTrustLine> = {}) => hostLedgerLines([host(o)], NOW)[0];

describe("the expiring banner's Renew (round two hundred and forty-four)", () => {
  const a = one({ id: "rule:a", expiresAt: NOW + 2 * DAY });
  const b = one({ id: "rule:b", expiresAt: NOW + 5 * 3_600_000 });
  const c = one({ id: "rule:c", expiresAt: NOW + 30 * 3_600_000 });
  it("opens the yes that ends first, preferring one the list shows", () => {
    expect(soonestToRenew([a, b, c], [a, b, c])?.id).toBe("rule:b");
    expect(soonestToRenew([a, b, c], [a, c])?.id).toBe("rule:c");
    expect(soonestToRenew([a, b, c], [])?.id).toBe("rule:b");
    expect(soonestToRenew([], [a])).toBeUndefined();
  });
  it("says how many end within 3 days, and names the line it opens with its end", () => {
    expect(expiringText(1)).toBe("1 permission ends within 3 days. Renew it if you still need it. Nothing renews on its own.");
    expect(expiringText(3)).toBe("3 permissions end within 3 days. Renew any you still need, the soonest first. Nothing renews on its own.");
    expect(renewSoonLabel(a, NOW)).toBe(`Renew: ${a.sentence}. Ends in 2 days`);
    expect(renewingSaid(b, NOW)).toBe(`Renewing: ${b.sentence}. Ends in 1 day.`);
  });
});

describe("Renew (renewed in place, TRUST-HOST.md Part 6)", () => {
  it("is offered for a yes that ends within 3 days, one that ended while struck, and one that ended", () => {
    expect(canRenew(one(), NOW)).toBe(true);
    const gone = one({ status: "revoked", revokedAt: NOW - 5 * DAY, expiresAt: NOW - DAY });
    expect(expiredWhileStruck(gone, NOW)).toBe(true);
    expect(canRenew(gone, NOW)).toBe(true);
    expect(endText(gone, NOW)).toBe("Ended after you removed it");
    const ended = one({ status: "ended", endedAt: NOW - DAY, expiresAt: NOW - DAY });
    expect(ended.status).toBe("expired");
    expect(canRenew(ended, NOW)).toBe(true);
    expect(endText(ended, NOW)).toMatch(/^Ended .+\. It asks again\.$/);
    // A workspace's line and a send line renew in place too: the host keeps their scope and limits.
    expect(canRenew(one({ scope: { kind: "workspace", id: "w1", label: "Finance" } }), NOW)).toBe(true);
    expect(canRenew(one({ kind: "send", action: "mail.send.v1", risk: "high" }), NOW)).toBe(true);
  });
  it("is not offered for a yes that runs a while yet, a struck one that can still be restored, or lines that are not a yes of yours", () => {
    expect(canRenew(one({ expiresAt: NOW + 20 * DAY, status: "active" }), NOW)).toBe(false);
    expect(canRenew(one({ status: "revoked", revokedAt: NOW - DAY }), NOW)).toBe(false);
    expect(canRenew(one({ source: "org", locked: { orgId: "o1" }, revocable: "admin-only" }), NOW)).toBe(false);
    expect(canRenew(one({ id: "req:q1", ref: { store: "request", id: "q1" }, source: "task", endsWith: "task" }), NOW)).toBe(false);
    expect(canRenew(one({ id: "grant:g1", ref: { store: "grant", id: "g1" }, source: "app" }), NOW)).toBe(false);
    expect(canRenew(one({ decision: "deny" }), NOW)).toBe(false);
    expect(canRenew(one({ decision: "ask", status: "ended", expiresAt: NOW - DAY }), NOW)).toBe(false);
  });
  it("knows a line that ended and was made again, and counts the days to the host's end", () => {
    const gone = one({ status: "revoked", revokedAt: NOW - 5 * DAY, expiresAt: NOW - DAY });
    const fresh = one({ id: "rule:r2", ref: { store: "rule", id: "r2" }, expiresAt: NOW + 30 * DAY, status: "active" });
    const ended = one({ id: "rule:r3", ref: { store: "rule", id: "r3" }, status: "ended", expiresAt: NOW - DAY });
    expect(hasLiveTwin(gone, [gone])).toBe(false);
    expect(hasLiveTwin(gone, [gone, fresh])).toBe(true);
    expect(hasLiveTwin(gone, [gone, ended])).toBe(false);
    expect(renewDaysTo(NOW + 30 * DAY, NOW)).toBe(30);
    expect(renewDaysTo(NOW + 7 * DAY - 1000, NOW)).toBe(7);
    expect(renewedMessage(one(), NOW + 30 * DAY)).toMatch(/^Renewed: .+\. It ends on /);
  });
  it("says plainly why the host refused a renewal", () => {
    const refused = (reason: string, status = 409) => new HostError(status, { code: "conflict" as never, message: "x", detail: { reason } });
    expect(renewRefusal(refused("renew_by_proposal"))).toContain("new proposal");
    expect(renewRefusal(refused("use_restore"))).toContain("Restore");
    expect(renewRefusal(refused("confirm_mismatch", 400))).toContain("Type it again");
    expect(renewRefusal(new HostError(404, { code: "not_found" as never, message: "x" }))).toBe(RENEW_MISSING);
    expect(renewRefusal(new Error("x"))).toBeUndefined();
  });
  it("says a line the host no longer knows is gone, and still reads a 404 with no reason as an older host (round 262)", () => {
    const gone = new HostError(404, { code: "not_found" as never, message: "No such line.", detail: { reason: "gone" } });
    const older = new HostError(404, { code: "not_found" as never, message: "No such line." });
    expect(renewRefusal(gone)).toBe(RENEW_GONE);
    expect(RENEW_GONE).not.toBe(RENEW_MISSING);
    expect(renewGone(gone)).toBe(true);
    expect(renewRefusal(older)).toBe(RENEW_MISSING);
    expect(renewGone(older)).toBe(false);
    expect(renewGone(new HostError(409, { code: "conflict" as never, message: "x", detail: { reason: "gone" } }))).toBe(false);
    expect(renewGone(new Error("x"))).toBe(false);
  });
});

describe("Remove", () => {
  it("is offered on a yes, and on an ask line the earned leash widened, never on a plain ask line or one that is gone", () => {
    expect(canStrike(one())).toBe(true);
    const widened = one({ decision: "ask", expiresAt: NOW + 20 * DAY, status: "active", leash: { level: 2, max: 3, since: NOW - DAY, endsAt: NOW + 20 * DAY } as HostTrustLine["leash"] });
    expect(canStrike(widened)).toBe(true);
    expect(struckMessage(widened)).toBe(`Removed: ${widened.sentence}. It asks every time again.`);
    expect(canStrike(one({ decision: "ask", expiresAt: null, status: "active", leash: { level: 1, max: 3, since: NOW - DAY, endsAt: null } as HostTrustLine["leash"] }))).toBe(false);
    expect(canStrike(one({ decision: "deny", expiresAt: null, status: "active" }))).toBe(false);
    expect(canStrike(one({ status: "ended", expiresAt: NOW - DAY }))).toBe(false);
    expect(canStrike(one({ source: "org", locked: { orgId: "o" } }))).toBe(false);
  });
});

describe("Disconnect and Details", () => {
  it("names the external agent a line is for, and none for a line that covers every external agent", () => {
    expect(disconnectTarget(one({ who: { kind: "external", name: "Cursor", id: "ag_7" }, source: "task" }))).toEqual({ id: "ag_7", name: "Cursor" });
    expect(disconnectTarget(one({ who: { kind: "external", name: "external agents" }, source: "guest" }))).toBeUndefined();
    expect(disconnectTarget(one())).toBeUndefined();
  });
  it("says what a line covers and where it came from, in words", () => {
    const rows = Object.fromEntries(detailRows(one({ givenVia: "island", uses: 3, lastUsedAt: NOW - DAY }), NOW));
    expect(rows.Action).toBe("editor.write.v1");
    expect(rows.Risk).toBe("Medium");
    expect(rows.Given).toContain("from the island");
    expect(rows.Used).toMatch(/^3 times, last on /);
    expect(rows.Ends).toBe("Ends in 2 days");
    expect(Object.fromEntries(detailRows(one(), NOW)).Used).toBe("Not yet");
  });
});

describe("Export", () => {
  const withSecrets = { ...host({ uses: 2, constraints: { amountMax: { value: 5, currency: "EUR" } } }), createdFrom: { requestId: "req_secret", via: "main" }, input: { password: "hunter2" }, preview: "token sk-123" } as unknown as HostTrustLine;
  it("writes mini-trust.v1 JSON with the lines' words and ends, and no inputs, previews or request ids", () => {
    const text = exportJson(hostLedgerLines([withSecrets], NOW), NOW);
    const v = JSON.parse(text);
    expect(v.format).toBe(EXPORT_FORMAT);
    expect(v.exportedAt).toBe(new Date(NOW).toISOString());
    expect(v.lines[0]).toMatchObject({ id: "rule:r1", sentence: one().sentence, where: "~/Projects/mini-docs", expiresAt: NOW + 2 * DAY, uses: 2, amountMax: { value: 5, currency: "EUR" } });
    for (const gone of ["hunter2", "sk-123", "req_secret", "createdFrom", "input", "preview"]) expect(text).not.toContain(gone);
  });
  it("writes CSV with a header, quoted cells, and no formulas", () => {
    const csv = exportCsv(hostLedgerLines([withSecrets, host({ id: "rule:x", ref: { store: "rule", id: "x" }, where: "=cmd|calc", whereLabel: "=cmd|calc" })], NOW));
    const rows = csv.trim().split("\r\n");
    expect(rows).toHaveLength(3);
    expect(rows[0]).toBe('"Sentence","Who","Source","Kind","Action","Place","Applies in","Risk","Given","Ends","Status","Uses","Last used"');
    expect(rows[2]).toContain(`"'=cmd|calc"`);
    expect(csv).not.toContain("hunter2");
  });
  it("cuts the host's file to the lines on screen, with their sentences", () => {
    const file = { format: EXPORT_FORMAT, exportedAt: NOW, device: { name: "mac", os: "macos" }, lines: [host(), host({ id: "rule:r2", ref: { store: "rule", id: "r2" } })] } as const;
    const v = JSON.parse(exportHostJson({ ...file, lines: [...file.lines] }, [one()]));
    expect(v.format).toBe(EXPORT_FORMAT);
    expect(v.device).toEqual({ name: "mac", os: "macos" });
    expect(v.exportedAt).toBe(new Date(NOW).toISOString());
    expect(v.lines.map((l: { id: string }) => l.id)).toEqual(["rule:r1"]);
    expect(v.lines[0].sentence).toBe(one().sentence);
  });
  it("names the file by the day", () => {
    expect(exportName(Date.UTC(2026, 11, 9, 12), "json")).toBe("mini-trust-2026-12-09.json");
    expect(exportName(Date.UTC(2026, 11, 9, 12), "csv")).toBe("mini-trust-2026-12-09.csv");
  });
});

describe("legacy permissions", () => {
  const legacy = (o: Partial<HostTrustLine> = {}) => one({ expiresAt: null, endsWith: undefined, legacy: true, status: "active", ...o });
  it("are the person's own allow rules with no end, as the host marks them", () => {
    expect(isLegacyLine(legacy())).toBe(true);
    expect(isLegacyLine(legacy({ legacy: undefined }))).toBe(false);
    expect(isLegacyLine(legacy({ status: "revoked", revokedAt: NOW }))).toBe(false);
    expect(isLegacyLine(legacy({ source: "org", locked: { orgId: "o" } }))).toBe(false);
    expect(isLegacyLine(legacy({ decision: "ask" }))).toBe(false);
  });
  it("include one with limits: the host gives it an end in place and keeps its limits", () => {
    expect(isLegacyLine(legacy({ constraints: { agent: "ag_1" } }))).toBe(true);
  });
  it("name a row a link can open", () => {
    expect(ledgerRowId("rule:r_1")).toBe("tl-line-rule_r_1");
    expect(ledgerRowId("harness:ag_1:2")).toBe("tl-line-harness_ag_1_2");
  });
  it("say how many were given 30 days and the day they end (round sixty-nine)", () => {
    const end = NOW + 30 * DAY;
    const day = new Date(end).toLocaleDateString([], { day: "numeric", month: "long", year: "numeric" });
    expect(gaveMessage(1, 1, end)).toBe(`Gave 1 permission 30 days. It ends on ${day}.`);
    expect(gaveMessage(3, 3, end)).toBe(`Gave 3 permissions 30 days. They end on ${day}.`);
    expect(gaveMessage(2, 3, end)).toBe(`Gave 2 of 3 permissions 30 days. They end on ${day}. The rest still have no end.`);
    expect(gaveMessage(1, 3, end)).toBe(`Gave 1 of 3 permissions 30 days. It ends on ${day}. The rest still have no end.`);
    expect(gaveMessage(0, 3, end)).toBe("None of these permissions could be kept. Remove any you don't need.");
    expect(gaveMessage(0, 1, end)).toBe("This permission could not be kept. Remove it if you don't need it.");
  });
  it("say which line was kept from its row and the day it ends (round sixty-nine)", () => {
    const end = NOW + 30 * DAY;
    const day = new Date(end).toLocaleDateString([], { day: "numeric", month: "long", year: "numeric" });
    expect(keptLineMessage({ sentence: "Let the agent edit notes" }, end)).toBe(`Kept for 30 days: Let the agent edit notes. It ends on ${day}.`);
  });
  it("read the end from what the host sent back, else 30 days from the press (round sixty-nine)", () => {
    expect(keptEnd([{ expiresAt: NOW + 29 * DAY }, { expiresAt: NOW + 30 * DAY }], NOW)).toBe(NOW + 30 * DAY);
    expect(keptEnd([{ expiresAt: null }, {}], NOW)).toBe(NOW + 30 * DAY);
    expect(keptEnd([], NOW + DAY)).toBe(NOW + 31 * DAY);
  });
});

describe("guests (TRUST-HOST.md Part 5)", () => {
  const conn: HostTrustLine = {
    id: "agent:ag_1", ref: { store: "agent", id: "ag_1" }, source: "guest", decision: "allow", who: { kind: "external", name: "Claude Code", id: "ag_1" },
    kind: "connect", action: "connect", where: "*", whereLabel: "Mini", scope: { kind: "everywhere", label: "Lists apps only until you allow each pane" },
    risk: "medium", givenAt: NOW - DAY, expiresAt: null, endsWith: "disconnect", revocable: "now", status: "active", via: "mcp",
  };
  it("reads a connection as lasting until it is disconnected, never as a yes with no end", () => {
    const [l] = hostLedgerLines([conn], NOW);
    expect(isConnectionLine(l)).toBe(true);
    expect(isHarnessLine(l)).toBe(false);
    expect(endText(l, NOW)).toBe("Until you disconnect it");
    expect(endTone(l)).toBe("active");
    expect(showsNoEnd(l)).toBe(false);
    expect(disconnectTarget(l)).toEqual({ id: "ag_1", name: "Claude Code" });
    expect(struckMessage(l)).toBe("Disconnected Claude Code. It will ask to connect again.");
    expect(restoreRefusal(new HostError(409, { code: "conflict" as never, message: "x", detail: { reason: "agent_cannot_restore" } }))).toContain("disconnected");
  });
  it("shows the agent, the channel and the MCP session in a guest line's details", () => {
    const [l] = hostLedgerLines([{ ...conn, id: "req:q1", ref: { store: "request", id: "q1" }, source: "task", kind: "guest", action: "notes.create.v1", endsWith: "task",
      expiresAt: NOW + 3_600_000, session: { id: "mcp_s1", startedAt: NOW - 10 * 60_000, endsAt: NOW + 3_600_000 } }], NOW);
    expect(isConnectionLine(l)).toBe(false);
    expect(endText(l, NOW)).toBe("Ends with the MCP session");
    const rows = Object.fromEntries(detailRows(l, NOW));
    expect(rows.Agent).toBe("Claude Code (ag_1)");
    expect(rows["Comes in"]).toBe("Over MCP");
    expect(rows["MCP session"]).toMatch(/^mcp_s1, started 10 min ago, ends /);
    expect(sessionWords({ id: "s" }, NOW)).toBe("s");
  });
  it("shows the Agent IDs issued for a wag server's line, read-only", () => {
    const agentIds = { server: "tickets", count24h: 2, lastIssuedAt: NOW - 5 * 60_000,
      recent: [{ agent: "agent/dev.mini.agent", scope: "tickets:write", workspace: "local:ws_work", at: NOW - 5 * 60_000 }, { agent: "agent/dev.mini.agent", at: NOW - 2 * 3_600_000 }] };
    const rows = Object.fromEntries(detailRows(one({ action: "mcp.tickets.*", agentIds }), NOW));
    expect(rows["Agent IDs"]).toBe("2 for tickets in the last 24 hours, the last 5 min ago");
    expect(rows["Recent IDs"]).toBe("agent/dev.mini.agent 5 min ago in local:ws_work (tickets:write); agent/dev.mini.agent 2 h ago");
    const none = Object.fromEntries(detailRows(one({ action: "mcp.tickets.*", agentIds: { server: "tickets", count24h: 0 } }), NOW));
    expect(none["Agent IDs"]).toBe("None for tickets in the last 24 hours");
    expect(none["Recent IDs"]).toBeUndefined();
    expect(Object.fromEntries(detailRows(one(), NOW))["Agent IDs"]).toBeUndefined();
  });
  it("names the server of each Agent ID on a line over every MCP server", () => {
    const agentIds = { server: "tickets and docs", servers: ["tickets", "docs"], count24h: 2, lastIssuedAt: NOW - 60_000,
      recent: [{ agent: "agent/dev.mini.agent", server: "docs", workspace: "local:ws_work", at: NOW - 60_000 }, { agent: "agent/dev.mini.agent", server: "tickets", at: NOW - 3 * 60_000 }] };
    const rows = Object.fromEntries(detailRows(one({ action: "mcp.*", agentIds }), NOW));
    expect(rows["Agent IDs"]).toBe("2 for tickets and docs in the last 24 hours, the last 1 min ago");
    expect(rows["Recent IDs"]).toBe("agent/dev.mini.agent 1 min ago for docs in local:ws_work; agent/dev.mini.agent 3 min ago for tickets");
  });
});

describe("a vouch record (Labs Stain)", () => {
  const vouch = (o: Partial<HostTrustLine> = {}) => one({
    id: "vouch:req_1", ref: { store: "vouch", id: "req_1" }, source: "vouch", kind: "send", action: "mail.send.v1", where: "claims.example",
    whereLabel: "claims.example", scope: { kind: "once", label: "This send only" }, risk: "high", givenAt: NOW - 60_000, expiresAt: NOW + DAY - 60_000,
    vouch: { from: ["harbourferries.example"], to: "claims.example", count: 1, of: 2 }, ...o,
  });
  it("reads as a record of one send, never as a yes to renew", () => {
    const l = vouch();
    expect(l.sentence).toBe("Vouched by you from harbourferries.example: the agent's send to claims.example");
    expect(canRenew(l, NOW)).toBe(false);
    expect(struckMessage(l)).toBe("Forgot: Vouched by you from harbourferries.example: the agent's send to claims.example. Its one send has already gone; this changes no other send.");
    expect(restoreRefusal(new HostError(409, { code: "conflict" as never, message: "x", detail: { reason: "vouch_cannot_restore" } }))).toBe("This record was for one send, so there is nothing to put back.");
    // without the record's own words it says where the send went
    expect(vouch({ vouch: { from: ["a.example", "b.example"], count: 1, of: 1 } }).sentence).toBe("Vouched by you from a.example, b.example: the agent's send to claims.example");
  });
  it("reads a wash as washed, and both as vouched and washed, with the counts in its details", () => {
    const washed = vouch({ vouch: { from: ["harbourferries.example"], to: "claims.example", washed: { count: 2, of: 2 } } });
    expect(washed.sentence).toBe("Washed by you from harbourferries.example: the agent's send to claims.example");
    expect(canRenew(washed, NOW)).toBe(false);
    expect(struckMessage(washed)).toBe("Forgot: Washed by you from harbourferries.example: the agent's send to claims.example. Its one send has already gone; this changes no other send.");
    let rows = Object.fromEntries(detailRows(washed, NOW));
    expect(rows.Washed).toBe("You washed 2 of its 2 marked values");
    expect(rows["Vouched for"]).toBeUndefined();
    const both = vouch({ vouch: { from: ["harbourferries.example"], to: "claims.example", count: 1, of: 3, washed: { count: 2, of: 3 } } });
    expect(both.sentence).toBe("Vouched and washed by you from harbourferries.example: the agent's send to claims.example");
    rows = Object.fromEntries(detailRows(both, NOW));
    expect([rows["Vouched for"], rows.Washed]).toEqual(["You vouched for 1 of its 3 marked values", "You washed 2 of its 3 marked values"]);
    expect(Object.fromEntries(detailRows(vouch(), NOW))["Vouched for"]).toBe("You vouched for 1 of its 2 marked values");
  });
});

describe("a search that finds nothing in the list on screen (round one hundred and eighty-seven)", () => {
  const lines = ledgerLines([
    rule({ id: "a", actionPattern: "editor.write.v1", where: "~/Projects/mini-docs" }),
    rule({ id: "d", decision: "deny", actionPattern: "notes.delete.v1" }),
    rule({ id: "k", decision: "ask", actionPattern: "notes.share.v1" }),
  ], [], NOW);

  it("says nothing with no search, or when the list on screen has a match", () => {
    expect(searchElsewhere(lines, "yes", "", NOW)).toBeUndefined();
    expect(searchElsewhere(lines, "yes", "   ", NOW)).toBeUndefined();
    expect(searchElsewhere(lines, "yes", "mini-docs", NOW)).toBeUndefined();
    expect(searchElsewhere(lines, "blocks", "notes", NOW)).toBeUndefined();
  });

  it("counts the matches in the other list, and says when neither has one", () => {
    const blocks = searchElsewhere(lines, "yes", " notes ", NOW);
    expect(blocks).toEqual({ view: "blocks", count: 2, query: "notes" });
    expect(searchElsewhereText(must(blocks))).toBe("Nothing under Allowed matches “notes”. 2 rules do.");
    expect(searchElsewhereButton(must(blocks))).toBe("Show Blocked");
    expect(searchElsewhereSaid(must(blocks))).toBe("Showing 2 rules that match “notes”.");

    const yes = searchElsewhere(lines, "blocks", "mini-docs", NOW);
    expect(yes).toEqual({ view: "yes", count: 1, query: "mini-docs" });
    expect(searchElsewhereText(must(yes))).toBe("Nothing under Blocked matches “mini-docs”. 1 permission does.");
    expect(searchElsewhereButton(must(yes))).toBe("Show Allowed");
    expect(searchElsewhereSaid(must(yes))).toBe("Showing 1 permission that matches “mini-docs”.");

    const none = searchElsewhere(lines, "yes", "northwind", NOW);
    expect(none).toEqual({ view: "blocks", count: 0, query: "northwind" });
    expect(searchElsewhereText(must(none))).toBe("Nothing under Allowed or Blocked matches “northwind”.");
    expect(searchElsewhereButton(must(none))).toBe("Clear search");
    expect(searchElsewhereSaid(must(none))).toBe("Search cleared.");
  });

  it("cuts a long search when it says it back", () => {
    const long = "x".repeat(SAID_QUERY_MAX + 20);
    const e = must(searchElsewhere(lines, "yes", long, NOW));
    expect(e.query).toBe(long);
    expect(searchElsewhereText(e)).toBe(`Nothing under Allowed or Blocked matches “${"x".repeat(SAID_QUERY_MAX - 1)}…”.`);
  });
});

describe("a search reads who set a line and its source chip (round one hundred and ninety-six)", () => {
  const host = (o: Partial<HostTrustLine>): HostTrustLine => ({
    id: "x", ref: { store: "rule", id: "x" }, source: "you", decision: "allow", who: { kind: "agent", name: "the agent" }, kind: "edit",
    action: "notes.*", where: "*", whereLabel: "Anywhere", scope: { kind: "everywhere", label: "Everywhere" }, risk: "medium",
    givenAt: NOW - 5 * DAY, expiresAt: NOW + 20 * DAY, endsWith: "time", revocable: "now", status: "active", ...o,
  });
  const lines = () => hostLedgerLines([
    host({ id: "you1", action: "editor.*" }),
    host({ id: "task1", source: "task", action: "mail.*" }),
    host({ id: "org1", source: "org", action: "sheets.*", locked: { orgId: "o1" }, expiresAt: null, revocable: "admin-only" }),
    host({ id: "orgblock", source: "org", decision: "deny", action: "files.delete.v1", locked: { orgId: "o1" }, revocable: "admin-only" }),
    host({ id: "guest1", source: "guest", who: { kind: "external", name: "Claude Code" }, action: "terminal.*" }),
  ], NOW, () => "Northwind");

  it("finds an organisation's lines by its name, as their heading shows it", () => {
    const org = must(lines().find((l) => l.id === "org1"));
    expect(whoHeading(org)).toBe("Set by Northwind");
    expect(viewLines(lines(), "yes", "northwind", "expiry", NOW).map((l) => l.id)).toEqual(["org1"]);
    expect(viewLines(lines(), "yes", " NORTHWIND ", "expiry", NOW).map((l) => l.id)).toEqual(["org1"]);
    expect(viewLines(lines(), "blocks", "set by north", "expiry", NOW).map((l) => l.id)).toEqual(["orgblock"]);
  });

  it("finds lines by the source chip their rows show", () => {
    expect(viewLines(lines(), "yes", "task", "expiry", NOW).map((l) => l.id)).toEqual(["task1"]);
    expect(viewLines(lines(), "yes", "guest", "expiry", NOW).map((l) => l.id)).toEqual(["guest1"]);
    expect(viewLines(lines(), "yes", "organisation", "expiry", NOW).map((l) => l.id)).toEqual(["org1"]);
    // An older host's lines built from rules carry the same chips.
    const old = ledgerLines([rule({ id: "g", actorKind: "external" }), rule({ id: "a" })], [], NOW);
    expect(viewLines(old, "yes", "guest", "expiry", NOW).map((l) => l.ref.id)).toEqual(["g"]);
  });

  it("still reads the sentence, place and action, and every line for no search", () => {
    const [you1] = lines();
    expect(lineMatches(you1, "")).toBe(true);
    expect(lineMatches(you1, "   ")).toBe(true);
    expect(lineMatches(you1, "editor")).toBe(true);
    expect(lineMatches(you1, "anywhere")).toBe(true);
    expect(lineMatches(you1, "northwind")).toBe(false);
    expect(viewLines(lines(), "yes", "", "expiry", NOW)).toHaveLength(4);
  });

  it("tells a search under Allowed about an organisation's block found by its name", () => {
    const e = must(searchElsewhere(lines().filter((l) => l.id !== "org1"), "yes", "northwind", NOW));
    expect(e).toEqual({ view: "blocks", count: 1, query: "northwind" });
    expect(searchElsewhereText(e)).toBe("Nothing under Allowed matches “northwind”. 1 rule does.");
  });

  it("keeps the groups' headings as they were", () => {
    expect(groupLines(viewLines(lines(), "yes", "", "expiry", NOW)).map((g) => g.who).sort()).toEqual(["Claude Code", "Set by Northwind", "The agent"]);
  });
});

describe("a search reads every chip a row shows (round two hundred and five)", () => {
  const host = (o: Partial<HostTrustLine>): HostTrustLine => ({
    id: "x", ref: { store: "rule", id: "x" }, source: "you", decision: "allow", who: { kind: "agent", name: "the agent" }, kind: "edit",
    action: "editor.write.v1", where: "*", whereLabel: "Anywhere", scope: { kind: "everywhere", label: "Everywhere" }, risk: "medium",
    givenAt: NOW - 5 * DAY, expiresAt: NOW + 20 * DAY, endsWith: "time", revocable: "now", status: "active", ...o,
  });
  const lines = () => hostLedgerLines([
    host({ id: "you1" }),
    host({ id: "conv1", source: "harness", action: "harness.bash", endsWith: "session", revocable: "end-session", expiresAt: null, scope: { kind: "session", label: "This conversation" } }),
    host({ id: "mcp1", source: "task", who: { kind: "external", name: "Claude Code" }, action: "notes.create.v1", endsWith: "task", expiresAt: NOW + 3_600_000, via: "mcp",
      scope: { kind: "task", label: "" }, session: { id: "mcp_s1", startedAt: NOW - 600_000, endsAt: NOW + 3_600_000 } }),
    host({ id: "struck1", action: "sheets.write.v1", status: "revoked", revokedAt: NOW - 3 * 60_000 }),
    host({ id: "ended1", action: "files.write.v1", givenAt: NOW - 40 * DAY, expiresAt: NOW - DAY }),
  ], NOW);
  const ids = (q: string, sort: "expiry" | "used" = "expiry") => viewLines(lines(), "yes", q, sort, NOW).map((l) => l.id);
  const one = (id: string) => must(lines().find((l) => l.id === id));

  it("lists a row's chips in the order the row shows them", () => {
    const mcp = one("mcp1");
    expect(scopeChips(mcp)).toEqual([{ text: "This MCP session", title: "mcp_s1" }, { text: "via MCP" }]);
    expect(rowChipWords(mcp, NOW)).toEqual(["Task", "This MCP session", "via MCP", "Anywhere", givenText(mcp), "Ends with the MCP session"]);
    expect(scopeChips(one("conv1"))).toEqual([{ text: "This conversation" }]);
    expect(scopeChips(one("you1"))).toEqual([]);
    expect(givenText(mcp)).toMatch(/^Given /);
  });

  it("finds a line by its scope and channel chips, in any case", () => {
    expect(ids("via mcp")).toEqual(["mcp1"]);
    expect(ids(" MCP ")).toEqual(["mcp1"]);
    expect(ids("this conversation")).toEqual(["conv1"]);
    expect(ids("mcp session")).toEqual(["mcp1"]);
  });

  it("never reads a session's id, which is only the chip's tip", () => {
    expect(ids("mcp_s1")).toEqual([]);
  });

  it("finds a line by its Given chip and its end chip", () => {
    const ended = one("ended1");
    expect(ids(givenText(ended).toLowerCase())).toContain("ended1");
    expect(ids("removed")).toEqual(["struck1"]);
    expect(ids("it asks again")).toEqual(["ended1"]);
    expect(ids("ends with the conversation")).toEqual(["conv1"]);
  });

  it("reads the Used chip only while the rows show it, sorted by last used", () => {
    expect(ids("not used yet")).toEqual([]);
    expect(ids("not used yet", "used")).toHaveLength(5);
    expect(lineMatches(one("you1"), "not used yet", NOW, "used")).toBe(true);
    expect(lineMatches(one("you1"), "not used yet", NOW)).toBe(false);
  });

  it("counts the other list's match by the same chips, in the sort on screen", () => {
    const e = must(searchElsewhere(lines(), "blocks", "via mcp", NOW));
    expect(e).toEqual({ view: "yes", count: 1, query: "via mcp" });
    expect(must(searchElsewhere(lines(), "blocks", "not used yet", NOW, "used")).count).toBe(5);
    expect(must(searchElsewhere(lines(), "blocks", "not used yet", NOW)).count).toBe(0);
  });
});

function must<T>(v: T | undefined): T { if (v === undefined) throw new Error("Expected a value"); return v; }

describe("sort by last used (round one hundred and ninety)", () => {
  const host = (o: Partial<HostTrustLine>): HostTrustLine => ({
    id: "x", ref: { store: "rule", id: "x" }, source: "you", decision: "allow", who: { kind: "agent", name: "the agent" }, kind: "edit",
    action: "notes.*", where: "*", whereLabel: "Anywhere", scope: { kind: "everywhere", label: "Everywhere" }, risk: "medium",
    givenAt: NOW - 5 * DAY, expiresAt: NOW + 20 * DAY, endsWith: "time", revocable: "now", status: "active", ...o,
  });
  const lines = () => hostLedgerLines([
    host({ id: "old", action: "editor.*", uses: 4, lastUsedAt: NOW - 9 * DAY }),
    host({ id: "never-late", action: "mail.*", expiresAt: NOW + 25 * DAY }),
    host({ id: "recent", action: "files.*", uses: 1, lastUsedAt: NOW - DAY }),
    host({ id: "never-soon", action: "calendar.*", expiresAt: NOW + 5 * DAY }),
    host({ id: "struck", action: "chat.*", uses: 9, lastUsedAt: NOW - 60_000, status: "revoked", revokedAt: NOW - 2 * DAY }),
    host({ id: "org", action: "sheets.*", locked: { orgId: "o1" }, expiresAt: null }),
  ], NOW, () => "Halden Studio");

  it("puts the most recently used first, then lines not used yet by soonest end, with org lines first and struck lines last", () => {
    expect(viewLines(lines(), "yes", "", "used", NOW).map((l) => l.id)).toEqual(["org", "recent", "old", "never-soon", "never-late", "struck"]);
  });

  it("leaves the other sorts as they were", () => {
    expect(viewLines(lines(), "yes", "", "expiry", NOW).map((l) => l.id)).toEqual(["org", "never-soon", "old", "recent", "never-late", "struck"]);
  });

  it("offers Last used only where the host counts uses", () => {
    expect(sortOptions(true).map((o) => o.label)).toEqual(["Ends soonest", "Newest", "Last used"]);
    expect(sortOptions(false).map((o) => o.value)).toEqual(["expiry", "newest"]);
  });

  it("says on the row how often and when it was last used", () => {
    const day = (ms: number) => (ms === NOW - DAY ? "9 Dec" : "?");
    expect(usedText({ uses: 3, lastUsedAt: NOW - DAY }, day)).toBe("Used 3 times, last 9 Dec");
    expect(usedText({ uses: 1, lastUsedAt: NOW - DAY }, day)).toBe("Used 1 time, last 9 Dec");
    expect(usedText({ uses: 2 }, day)).toBe("Used 2 times");
    expect(usedText({ lastUsedAt: NOW - DAY }, day)).toBe("Last used 9 Dec");
    expect(usedText({}, day)).toBe("Not used yet");
    expect(usedText({ uses: 0, lastUsedAt: 0 }, day)).toBe("Not used yet");
  });

  it("says how the list reads once sorted, counting only live lines not used yet", () => {
    const shown = viewLines(lines(), "yes", "", "used", NOW);
    expect(usedSortSaid(shown, "yes")).toBe("Sorted by last used, most recent first. 2 permissions not used yet come after them.");
    expect(usedSortSaid(shown.filter((l) => l.id !== "never-late"), "yes")).toBe("Sorted by last used, most recent first. 1 permission not used yet comes after them.");
    expect(usedSortSaid(shown.filter((l) => !l.id.startsWith("never")), "yes")).toBe("Sorted by last used, most recent first.");
    expect(usedSortSaid(shown.filter((l) => l.id.startsWith("never")), "yes")).toBe("Sorted by last used, most recent first. None of these 2 permissions has been used yet.");
    expect(usedSortSaid(shown.filter((l) => l.id === "never-soon"), "blocks")).toBe("Sorted by last used, most recent first. This rule has not been used yet.");
    expect(usedSortSaid([], "yes")).toBe("Sorted by last used, most recent first.");
  });
});

describe("filter by source (round one hundred and ninety-three)", () => {
  const host = (o: Partial<HostTrustLine>): HostTrustLine => ({
    id: "x", ref: { store: "rule", id: "x" }, source: "you", decision: "allow", who: { kind: "agent", name: "the agent" }, kind: "edit",
    action: "notes.*", where: "*", whereLabel: "Anywhere", scope: { kind: "everywhere", label: "Everywhere" }, risk: "medium",
    givenAt: NOW - 5 * DAY, expiresAt: NOW + 20 * DAY, endsWith: "time", revocable: "now", status: "active", ...o,
  });
  const lines = () => hostLedgerLines([
    host({ id: "you1", action: "editor.*" }),
    host({ id: "task1", source: "task", action: "mail.*", expiresAt: NOW + 2 * DAY }),
    host({ id: "task2", source: "task", action: "files.*", status: "revoked", revokedAt: NOW - DAY }),
    host({ id: "org1", source: "org", action: "sheets.*", locked: { orgId: "o1" }, expiresAt: null }),
    host({ id: "block", source: "you", decision: "deny", action: "notes.delete.v1" }),
    host({ id: "wash", ref: { store: "vouch", id: "w" }, source: "vouch", kind: "send", action: "mail.send.v1", vouch: { from: ["a.example"], to: "b.example", washed: { count: 1, of: 1 } } }),
    host({ id: "vouch", ref: { store: "vouch", id: "v" }, source: "vouch", kind: "send", action: "mail.send.v1", vouch: { from: ["a.example"], to: "b.example", count: 1, of: 1 } }),
  ], NOW, () => "Halden Studio");

  it("shows only the picked source's lines, every status, in the usual order", () => {
    expect(viewLines(lines(), "yes", "", "expiry", NOW, "task").map((l) => l.id)).toEqual(["task1", "task2"]);
    expect(viewLines(lines(), "yes", "mail", "expiry", NOW, "task").map((l) => l.id)).toEqual(["task1"]);
    expect(viewLines(lines(), "yes", "", "expiry", NOW, "all")).toHaveLength(viewLines(lines(), "yes", "", "expiry", NOW).length);
    expect(viewLines(lines(), "blocks", "", "expiry", NOW, "task")).toEqual([]);
  });

  it("names each source by the chip its rows show, with a count, organisation first", () => {
    expect(sourceOptions(lines(), "yes", "all", NOW)).toEqual([
      { value: "all", label: "All sources" },
      { value: "org", label: "Organisation (1)" },
      { value: "you", label: "You (1)" },
      { value: "task", label: "Task (2)" },
      { value: "vouch", label: "Wash or vouch (2)" },
    ]);
    const [wash, vouch] = lines().filter((l) => l.source === "vouch");
    expect([sourceChip(wash), sourceChip(vouch)]).toEqual(["Wash", "Vouch"]);
    expect(sourceLabel(lines(), "yes", "task", NOW)).toBe("Task");
  });

  it("offers no choice when the list holds one source, unless one is picked", () => {
    expect(sourceOptions(lines(), "blocks", "all", NOW)).toEqual([]);
    expect(sourceOptions(lines(), "blocks", "task", NOW)).toEqual([
      { value: "all", label: "All sources" },
      { value: "you", label: "You (1)" },
      { value: "task", label: "Task (0)" },
    ]);
    expect(sourceLabel(lines(), "blocks", "task", NOW)).toBe("Task");
  });

  it("says what a pick shows, and what an empty pick holds", () => {
    expect(sourceSaid(2, "yes", "task", "Task")).toBe("Showing 2 permissions marked Task.");
    expect(sourceSaid(1, "blocks", "you", "You")).toBe("Showing 1 rule marked You.");
    expect(sourceSaid(5, "yes", "all", "")).toBe("Showing all sources.");
    expect(sourceEmptyText("blocks", "Task", "")).toBe("Nothing under Blocked is marked Task.");
    expect(sourceEmptyText("yes", "Task", " northwind ")).toBe("Nothing marked Task under Allowed matches “northwind”.");
    expect(sourceEmptyText("yes", "Task", "x".repeat(SAID_QUERY_MAX + 5))).toBe(`Nothing marked Task under Allowed matches “${"x".repeat(SAID_QUERY_MAX - 1)}…”.`);
    expect(SOURCE_ALL_BUTTON).toBe("Show all sources");
  });
});

// Round two hundred and twenty-three: a search that matches struck or ended lines says how many, wherever it counts matches, and
// those lines come after the live ones in the sort picked.
describe("struck and ended matches (round two hundred and twenty-three)", () => {
  const host = (o: Partial<HostTrustLine>): HostTrustLine => ({
    id: "x", ref: { store: "rule", id: "x" }, source: "you", decision: "allow", who: { kind: "agent", name: "the agent" }, kind: "edit",
    action: "notes.write.v1", where: "*", whereLabel: "Anywhere", scope: { kind: "everywhere", label: "Everywhere" }, risk: "medium",
    givenAt: NOW - 5 * DAY, expiresAt: NOW + 20 * DAY, endsWith: "time", revocable: "now", status: "active", ...o,
  });
  const lines = () => hostLedgerLines([
    host({ id: "live1", givenAt: NOW - 9 * DAY }),
    host({ id: "live2", action: "notes.create.v1", givenAt: NOW - 8 * DAY }),
    host({ id: "struck1", action: "notes.move.v1", givenAt: NOW - DAY, status: "revoked", revokedAt: NOW - 60_000 }),
    host({ id: "ended1", action: "notes.share.v1", givenAt: NOW - 2 * DAY, expiresAt: NOW - DAY, status: "ended" }),
    host({ id: "block1", decision: "deny", kind: "delete", action: "notes.delete.v1" }),
    host({ id: "block2", decision: "deny", kind: "delete", action: "notes.purge.v1", status: "revoked", revokedAt: NOW - 60_000 }),
  ], NOW);

  it("counts struck and ended lines apart", () => {
    expect(goneCount(lines())).toEqual({ struck: 2, ended: 1 });
    expect(goneCount([])).toEqual({ struck: 0, ended: 0 });
  });

  it("says nothing more when every match is live, and names one, some or both kinds", () => {
    expect(goneWords(3, {})).toBe("");
    expect(goneWords(3, { struck: 0, ended: 0 })).toBe("");
    expect(goneWords(3, { struck: 1 })).toBe(", 1 of them removed");
    expect(goneWords(3, { ended: 2 })).toBe(", 2 of them ended");
    expect(goneWords(4, { struck: 2, ended: 1 })).toBe(", 2 of them removed and 1 ended");
    expect(goneWords(1, { struck: 1 })).toBe(". It was removed");
    expect(goneWords(1, { ended: 1 })).toBe(". It has ended");
  });

  it("counts a search's matches on screen, struck and ended ones named", () => {
    const yes = viewLines(lines(), "yes", "notes", "expiry", NOW);
    expect(searchMatchText(yes, "yes", " notes ")).toBe("4 permissions match “notes”, 1 of them removed and 1 ended.");
    expect(searchMatchText(viewLines(lines(), "yes", "notes.write", "expiry", NOW), "yes", "notes.write")).toBe("1 permission matches “notes.write”.");
    expect(searchMatchText(viewLines(lines(), "yes", "notes.move", "expiry", NOW), "yes", "notes.move")).toBe("1 permission matches “notes.move”. It was removed.");
    expect(searchMatchText(viewLines(lines(), "blocks", "notes", "expiry", NOW), "blocks", "notes")).toBe("2 rules match “notes”, 1 of them removed.");
    const long = "x".repeat(SAID_QUERY_MAX + 5);
    expect(searchMatchText([], "yes", long)).toBe(`0 permissions match “${"x".repeat(SAID_QUERY_MAX - 1)}…”.`);
  });

  it("puts the struck and ended matches after the live ones in every sort, even when they are newer", () => {
    for (const sort of ["expiry", "newest", "used"] as const) {
      const ids = viewLines(lines(), "yes", "notes", sort, NOW).map((l) => l.id);
      expect(ids.slice(0, 2).sort()).toEqual(["live1", "live2"]);
      expect(ids.slice(2).sort()).toEqual(["ended1", "struck1"]);
    }
    expect(viewLines(lines(), "yes", "notes", "newest", NOW).map((l) => l.id)).toEqual(["live2", "live1", "struck1", "ended1"]);
  });

  it("names them in what the other list holds, and in the status line once it is shown", () => {
    const blocks = must(searchElsewhere(lines(), "yes", "notes.purge", NOW));
    expect(blocks).toEqual({ view: "blocks", count: 1, query: "notes.purge", struck: 1 });
    expect(searchElsewhereText(blocks)).toBe("Nothing under Allowed matches “notes.purge”. 1 rule does. It was removed.");
    expect(searchElsewhereSaid(blocks)).toBe("Showing 1 rule that matches “notes.purge”. It was removed.");
    const yes = must(searchElsewhere(lines().filter((l) => l.decision === "allow"), "blocks", "notes", NOW));
    expect(yes).toEqual({ view: "yes", count: 4, query: "notes", struck: 1, ended: 1 });
    expect(searchElsewhereText(yes)).toBe("Nothing under Blocked matches “notes”. 4 permissions do, 1 of them removed and 1 ended.");
    expect(searchElsewhereSaid(yes)).toBe("Showing 4 permissions that match “notes”, 1 of them removed and 1 ended.");
  });
});

describe("a search reads what a row's Details shows (round two hundred and twenty-six)", () => {
  const host = (o: Partial<HostTrustLine>): HostTrustLine => ({
    id: "x", ref: { store: "rule", id: "x" }, source: "you", decision: "allow", who: { kind: "agent", name: "the agent" }, kind: "edit",
    action: "editor.write.v1", where: "*", whereLabel: "Anywhere", scope: { kind: "everywhere", label: "Everywhere" }, risk: "medium",
    givenAt: NOW - 5 * DAY, expiresAt: NOW + 20 * DAY, endsWith: "time", revocable: "now", status: "active", ...o,
  });
  const lines = () => hostLedgerLines([
    host({ id: "phone1", givenVia: "phone", uses: 3, lastUsedAt: NOW - DAY }),
    host({ id: "pay1", kind: "pay", action: "shop.pay.v1", risk: "high", constraints: { amountMax: { value: 50, currency: "EUR" } } }),
    host({ id: "guest1", source: "guest", who: { kind: "external", id: "ext_cc42", name: "Claude Code" }, action: "notes.create.v1", via: "mcp",
      session: { id: "mcp_s9", startedAt: NOW - 600_000, endsAt: NOW + 3_600_000 } }),
    host({ id: "struck1", givenVia: "phone", action: "sheets.write.v1", status: "revoked", revokedAt: NOW - 60_000 }),
  ], NOW);
  const ids = (q: string, view: "yes" | "blocks" = "yes") => viewLines(lines(), view, q, "expiry", NOW).map((l) => l.id);
  const one = (id: string) => must(lines().find((l) => l.id === id));

  it("finds a line by the place it was given from, its kind, its risk and a payment's cap, in any case", () => {
    expect(ids("phone")).toEqual(["phone1", "struck1"]);
    expect(ids(" FROM YOUR PHONE ")).toEqual(["phone1", "struck1"]);
    expect(ids("pay")).toContain("pay1");
    expect(ids("high")).toEqual(["pay1"]);
    expect(ids("50.00 eur")).toEqual(["pay1"]);
    expect(ids("3 times")).toEqual(["phone1"]);
    expect(ids("over mcp")).toEqual(["guest1"]);
  });

  it("never reads a Details row's label, nor an agent's or a session's id", () => {
    expect(ids("most per payment")).toEqual([]);
    expect(ids("risk")).toEqual([]);
    expect(ids("ext_cc42")).toEqual([]);
    expect(ids("mcp_s9")).toEqual([]);
    const rows = detailSearchRows(one("guest1"), NOW);
    expect(rows.find(([k]) => k === "Agent")?.[1]).toEqual(["Claude Code"]);
    expect(rows.find(([k]) => k === "MCP session")?.[1].join(" ")).not.toContain("mcp_s9");
    expect(rows.find(([k]) => k === "MCP session")?.[1].join(" ")).toContain("started");
    expect(sessionWords(must(one("guest1").session), NOW)).toContain("mcp_s9");
  });

  it("tells a match only in Details from one the row shows", () => {
    expect(matchesOnlyInDetails(one("phone1"), "phone", NOW)).toBe(true);
    expect(matchesOnlyInDetails(one("pay1"), "high", NOW)).toBe(true);
    // The row shows the action in its sentence, and Anywhere on its place chip.
    expect(matchesOnlyInDetails(one("pay1"), "shop", NOW)).toBe(false);
    expect(matchesOnlyInDetails(one("phone1"), "anywhere", NOW)).toBe(false);
    expect(matchesOnlyInDetails(one("phone1"), "northwind", NOW)).toBe(false);
    expect(matchesOnlyInDetails(one("phone1"), "  ", NOW)).toBe(false);
  });

  it("names the Details rows that hold the search", () => {
    expect(detailHits(one("phone1"), "phone", NOW)).toEqual(["Given"]);
    expect(detailHits(one("pay1"), "EUR", NOW)).toEqual(["Most per payment"]);
    expect(detailHits(one("pay1"), "", NOW)).toEqual([]);
  });

  it("says how many matches are open only for their details", () => {
    expect(detailOnlyText(0)).toBe("");
    expect(detailOnlyText(1)).toBe(" 1 matches only in its details, which are open.");
    expect(detailOnlyText(2)).toBe(" 2 match only in their details, which are open.");
  });

  // Round two hundred and twenty-nine: past a handful, a search leaves those Details shut and says how many, with one press to open them.
  it("opens a handful of Details alone, and past that says how many without saying they are open", () => {
    expect(DETAILS_OPEN_MAX).toBe(3);
    expect([0, 1, 3].map(detailsOpenAlone)).toEqual([true, true, true]);
    expect([4, 12].map(detailsOpenAlone)).toEqual([false, false]);
    expect(detailOnlyText(0, false)).toBe("");
    expect(detailOnlyText(1, false)).toBe(" 1 matches only in its details.");
    expect(detailOnlyText(9, false)).toBe(" 9 match only in their details.");
    expect(DETAILS_OPEN_BUTTON).toBe("Open their details");
  });

  it("counts the other list's matches by Details too", () => {
    expect(must(searchElsewhere(lines(), "blocks", "phone", NOW))).toEqual({ view: "yes", count: 2, query: "phone", struck: 1 });
  });
});

describe("the ledger when its first read fails (round two hundred and fifty)", () => {
  const rule = (o: Partial<Rule> = {}): Rule => ({ id: "r1", actorKind: "agent", actionPattern: "notes.*", where: "*", decision: "allow", source: "local", createdAt: NOW - DAY, ...o });

  it("says what the card says, in the words Settings' other failed reads use", () => {
    expect(LOAD_FAILED_TITLE).toBe("Mini cannot load what you've allowed");
    expect(LOAD_FAILED_SAFE).toBe("Your permissions were not changed, and they still apply.");
    expect(LOADED_AFTER_FAILING).toBe("The list loaded. Every permission is shown now.");
    expect(STILL_FAILING).toBe("The list still cannot load.");
  });

  it("counts only what the rules hold, and never says there are no lasting permissions", () => {
    const one = ledgerLines([rule()], [], NOW);
    expect(loadFailedText(one, "yes", NOW)).toBe("Until the list loads, only the 1 permission from your rules is shown.");
    const two = ledgerLines([rule(), rule({ id: "r2", actionPattern: "mail.send.v1" }), rule({ id: "b", decision: "deny", actionPattern: "files.delete.v1" })], [], NOW);
    expect(loadFailedText(two, "yes", NOW)).toBe("Until the list loads, only the 2 permissions from your rules are shown.");
    expect(loadFailedText(two, "blocks", NOW)).toBe("Until the list loads, only the 1 rule from your rules is shown.");
    expect(loadFailedText([], "yes", NOW)).toBe("Until the list loads, only your rules can be read, and they hold no permission.");
    expect(loadFailedText([], "blocks", NOW)).toBe("Until the list loads, only your rules can be read, and they hold no blocked action.");
    expect(loadFailedText([], "yes", NOW)).not.toContain("Nothing yet");
  });
});

describe("the words while a later read of the ledger fails (round two hundred and fifty-three)", () => {
  const at = (ms: number) => (ms === NOW - 60_000 ? "15:32" : "??");
  it("counts the lines shown, says when they were read and that a change since may not show", () => {
    const two = ledgerLines([rule(), rule({ id: "r2", actionPattern: "mail.send.v1" }), rule({ id: "b", decision: "deny", actionPattern: "files.delete.v1" })], [], NOW);
    expect(lateFailedText(two, "yes", NOW - 60_000, NOW, at)).toBe("Until the list loads again, the 2 permissions are shown as Mini last read them at 15:32. A change since then may not show yet.");
    expect(lateFailedText(two, "blocks", NOW - 60_000, NOW, at)).toBe("Until the list loads again, the 1 rule is shown as Mini last read it at 15:32. A change since then may not show yet.");
  });

  it("leaves the time out when it is not known, and never says the ledger is empty now", () => {
    const one = ledgerLines([rule()], [], NOW);
    expect(lateFailedText(one, "yes", undefined, NOW, at)).toBe("Until the list loads again, the 1 permission is shown as Mini last read it. A change since then may not show yet.");
    expect(lateFailedText([], "yes", NOW - 60_000, NOW, at)).toBe("Until the list loads again, it is shown as Mini last read it at 15:32, when it held no permission. A change since then may not show yet.");
    expect(lateFailedText([], "blocks", undefined, NOW, at)).toBe("Until the list loads again, it is shown as Mini last read it, when it held no blocked action. A change since then may not show yet.");
    expect(lateFailedText([], "yes", undefined, NOW, at)).not.toContain("Nothing yet");
  });

  it("says the ledger loaded again in its own words", () => {
    expect(LOADED_AGAIN).toBe("The list loaded again. Every permission is up to date now.");
    expect(LOADED_AGAIN).not.toBe(LOADED_AFTER_FAILING);
  });
});
