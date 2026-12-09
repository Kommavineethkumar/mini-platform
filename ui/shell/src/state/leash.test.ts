// Earned leash (TRUST-SPEC.md 6.12, step 9b's pure half): maxLeash from the 5.4 matrix, the proposal table, streak resets,
// and the invariants (send and delete never pass 2, pay and install never propose, high risk never earns a lasting yes).
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import type { Risk } from "@mini/types";
import {
  NOT_NOW_CAP_MS, acceptLeash, declineLeash, earnedLeashMs, historyFor, leashCounters, leashKey, leashLevelAt,
  leashProposal, maxLeash, mayShowLeashProposal, rewindLeash, rewindTouches,
  type LeashHistoryEntry, type LeashLevel, type LeashSubject,
} from "./leash";
import { EXPIRY_CHOICES, expiryFor, type ActionKind } from "./trustModel";

const DAY = 86_400_000;
const NOW = Date.UTC(2026, 11, 4, 12);
const RISKS: Risk[] = ["low", "medium", "high"];
const KINDS: ActionKind[] = ["send", "pay", "delete", "edit", "run", "site", "share", "install", "guest", "credential", "connect", "update", "other"];
const fmt = (ms: number) => new Date(ms).toISOString().slice(0, 10);

const line = (o: Partial<LeashSubject> = {}): LeashSubject => ({
  kind: "edit", risk: "low", source: "you", status: "active", level: 1, who: "the agent", whereLabel: "Notes", endsAt: null, ...o,
});
/** n clean uses, one a day, ending the day before NOW. */
const uses = (n: number, start = NOW - n * DAY, extra: Partial<LeashHistoryEntry> = {}): LeashHistoryEntry[] =>
  Array.from({ length: n }, (_, i) => ({ at: start + i * DAY, event: "used" as const, ...extra }));
const propose = (l: LeashSubject, h: LeashHistoryEntry[], opts = {}) => leashProposal(l, h, undefined, NOW, { formatDay: fmt, ...opts });

describe("maxLeash (6.12: 3 with A in the cell, 2 with T or T· and no A, 1 otherwise; high is always 1)", () => {
  it("equals the table, cell by cell", () => {
    const table: Record<ActionKind, [LeashLevel, LeashLevel, LeashLevel]> = {
      // low, medium, high. A risk the kind cannot have is raised to the next it can (send is never low; pay is always high).
      send: [2, 2, 1], pay: [1, 1, 1], delete: [2, 2, 1],
      edit: [3, 3, 1], run: [3, 2, 1], site: [3, 2, 1],
      share: [2, 2, 1], install: [1, 1, 1], guest: [3, 3, 1],
      credential: [2, 2, 1], connect: [1, 1, 1], update: [1, 1, 1], other: [1, 1, 1],
    };
    for (const k of KINDS) expect(RISKS.map((r) => maxLeash(k, r)), k).toEqual(table[k]);
  });

  it("never lets send or delete pass 2, and gives pay, install and anything high 1", () => {
    for (const r of RISKS) {
      expect(maxLeash("send", r)).toBeLessThanOrEqual(2);
      expect(maxLeash("delete", r)).toBeLessThanOrEqual(2);
      expect(maxLeash("pay", r)).toBe(1);
      expect(maxLeash("install", r)).toBe(1);
    }
    for (const k of KINDS) expect(maxLeash(k, "high")).toBe(1);
  });
});

