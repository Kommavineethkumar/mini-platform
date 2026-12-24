// The draft-rule tray's model: the rule's shape and checks, the teams a rule can be dropped on, the evaluator the tray
// ships with (unavailable, no call), what an evaluator's answer must look like to be shown, and counts-only dots.
import { describe, expect, it } from "vitest";
import { buildFloor } from "./floor";
import {
  MISSING, NOTHING_SAVED, acceptDryRun, countsPhrase, dotsOf, dropTargets, dryRunSentence, newTrayRule, portalTeamDryRun, roomDryRunLabel, ruleOf,
  shownCount, trayRuleName, trayRuleWrong, trayRuleShort, type TeamDryRun,
} from "./floorDryRun";
import { DEFAULT_RULE } from "./policy";

const team = { id: "ws_platform", name: "Platform" };
const rule = ruleOf(newTrayRule("r1", { action: "terminal.run git push", decision: "blocked" }));
const counted = (over: Partial<Extract<TeamDryRun, { kind: "counted" }>> = {}): TeamDryRun => ({
  kind: "counted", team, rule, windowDays: 30, counts: { allowed: 12, asked: 2, refused: 4 }, lines: [{ action: "terminal.run git push", counts: { allowed: 0, asked: 2, refused: 4 } }], ...over,
});

describe("a tray rule", () => {
  it("has the Policies rule editor's shape and defaults, plus an id", () => {
    const r = newTrayRule("r7");
    expect(r).toEqual({ ...DEFAULT_RULE, id: "r7" });
    expect(ruleOf(r)).toEqual(DEFAULT_RULE);
    expect(Object.keys(ruleOf(r)).sort()).toEqual(["action", "appliesTo", "decision", "routeTo", "slaMinutes"]);
  });

  it("is checked with the Policies editor's own rules", () => {
    expect(trayRuleWrong(newTrayRule("r1"))?.problem).toBe("Every rule needs an action, for example terminal.run git push.");
    expect(trayRuleWrong(newTrayRule("r1", { action: "email.send", decision: "admin", slaMinutes: 0 }))?.problem).toBe("The time to answer must be between 1 minute and 7 days.");
    expect(trayRuleWrong(newTrayRule("r1", { action: "email.send", decision: "admin", slaMinutes: 30 }))).toBeUndefined();
    expect(trayRuleWrong(newTrayRule("r1", { action: "email.send", decision: "blocked", slaMinutes: Number.NaN }))).toBeUndefined();
  });

  it("reads as a sentence and in a few words; spaces are trimmed and an empty Applies to means everyone", () => {
    const r = newTrayRule("r1", { action: "  email.send ", appliesTo: " ", decision: "admin", routeTo: "admins" });
    expect(ruleOf(r)).toMatchObject({ action: "email.send", appliesTo: "Everyone" });
    expect(trayRuleShort(r)).toBe("email.send: Admin approves (admins)");
    expect(trayRuleName(r)).toBe("When an agent wants to “email.send”, an admin must approve it first.");
    expect(trayRuleName(newTrayRule("r2"))).toBe("A rule with no action yet");
    expect(trayRuleShort(newTrayRule("r2", { decision: "blocked" }))).toBe("No action yet: Blocked");
  });
});

describe("teams to drop on", () => {
  it("are the plan's rooms without the lobby, by name", () => {
    const floor = buildFloor({
      role: "admin", meId: "u1",
      workspaces: [{ id: "ws_platform", name: "Platform" }, { id: "ws_design", name: "Design" }],
      people: [{ userId: "u9", name: "Lone", teams: [] } as never],
    });
    expect(floor.rooms.some((r) => r.lobby)).toBe(true);
    expect(dropTargets(floor)).toEqual([{ id: "ws_design", name: "Design" }, { id: "ws_platform", name: "Platform" }]);
  });
});

