// Earned leash in the ledger (TRUST-SPEC.md 6.12, step 9c "Tests assert"): a proposal is shown only as the host sends it and only
// within the rules (one level, never past the line's ceiling, never ending more than 30 days on, never an Always); its because
// sentence is made from its counters; a widened ask line is a yes; a shortened line stays a yes for a while and is announced;
// a widened line is never renewed by the sheet; proposals are never shown on the island, menu bar or phone.
import { describe, expect, it } from "vitest";
import type { TrustLine as HostTrustLine, LeashMeta, LeashMetaProposal } from "@mini/types";
import { leashBecause, leashProposal, leashVia, mayShowLeashProposal, type LeashHistoryEntry, type LeashSurface } from "../../state/leash";
import { lineFromHost } from "../../state/trustModel";
import {
  LEASH_ACCEPT_LABEL, endText, endTone, isEarnedLine, isYesLine, leashDrops, leashRefusal, leashRow, notNowMessage, proposalCount, proposalFor,
  proposalsFor, canRenew, forgiveRefusal, forgivenMessage, rewindTicks, showsLeash, tickLabel, viewLines, wasShortened, widenedMessage,
} from "./trustLogic";

const DAY = 86_400_000;
const NOW = Date.UTC(2026, 11, 9, 12);
const fmt = (ms: number) => new Date(ms).toISOString().slice(0, 10);

const meta = (o: Partial<LeashMeta> = {}): LeashMeta => ({ level: 1, since: NOW - 30 * DAY, endsAt: null, uses: 3, rewinds: 0, forgiven: 0, cleanStreak: 3, max: 3, ...o });

/** A proposal as the host builds it: the twin of the shell's `leashProposal`, run on `n` clean uses. */
function hostProposal(level: 1 | 2, n: number): LeashMetaProposal {
  const history: LeashHistoryEntry[] = Array.from({ length: n }, (_, i) => ({ at: NOW - (n - i) * DAY, event: "used" }));
  const p = leashProposal({ kind: "edit", risk: "low", source: "you", status: "active", level, who: "the agent", whereLabel: "~/Projects/mini-docs", endsAt: level > 1 ? NOW + 10 * DAY : null },
    history, undefined, NOW, { formatDay: fmt })!;
  return { ...p, from: p.from as 1 | 2 };
}

const host = (o: Partial<HostTrustLine> = {}): HostTrustLine => ({
  id: "rule:r1", ref: { store: "rule", id: "r1" }, source: "you", decision: "ask", who: { kind: "agent", name: "the agent" }, kind: "edit",
  action: "editor.write.v1", where: "~/Projects/mini-docs", whereLabel: "~/Projects/mini-docs", scope: { kind: "everywhere", label: "Everywhere" },
  risk: "low", givenAt: NOW - 30 * DAY, expiresAt: null, revocable: "now", status: "active", ...o,
});
const line = (o: Partial<HostTrustLine> = {}) => lineFromHost(host(o), NOW);