describe("the proposal table (6.12 Tests)", () => {
  // [kind, risk, current level, clean streak, proposed level or null]
  const rows: [ActionKind, Risk, LeashLevel, number, 2 | 3 | null][] = [
    ["edit", "low", 1, 2, null],
    ["edit", "low", 1, 3, 2],
    ["edit", "low", 1, 9, 2], // one step at a time
    ["edit", "low", 2, 7, null],
    ["edit", "low", 2, 8, 3],
    ["edit", "medium", 2, 8, 3],
    ["run", "low", 2, 8, 3],
    ["run", "medium", 1, 3, 2],
    ["run", "medium", 2, 20, null], // T· and no A: stops at 2
    ["site", "low", 2, 8, 3],
    ["site", "medium", 2, 8, null],
    ["guest", "medium", 2, 8, 3],
    ["send", "medium", 1, 3, 2],
    ["send", "medium", 2, 50, null],
    ["delete", "medium", 1, 3, 2],
    ["delete", "medium", 2, 50, null],
    ["share", "medium", 1, 3, 2],
    ["share", "medium", 2, 50, null],
    ["pay", "high", 1, 50, null],
    ["pay", "low", 1, 50, null],
    ["install", "medium", 1, 50, null],
    ["install", "high", 1, 50, null],
    ["edit", "high", 1, 50, null],
    ["send", "high", 1, 50, null],
    ["credential", "high", 1, 50, null],
    ["connect", "low", 1, 50, null],
    ["update", "low", 1, 50, null],
    ["other", "low", 1, 50, null],
  ];
  it.each(rows)("%s at %s risk, level %i, streak %i proposes %s", (kind, risk, level, streak, to) => {
    const endsAt = level > 1 ? NOW + 10 * DAY : null;
    const p = propose(line({ kind, risk, level, endsAt }), uses(streak));
    expect(p?.to ?? null).toBe(to);
  });

  it("never proposes past the ceiling it is given, nor past the matrix when given a higher one", () => {
    expect(leashProposal(line({ level: 1 }), uses(9), 1, NOW)).toBeNull();
    expect(leashProposal(line({ kind: "send", risk: "medium", level: 2, endsAt: NOW + DAY }), uses(50), 3, NOW)).toBeNull();
  });

  it("gives no proposal for a harness, org or app line, and at most level 2 for guest and task lines", () => {
    for (const source of ["harness", "org", "app"] as const) expect(propose(line({ source }), uses(9))).toBeNull();
    for (const source of ["guest", "task"] as const) {
      expect(propose(line({ source }), uses(3))?.to).toBe(2);
      expect(propose(line({ source, level: 2, endsAt: NOW + DAY }), uses(20))).toBeNull();
    }
  });

  it("is blocked by an org ceiling, and on an overridden, revoked or ended line", () => {
    expect(propose(line(), uses(3), { orgCeiling: true })).toBeNull();
    for (const status of ["overridden", "revoked", "ended"] as const) expect(propose(line({ status }), uses(3))).toBeNull();
  });

  it("does not count a use from a guard-flagged run, and blocks while the last use was one", () => {
    const flagged: LeashHistoryEntry = { at: NOW - DAY / 2, event: "used", flaggedRun: true, runId: "run_x" };
    expect(leashCounters([...uses(3), flagged]).cleanStreak).toBe(3);
    expect(propose(line(), [...uses(3), flagged])).toBeNull();
    // A clean use after it lifts the block; the flagged one still does not count.
    const h = [...uses(3, NOW - 5 * DAY), flagged, { at: NOW - 1, event: "used" as const }];
    expect(propose(line(), h)?.to).toBe(2);
    expect(leashCounters(h).cleanStreak).toBe(4);
  });

  it("an expired widened line asks again, so the next proposal is level 2 from the record", () => {
    expect(leashLevelAt(3, NOW - 1, NOW)).toBe(1);
    expect(leashLevelAt(2, NOW + 1, NOW)).toBe(2);
    expect(leashLevelAt(2, null, NOW)).toBe(1); // a widened line with no end is not trusted as widened
    const p = propose(line({ level: 3, endsAt: NOW - DAY, status: "expired" }), uses(12));
    expect(p?.from).toBe(1);
    expect(p?.to).toBe(2);
  });
});