describe("the evaluator the tray ships with", () => {
  it("answers unavailable for that team and rule, with what is missing, and says nothing was saved", async () => {
    const out = await portalTeamDryRun(newTrayRule("r1", { action: " email.send " }), team);
    expect(out.kind).toBe("unavailable");
    expect(out.team).toEqual(team);
    expect(out.rule.action).toBe("email.send");
    if (out.kind === "unavailable") expect(out.missing).toEqual(MISSING);
    expect(MISSING.join(" ")).toContain("saved draft");
    expect(MISSING.join(" ")).toContain("not the past");
    expect(dryRunSentence(out)).toBe("“email.send: Admin approves (approvers)” could not be dry-run against Platform's past yet.");
    expect(NOTHING_SAVED).toBe("Dry run only: the rule was not saved, published or applied, and nobody was told.");
  });
});

describe("an evaluator's answer", () => {
  it("is kept only for the team it was asked about, with whole counts and a window", () => {
    expect(acceptDryRun(counted(), team)).not.toBeNull();
    expect(acceptDryRun(counted(), { id: "ws_design", name: "Design" })).toBeNull();
    expect(acceptDryRun(counted({ counts: { allowed: 1.5, asked: 0, refused: 0 } }), team)).toBeNull();
    expect(acceptDryRun(counted({ counts: { allowed: -1, asked: 0, refused: 0 } }), team)).toBeNull();
    expect(acceptDryRun(counted({ windowDays: 0 }), team)).toBeNull();
    expect(acceptDryRun(counted({ lines: [{ action: "x", counts: { allowed: 0, asked: Number.NaN, refused: 0 } }] }), team)).toBeNull();
    expect(acceptDryRun(null, team)).toBeNull();
    expect(acceptDryRun({ kind: "unavailable", team, rule, missing: ["x"] }, team)).not.toBeNull();
    expect(acceptDryRun({ kind: "unavailable", team, rule } as never, team)).toBeNull();
  });
});

describe("counts only", () => {
  it("a count under 3 reads fewer than 3, so it cannot point at one person", () => {
    expect([0, 1, 2, 3, 40].map(shownCount)).toEqual(["0", "fewer than 3", "fewer than 3", "3", "40"]);
    expect(countsPhrase({ allowed: 12, asked: 2, refused: 0 })).toBe("allowed 12, held fewer than 3 to ask someone and refused 0");
  });

  it("dots are a share of the team's results per outcome, at least one when not zero, never one per event", () => {
    expect(dotsOf({ allowed: 12, asked: 2, refused: 4 }).map((d) => [d.key, d.dots, d.shown])).toEqual([["allowed", 8], ["asked", 1], ["refused", 3]].map(([k, n], i) => [k, n, ["12", "fewer than 3", "4"][i]]));
    expect(dotsOf({ allowed: 0, asked: 0, refused: 0 }).map((d) => d.dots)).toEqual([0, 0, 0]);
    expect(dotsOf({ allowed: 1000, asked: 1, refused: 0 }).map((d) => d.dots)).toEqual([12, 1, 0]);
    expect(dotsOf({ allowed: 5000, asked: 0, refused: 0 }, 6)[0].dots).toBe(6);
  });

  it("the result and the room say the counts in words", () => {
    expect(dryRunSentence(counted())).toBe("Over the last 30 days in Platform, “terminal.run git push: Blocked” would have allowed 12, held fewer than 3 to ask someone and refused 4 of 18 agent actions.");
    expect(dryRunSentence(counted({ estimated: true }))).toMatch(/\(estimated\)\.$/);
    expect(dryRunSentence(counted({ counts: { allowed: 0, asked: 0, refused: 0 }, lines: [] }))).toBe("Over the last 30 days, “terminal.run git push: Blocked” would not have touched any agent action in Platform.");
    expect(roomDryRunLabel(counted())).toBe("Dry run: 12 allowed, fewer than 3 asked, 4 refused.");
    expect(roomDryRunLabel({ kind: "unavailable", team, rule, missing: [] })).toBe("");
  });
});