describe("the proposal on a line", () => {
  it("is shown as the host sends it, with Widen for 30 days and never an Always", () => {
    const p = proposalFor(line({ leash: meta({ proposal: hostProposal(1, 3) }) }), NOW, fmt)!;
    expect(p.to).toBe(2);
    expect(p.acceptLabel).toBe("Widen for 30 days");
    expect(LEASH_ACCEPT_LABEL).toBe("Widen for 30 days");
    expect(JSON.stringify(p)).not.toMatch(/Always/);
    expect(p.undo).toEqual({ text: `Ends ${fmt(NOW + 30 * DAY)}`, sub: "30 days. A rewind shortens it at once." });
    expect([p.what.text, p.where.text, p.cost.text]).toEqual(["Widen to asks once per task", "~/Projects/mini-docs", "Nothing"]);
  });

  it("never offers a button that widens beyond 30 days, even when the host's words say so", () => {
    const p = hostProposal(1, 3);
    const long = line({ leash: meta({ proposal: { ...p, endsAt: NOW + 31 * DAY } }) });
    expect(proposalFor(long, NOW)).toBeUndefined();
    const wordy = line({ leash: meta({ proposal: { ...p, acceptLabel: "Always allow" } }) });
    expect(proposalFor(wordy, NOW)?.acceptLabel).toBe("Widen for 30 days");
  });

  it("refuses a proposal past the line's ceiling, one that skips a level, or one from another level", () => {
    expect(proposalFor(line({ leash: meta({ max: 1, proposal: hostProposal(1, 3) }) }), NOW)).toBeUndefined();
    expect(proposalFor(line({ leash: meta({ proposal: { ...hostProposal(1, 3), to: 3 } }) }), NOW)).toBeUndefined();
    expect(proposalFor(line({ leash: meta({ level: 2, proposal: hostProposal(1, 3) }) }), NOW)).toBeUndefined();
  });

  it("is not shown on an org line or a struck line, or with no proposal", () => {
    expect(proposalFor(line({ leash: meta({ proposal: hostProposal(1, 3) }), locked: { orgId: "o1" }, source: "org" }), NOW)).toBeUndefined();
    expect(proposalFor(line({ leash: meta({ proposal: hostProposal(1, 3) }), status: "revoked", revokedAt: NOW - DAY }), NOW)).toBeUndefined();
    expect(proposalFor(line({ leash: meta() }), NOW)).toBeUndefined();
    expect(proposalFor(line(), NOW)).toBeUndefined();
  });

  it("says because from the counters, so the words and the numbers cannot disagree", () => {
    const p = hostProposal(2, 9);
    const lied = { ...p, because: "Because the last 40 runs went clean." };
    const shown = proposalFor(line({ expiresAt: NOW + 10 * DAY, leash: meta({ level: 2, endsAt: NOW + 10 * DAY, proposal: lied }) }), NOW, fmt)!;
    expect(shown.because).toBe(leashBecause(p.counters, fmt));
    expect(shown.because).toContain(`last ${p.counters.cleanStreak} runs`);
    expect(shown.because).toContain(`${p.counters.cleanStreak} uses since ${fmt(p.counters.streakSince!)}`);
    expect(shown.because).toBe(p.because);
  });

  it("lists every line's proposal, oldest offer first, under a count", () => {
    const a = line({ id: "rule:a", leash: meta({ proposal: { ...hostProposal(1, 3), offeredAt: NOW - 2 * DAY } }) });
    const b = line({ id: "rule:b", leash: meta({ proposal: { ...hostProposal(1, 3), offeredAt: NOW - 5 * DAY } }) });
    expect(proposalsFor([a, line({ id: "rule:c" }), b], NOW).map((x) => x.line.id)).toEqual(["rule:b", "rule:a"]);
    expect(proposalCount(1)).toBe("1 proposal");
    expect(proposalCount(2)).toBe("2 proposals");
  });

  it("announces an answer in plain words", () => {
    const p = proposalFor(line({ leash: meta({ proposal: hostProposal(1, 3) }) }), NOW, fmt)!;
    expect(widenedMessage(p, { leash: meta({ level: 2, endsAt: NOW + 30 * DAY }) }, fmt))
      .toBe(`Widened: ${p.title}. It ends ${fmt(NOW + 30 * DAY)}, and a rewind shortens it at once.`);
    expect(notNowMessage(p, { leash: meta({ because: "Because you said not now, this ends 16 December (was 8 January)." }) }))
      .toBe(`Not now: ${p.title}. Because you said not now, this ends 16 December (was 8 January).`);
    expect(notNowMessage(p, undefined)).toContain("3 more clean uses");
  });

  it("says each refusal in plain words, and reads the lines again when the proposal moved", () => {
    const err = (reason: string) => ({ detail: { reason } });
    expect(leashRefusal(err("proposal_changed"))).toEqual({ text: "This proposal changed. Look at it again before you answer.", reload: true });
    expect(leashRefusal(err("no_proposal"))?.reload).toBe(true);
    expect(leashRefusal(err("surface_not_allowed"))).toEqual({ text: "Answer this in Mini's main window or in Settings.", reload: false });
    expect(leashRefusal(new Error("x"))).toBeUndefined();
  });
});

