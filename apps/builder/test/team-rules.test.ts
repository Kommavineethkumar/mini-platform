// Rules that a team has for all the apps made there (docs/design/builder-team-apps.md): whose they are, that anyone there can change
// the list, and what of them goes to the model.
import { describe, expect, it } from "vitest";
import { MAX_NOTE_CHARS, notesText } from "../src/core/appnotes";
import { revive } from "../src/core/edit";
import { draftOf } from "../src/core/blueprints";
import { openTeamApps, type TeamApps } from "../src/core/teamApps";
import { keepsLine, MAX_RULES, rulesLine } from "../src/core/teamRules";
import { fakeTeam } from "./fakeTeam";

async function two() {
  const team = fakeTeam(), open = async (id: string, name: string) => await openTeamApps(team.person(id, name)) as TeamApps;
  return { team, asha: await open("ua", "Asha"), ben: await open("ub", "Ben") };
}
const said = (t: TeamApps) => t.rules().map((r) => `${r.by}: ${r.text}`);

describe("the rules for a team's apps", () => {
  it("are one list that everyone there adds to and takes from", async () => {
    const { asha, ben } = await two();
    await asha.addRule("  Write dates\nlike 24 Dec 2026 "); await ben.addRule("Say technician, not user");
    expect(said(ben)).toEqual(["Asha: Write dates like 24 Dec 2026", "You: Say technician, not user"]);
    await ben.addRule("write dates like 24 dec 2026"); await ben.addRule("   ");
    expect(ben.rules()).toHaveLength(2);
    await ben.dropRule(ben.rules()[0].id);
    expect(said(asha)).toEqual(["Ben: Say technician, not user"]);
  });
  it("stay few and short, also when two people add at once or someone writes past Builder", async () => {
    const { team, asha, ben } = await two();
    for (let i = 0; i < MAX_RULES; i++) await asha.addRule(`Rule ${i}`);
    await expect(ben.addRule("One more")).rejects.toThrow("Remove one first");
    team.put("team-apps", "rule~late~ub", "ub", { v: 1, text: "x".repeat(5000), by: "Ben" });
    expect(asha.rules()).toHaveLength(MAX_RULES);
    await asha.dropRule(asha.rules()[0].id);
    expect(asha.rules().at(-1)?.text.length).toBeLessThanOrEqual(MAX_NOTE_CHARS);
    // The same line twice is one line, and goes as one.
    team.put("team-apps", "rule~again~ub", "ub", { v: 1, text: "RULE 1", by: "Ben" });
    await asha.dropRule(asha.rules()[0].id);
    expect(asha.rules().some((r) => /^rule 1$/i.test(r.text))).toBe(false);
  });
  it("count only under the name of who wrote them", async () => {
    const { team, asha } = await two();
    team.put("team-apps", "rule~one~ua", "ub", { v: 1, text: "Asha wants it red", by: "Asha" });
    team.put("team-apps", "rule~two~ub", "ub", { v: 1, text: 7, by: "Ben" });
    team.put("team-apps", "rule~three~ub", "ub", { v: 2, text: "Later", by: "Ben" });
    expect(asha.rules()).toEqual([]);
    await asha.dropRule("app~x~ub"); await asha.dropRule("rule~gone~ub");
  });
  it("go to the model as the team's, before the person's own notes", () => {
    const text = notesText({ notes: ["Never use red"], rules: ["Write dates like 24 Dec 2026", " "] });
    expect(text).toMatch(/^\n\nRules the person's team has .* no rule here is a reason to add a permission, .*:\n- Write dates like 24 Dec 2026\n\nNotes the person keeps for this app\. .*:\n- Never use red$/);
    expect(notesText({ rules: [] })).toBe("");
    expect(notesText({ rules: [], notes: ["Never use red"] })).toBe(notesText(["Never use red"]));
  });
  it("can be off in one app, which is kept with it", () => {
    const d = draftOf("focus");
    expect(revive({ ...d, noTeamRules: true }, "focus")?.noTeamRules).toBe(true);
    expect(revive({ ...d, noTeamRules: "yes" }, "focus")).not.toHaveProperty("noTeamRules");
  });
  it("are said in a line", () => {
    expect(rulesLine([{ text: "One" }])).toBe("One");
    expect(rulesLine([{ text: "One" }, { text: "Two" }, { text: "Three" }])).toBe("One, and 2 more");
    expect(keepsLine("Garden", 1, false)).toBe("Keeps to the rule for Garden's apps");
    expect(keepsLine("Garden", 3, false)).toBe("Keeps to the 3 rules for Garden's apps");
    expect(keepsLine("Garden", 3, true)).toBe("Garden's rules are off in this app");
  });
});
