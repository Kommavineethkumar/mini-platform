import { expect, it } from "vitest";
import { settingUp, showsSteps, stepsDone, type SetupFacts } from "./firstSteps";

const NOW = 1_800_000_000_000, DAY = 86_400_000;
const facts = (over: Partial<SetupFacts> = {}): SetupFacts => ({ members: 1, invited: 0, workspaces: 0, listings: 0, agentPolicy: false, createdAt: NOW - DAY, ...over });

it("ticks each step from what is there", () => {
  expect(stepsDone(facts())).toEqual({ invite: false, workspace: false, agents: false });
  expect(stepsDone(facts({ invited: 1 })).invite).toBe(true);
  expect(stepsDone(facts({ members: 2, workspaces: 1, agentPolicy: true }))).toEqual({ invite: true, workspace: true, agents: true });
  expect(stepsDone(facts({ agentPolicy: undefined })).agents).toBe(false);
});

it("keeps the steps until all are done, then drops them", () => {
  expect(showsSteps(facts({ invited: 2 }), NOW)).toBe(true);
  expect(showsSteps(facts({ members: 3, workspaces: 1 }), NOW)).toBe(true);
  expect(showsSteps(facts({ members: 3, workspaces: 1, agentPolicy: true }), NOW)).toBe(false);
  // Not known yet: nothing flashes by.
  expect(showsSteps(facts({ members: 3, agentPolicy: undefined }), NOW)).toBe(false);
});

it("never shows them to a team that already works", () => {
  for (const works of [{ members: 11 }, { members: 4, listings: 1 }, { members: 4, createdAt: NOW - 40 * DAY }, { members: 4, createdAt: undefined }]) {
    expect(settingUp(facts(works), NOW), JSON.stringify(works)).toBe(false);
    expect(showsSteps(facts(works), NOW), JSON.stringify(works)).toBe(false);
  }
});