describe("the ledger row", () => {
  const widened2 = () => line({ expiresAt: NOW + 25 * DAY, leash: meta({ level: 2, since: NOW - 5 * DAY, endsAt: NOW + 25 * DAY, because: "You widened this to asks once per task on 4 December. It ends 3 January." }) });

  it("shows the level, the end and the because sentence of a line the leash touched", () => {
    expect(leashRow(widened2(), NOW, fmt)).toEqual({ level: 2, label: "Asks once per task", ends: `Ends ${fmt(NOW + 25 * DAY)}`, because: "You widened this to asks once per task on 4 December. It ends 3 January." });
    expect(endText(widened2(), NOW)).toContain("(25 days)");
  });

  it("leaves a plain yes as it was: every allow line is level 3, and the leash never touched it", () => {
    const plain = line({ decision: "allow", expiresAt: NOW + 60 * DAY, leash: meta({ level: 3, endsAt: NOW + 60 * DAY }) });
    expect(showsLeash(plain)).toBe(false);
    expect(leashRow(plain, NOW)).toBeUndefined();
    expect(isEarnedLine(plain)).toBe(false);
  });

  it("counts a widened ask line as a yes, and a plain ask line as a block", () => {
    const ask = line({ leash: meta() });
    expect(isYesLine(widened2(), NOW)).toBe(true);
    expect(isYesLine(ask, NOW)).toBe(false);
    expect(viewLines([widened2(), ask], "yes", "", "expiry", NOW).map((l) => l.leash?.level)).toEqual([2]);
    expect(viewLines([widened2(), ask], "blocks", "", "expiry", NOW).map((l) => l.leash?.level)).toEqual([1]);
  });

  it("keeps a line a rewind took back to asking among the yeses for 30 days, saying it asks every time", () => {
    const back = line({ leash: meta({ level: 1, since: NOW - DAY, because: "Because you rewound it on 8 December, it asks every time again." }) });
    expect(wasShortened(back, NOW)).toBe(true);
    expect(isYesLine(back, NOW)).toBe(true);
    expect(isYesLine(back, NOW + 31 * DAY)).toBe(false);
    expect(endText(back, NOW)).toBe("Asks every time");
    expect(endTone(back)).toBe("active");
    expect(leashRow(back, NOW)).toMatchObject({ level: 1, label: "Asks every time", because: "Because you rewound it on 8 December, it asks every time again." });
  });

  it("announces a line whose level went down, with the host's because sentence", () => {
    const before = [line({ decision: "allow", expiresAt: NOW + 20 * DAY, leash: meta({ level: 3, endsAt: NOW + 20 * DAY, because: "You widened this." }) })];
    const after = [line({ leash: meta({ level: 1, since: NOW, because: "Because you rewound it on 9 December, it asks every time again." }) })];
    expect(leashDrops(before, after)).toEqual([`Shortened: ${after[0].sentence}. Because you rewound it on 9 December, it asks every time again.`]);
    expect(leashDrops(after, before)).toEqual([]);
    expect(leashDrops([], after)).toEqual([]);
  });

  it("never renews a widened line with the sheet: only a new proposal can", () => {
    const earned = line({ decision: "allow", status: "expiring", expiresAt: NOW + 2 * DAY, leash: meta({ level: 3, endsAt: NOW + 2 * DAY, because: "You widened this to runs without asking on 10 November. It ends 11 December." }) });
    expect(isEarnedLine(earned)).toBe(true);
    expect(canRenew(earned, NOW)).toBe(false);
    const plain = line({ decision: "allow", status: "expiring", expiresAt: NOW + 2 * DAY });
    expect(canRenew(plain, NOW)).toBe(true);
  });
});

describe("rewind ticks and forgive (TRUST-HOST.md Part 6)", () => {
  it("shows each rewind the host lists, oldest first, and none on a struck or org line", () => {
    const ticks = [{ at: NOW - DAY, forgiven: false, run: "run_2" }, { at: NOW - 3 * DAY, forgiven: true }];
    const l = line({ decision: "allow", leash: meta({ level: 3, ticks }) });
    expect(rewindTicks(l).map((t) => t.at)).toEqual([NOW - 3 * DAY, NOW - DAY]);
    expect(tickLabel(rewindTicks(l)[0], fmt)).toBe(`Rewind on ${fmt(NOW - 3 * DAY)}, forgiven`);
    expect(tickLabel(rewindTicks(l)[1], fmt)).toBe(`Forgive the rewind on ${fmt(NOW - DAY)}`);
    expect(rewindTicks(line({ decision: "allow", status: "revoked", revokedAt: NOW - DAY, leash: meta({ level: 3, ticks }) }))).toEqual([]);
    expect(rewindTicks(line({ decision: "allow", leash: meta({ level: 3 }) }))).toEqual([]);
  });
  it("says a forgiven rewind counts as clean and widens nothing by itself", () => {
    const l = line({ decision: "allow", leash: meta({ level: 3 }) });
    expect(forgivenMessage(l, { at: NOW - DAY, forgiven: false }, fmt)).toBe(`Forgiven: the rewind on ${fmt(NOW - DAY)} for ${l.sentence}. It counts as a clean use. Nothing widens unless you accept a proposal.`);
    const refused = (reason: string) => Object.assign(new Error("x"), { detail: { reason } });
    expect(forgiveRefusal(refused("no_rewind"))).toEqual({ text: "That rewind is already forgiven, or it is no longer counted.", reload: true });
    expect(forgiveRefusal(refused("surface_not_allowed"))?.reload).toBe(false);
    expect(forgiveRefusal(new Error("x"))).toBeUndefined();
  });
});

describe("where a proposal may show", () => {
  it("only in the main window, the ledger and the Requests page", () => {
    const never: LeashSurface[] = ["island", "menubar", "phone", "lock", "portal", "run"];
    for (const s of never) { expect(mayShowLeashProposal(s)).toBe(false); expect(leashVia(s)).toBeUndefined(); }
    expect((["main", "ledger", "requests"] as LeashSurface[]).map(leashVia)).toEqual(["main", "ledger", "requests"]);
  });
});
