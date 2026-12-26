import { describe, expect, it } from "vitest";
import { AGENT_IDEAS, AGENT_IDEA_GROUPS, agentIdea, firstIdeas, ideaNeeds, ideaTopics, ideaWaits } from "@mini/types";

const ids = (l: { id: string }[]) => l.map((i) => i.id);

describe("what the Agent can do: the list", () => {
  it("has unique ids and names, short plain lines, and a group for each", () => {
    expect(new Set(ids([...AGENT_IDEAS])).size).toBe(AGENT_IDEAS.length);
    expect(new Set(AGENT_IDEAS.map((i) => i.title)).size).toBe(AGENT_IDEAS.length);
    for (const i of AGENT_IDEAS) {
      expect(i.title.length, i.id).toBeLessThan(40);
      expect(i.sub.split(" ").length, i.id).toBeLessThanOrEqual(15);
      expect(i.title + i.sub + i.prompt, i.id).not.toMatch(/[!—]|\bAI\b/);
      expect(AGENT_IDEA_GROUPS.some((g) => g.id === i.group), i.id).toBe(true);
    }
    for (const g of AGENT_IDEA_GROUPS) expect(AGENT_IDEAS.filter((i) => i.group === g.id).length, g.id).toBeLessThanOrEqual(6);
  });
  it("says which app has to be added first", () => {
    const need = (id: string, have: string[]) => ideaNeeds(agentIdea(id)!, have);
    expect(need("set-up-trip", [])).toBe("dev.mini.trips");
    expect(need("set-up-trip", ["dev.mini.trips"])).toBeUndefined();
    expect(need("make-cards", ["dev.mini.notes"])).toBe("dev.mini.flashcards");
    // Any one of the three is enough for a receipt; with none, the first.
    expect(need("sort-receipt", ["dev.mini.belongings"])).toBeUndefined();
    expect(need("sort-receipt", ["dev.mini.notes"])).toBe("dev.mini.spending");
    expect(need("draft-plan", [])).toBeUndefined();
    expect(need("session-to-board", ["dev.mini.creative"])).toBe("dev.mini.canvas");
    expect(need("session-to-board", ["dev.mini.creative", "dev.mini.canvas"])).toBeUndefined();
    expect(need("session-to-app", ["dev.mini.builder"])).toBe("dev.mini.creative");
    expect(need("board-to-setup", ["dev.mini.canvas", "dev.mini.builder"])).toBeUndefined();
    expect(agentIdea("nope")).toBeUndefined();
  });
  it("names what a folded list is about", () => {
    const of = (...l: string[]) => ideaTopics(l.map((id) => agentIdea(id)!));
    expect(of("plan-day", "plan-dinners", "sort-receipt", "set-up-trip")).toBe("Trips, receipts, dinners and more");
    expect(of("make-cards", "check-bills")).toBe("Flashcards and bills");
    expect(of("check-bills")).toBe("Bills");
    expect(of("draft-plan")).toBe("");
  });
  it("leaves in the message box what the person has to finish or add to", () => {
    expect(ideaWaits(agentIdea("set-up-trip")!)).toBe(true);
    expect(ideaWaits(agentIdea("sort-receipt")!)).toBe(true);
    expect(ideaWaits(agentIdea("plan-day")!)).toBe(false);
  });
});

describe("a few ideas for a place with little room", () => {
  const starter = ["agent", "browser", "files", "notes", "recipes", "teamboard"].map((a) => `dev.mini.${a}`);
  it("offers only what works with the apps that are here", () => {
    expect(ids(firstIdeas([], 5))).toEqual(["draft-plan"]);
    expect(ids(firstIdeas(starter, 4))).toEqual(["quick-note", "weekly-chore", "draft-plan", "triage-tasks"]);
    expect(ids(firstIdeas([...starter, "dev.mini.trips", "dev.mini.schedule"], 3))).toEqual(["plan-day", "set-up-trip", "quick-note"]);
    expect(ids(firstIdeas(starter, 2, { skip: ["quick-note"] }))).toEqual(["weekly-chore", "draft-plan"]);
  });
  it("gives the place of one used twice to the next, and keeps it for when there is nothing else", () => {
    expect(ids(firstIdeas(starter, 2, { used: { "quick-note": 2, "weekly-chore": 1 } }))).toEqual(["weekly-chore", "draft-plan"]);
    expect(ids(firstIdeas([], 5, { used: { "draft-plan": 9 } }))).toEqual(["draft-plan"]);
  });
});