describe("the streak (per kind and place)", () => {
  const reset = (event: LeashHistoryEntry["event"]) => [...uses(5, NOW - 10 * DAY), { at: NOW - 4 * DAY, event }, ...uses(2, NOW - 3 * DAY)];

  it("resets on a rewind, a denial, an error the person reported, and a strike", () => {
    for (const e of ["rewound", "denied", "reported", "struck"] as const) {
      expect(leashCounters(reset(e)).cleanStreak, e).toBe(2);
      expect(propose(line(), reset(e)), e).toBeNull();
    }
  });

  it("does not reset on accept, a proposal, expiry or Not now", () => {
    for (const e of ["widened", "proposed", "expired", "declined"] as const) expect(leashCounters(reset(e)).cleanStreak, e).toBe(7);
  });

  it("counts a forgiven rewind as clean, and the because sentence says so", () => {
    const rewindAt = NOW - 4 * DAY;
    const h: LeashHistoryEntry[] = [...uses(2, NOW - 10 * DAY), { at: rewindAt, event: "rewound" }, { at: NOW - 3.5 * DAY, event: "forgiven", of: rewindAt }, ...uses(1, NOW - 3 * DAY)];
    const c = leashCounters(h);
    expect(c.cleanStreak).toBe(3);
    expect(c.rewinds).toBe(0);
    expect(c.forgiven).toBe(1);
    expect(c.coolUntilClean).toBe(0); // forgiven, so it does not cool Mini down either
    const more = [...h, ...uses(2, NOW - 2 * DAY)];
    expect(propose(line(), more)?.because).toContain("one rewind you forgave");
  });

  it("waits for 3 clean uses after Not now before proposing again", () => {
    const h = [...uses(3, NOW - 10 * DAY), { at: NOW - 6 * DAY, event: "declined" as const }];
    expect(leashCounters(h).coolUntilClean).toBe(3);
    expect(propose(line(), h)).toBeNull();
    expect(propose(line(), [...h, ...uses(2, NOW - 5 * DAY)])).toBeNull();
    expect(propose(line(), [...h, ...uses(3, NOW - 5 * DAY)])?.to).toBe(2);
  });

  it("keeps one streak per kind and place", () => {
    const notes = leashKey("edit", "Notes");
    const files = leashKey("edit", "Files");
    const all: LeashHistoryEntry[] = [
      ...uses(3, NOW - 9 * DAY, { key: notes }),
      { at: NOW - 5 * DAY, event: "rewound", key: files },
      ...uses(1, NOW - 4 * DAY, { key: files }),
    ];
    expect(leashCounters(historyFor(all, "edit", "Notes")).cleanStreak).toBe(3);
    expect(leashCounters(historyFor(all, "edit", "Files")).cleanStreak).toBe(1);
    expect(leashCounters(historyFor(all, "run", "Notes")).uses).toBe(0);
  });
});

describe("the proposal's words", () => {
  it("names the place, the level and the counters, with no question mark and no Always", () => {
    const p = propose(line(), uses(3))!;
    expect(p.title).toBe("Let the agent edit files in Notes, asking once per task");
    expect(p.because).toBe(`Because the last 3 runs went clean: 3 uses since ${fmt(NOW - 3 * DAY)}, no rewinds. Nothing widens until you accept, and it ends on its own.`);
    expect(p.what).toEqual({ text: "Widen to asks once per task", sub: "From asks every time" });
    expect(p.where.text).toBe("Notes");
    expect(p.cost.text).toBe("Nothing");
    expect(p.undo.text).toBe(`Ends ${fmt(NOW + 30 * DAY)}`);
    expect(p.acceptLabel).toBe("Widen for 30 days");
    expect(`${p.title} ${p.acceptLabel}`).not.toMatch(/\?|Always/);
  });

  it("says runs without asking for level 3, and the because numbers equal the counters", () => {
    const p = propose(line({ level: 2, endsAt: NOW + 20 * DAY, whereLabel: "~/Projects/mini-docs" }), uses(9))!;
    expect(p.title).toBe("Let the agent edit files in ~/Projects/mini-docs without asking");
    expect(p.because).toContain(`the last ${p.counters.cleanStreak} runs went clean: ${p.counters.cleanStreak} uses`);
  });
});

describe("end dates reuse the card's expiry rules", () => {
  it("an earned widening is the medium-risk longest (30 days), never the 90-day low default, and none at high", () => {
    expect(earnedLeashMs("low")).toBe(expiryFor("medium")!.maxMs);
    expect(earnedLeashMs("medium")).toBe(expiryFor("medium")!.maxMs);
    expect(earnedLeashMs("low")).toBe(30 * DAY);
    expect(earnedLeashMs("high")).toBeUndefined();
  });

  it("accept never sets an end beyond 30 days and writes the widened sentence", () => {
    const p = propose(line(), uses(3))!;
    const a = acceptLeash(p, "low", NOW, fmt)!;
    expect(a.state).toEqual({ level: 2, since: NOW, endsAt: NOW + 30 * DAY });
    expect(a.state.endsAt! - NOW).toBeLessThanOrEqual(30 * DAY);
    expect(a.event).toBe("widened");
    expect(a.because).toBe(`You widened this to asks once per task on ${fmt(NOW)}. It ends ${fmt(NOW + 30 * DAY)}.`);
  });

  it("Not now shortens a widened line to at most 7 days, and leaves a short one alone", () => {
    expect(EXPIRY_CHOICES).toContain(NOT_NOW_CAP_MS);
    const long = declineLeash({ level: 2, since: NOW - DAY, endsAt: NOW + 29 * DAY }, NOW, fmt);
    expect(long.state.endsAt).toBe(NOW + 7 * DAY);
    expect(long.state.level).toBe(2);
    expect(long.because).toBe(`Because you said not now, this ends ${fmt(NOW + 7 * DAY)} (was ${fmt(NOW + 29 * DAY)}).`);
    const short = declineLeash({ level: 2, since: NOW - DAY, endsAt: NOW + 2 * DAY }, NOW, fmt);
    expect(short.state.endsAt).toBe(NOW + 2 * DAY);
    const none = declineLeash({ level: 1, since: null, endsAt: null }, NOW, fmt);
    expect(none.state.endsAt).toBeNull();
    expect(none.because).toBe("Because you said not now, Mini won't propose again until 3 more clean uses.");
  });

  it("a rewind of a step the line approved goes back to asking every time; a once-yes touches no line", () => {
    const r = rewindLeash(NOW, fmt);
    expect(r.state).toEqual({ level: 1, since: null, endsAt: null });
    expect(r.because).toBe(`Because you rewound it on ${fmt(NOW)}, it asks every time again.`);
    expect(rewindTouches("rule:r1", "rule:r1")).toBe(true);
    expect(rewindTouches("once", "rule:r1")).toBe(false);
    expect(rewindTouches(undefined, "rule:r1")).toBe(false);
  });
});

describe("where a proposal may show (rule 7)", () => {
  it("only the main window, the ledger and the Requests page", () => {
    expect(["main", "ledger", "requests"].every((s) => mayShowLeashProposal(s as never))).toBe(true);
    for (const s of ["island", "menubar", "phone", "lock", "portal", "run"] as const) expect(mayShowLeashProposal(s)).toBe(false);
  });
});

describe("the shared cases (sdk/js/contract/leash-proposal.cases.json), which the host's leash.rs runs too", () => {
  interface Case { name: string; line: LeashSubject; history: LeashHistoryEntry[]; ceiling?: LeashLevel; orgCeiling?: boolean; counters: unknown; expect: unknown }
  const doc = JSON.parse(readFileSync(new URL("../../../../sdk/js/contract/leash-proposal.cases.json", import.meta.url), "utf8")) as {
    now: number;
    maxLeash: { kind: ActionKind; risk: Risk; max: LeashLevel }[];
    cases: Case[];
  };
  const iso = (ms: number) => new Date(ms).toISOString().slice(0, 10);

  it("maxLeash equals every kind and risk", () => {
    expect(doc.maxLeash).toHaveLength(KINDS.length * RISKS.length);
    for (const m of doc.maxLeash) expect(maxLeash(m.kind, m.risk), `${m.kind} ${m.risk}`).toBe(m.max);
  });

  it.each(doc.cases.map((c) => [c.name, c] as const))("%s", (_name, c) => {
    expect(leashCounters(c.history)).toEqual(c.counters);
    const p = leashProposal(c.line, c.history, c.ceiling, doc.now, { formatDay: iso, orgCeiling: c.orgCeiling });
    expect(p ? JSON.parse(JSON.stringify(p)) : null).toEqual(c.expect);
  });
});
