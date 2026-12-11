// @vitest-environment happy-dom
// Bot Studio's six tabs by the names a person reads (Profile, Behaviour, Automation, Test, Activity, Memory), and what
// each one holds: who the bot is, how it behaves, what makes it run, a place to try it, what it has done, what it keeps.
// Nothing the Studio could do before is missing; it is only somewhere a person would look for it.
import { describe, expect, it } from "vitest";
import { studioHarness } from "./studioHarness";

const h = studioHarness();

describe("Bot Studio's tabs", () => {
  it("are Profile, Behaviour, Automation, Test, Activity and Memory, and open on Profile", async () => {
    const { c, scout } = await h.setup();
    await h.open(c, scout);
    expect(h.tabs().map((t) => t.textContent)).toEqual(["Profile", "Behaviour", "Automation", "Test", "Activity", "Memory"]);
    expect(h.tabs()[0]?.getAttribute("aria-selected")).toBe("true");
    expect(h.panel("overview").hidden).toBe(false);
    expect(h.panel("overview").getAttribute("aria-label")).toBe("Profile");
  });

  it("name each panel after its tab", async () => {
    const { c, scout } = await h.setup();
    await h.open(c, scout);
    const names = (["overview", "builder", "triggers", "playground", "runs", "memory"] as const).map((t) => h.panel(t).getAttribute("aria-label"));
    expect(names).toEqual(["Profile", "Behaviour", "Automation", "Test", "Activity", "Memory"]);
  });

  it("Profile is who the bot is and a way to take it elsewhere, with no run numbers", async () => {
    const { c, scout } = await h.setup();
    await h.open(c, scout);
    expect(h.sections("overview")).toEqual(["Identity", "First words", "Preview", "History", "Export this bot"]);
    expect(h.panel("overview").querySelector(".bs-health-strip")).toBeNull();
  });

  it("Behaviour holds how it acts, and no longer its memory", async () => {
    const { c, scout } = await h.setup();
    await h.open(c, scout, "builder");
    expect(h.sections("builder")).toEqual(["Role and instructions", "Model and access", "Skills", "Models and thinking", "Limits", "Apps it may use"]);
  });

  it("Memory (AGT-47) holds the working memory inspector, opened from the tab strip", async () => {
    const { c, scout } = await h.setup();
    await h.open(c, scout);
    await h.goTab("Memory");
    expect(h.panel("memory").hidden).toBe(false);
    expect(h.sections("memory")).toEqual(["Working memory inspector"]);
  });

  it("Automation holds everything that makes the bot run without being asked: schedules, triggers, handoffs, mail and team work", async () => {
    const { c, scout } = await h.setup();
    await h.open(c, scout, "triggers");
    const names = h.sections("triggers");
    for (const name of ["Mail address", "Work", "Work rules"]) expect(names).toContain(name);
    expect(names.indexOf("Schedule builder")).toBeLessThan(names.indexOf("Triggers"));
    await h.goTab("Profile");
    expect(h.section("overview", "Mail address")).toBeNull();
  });

  it("Activity starts with the runs, then how they have gone, then what the bot is keeping between runs", async () => {
    const { c, scout } = await h.setup();
    await h.open(c, scout, "runs");
    const names = h.sections("runs");
    expect(names[0]).toBe("Runs");
    expect(names.indexOf("Health and metrics")).toBeGreaterThan(0);
    expect(names).toContain("What it keeps between runs");
    expect(h.section("runs", "Health and metrics")?.querySelector(".bs-health-strip")?.textContent).toContain("Total runs");
  });

  it("the alert for a bot that stopped itself comes before the runs, with the way to start it again", async () => {
    const { c, data, scout } = await h.setup();
    await h.patchBot(c, data, scout, { botHealth: { consecutiveFailures: 3, totalRuns: 3, successRuns: 0, failedRuns: 3, totalTokens: 0, circuitOpen: true, circuitOpenedAt: Date.now(), circuitReason: "It failed 3 times in a row." } });
    await h.open(c, scout, "runs");
    const alert = h.panel("runs").querySelector('[role="alert"].bs-circuit');
    expect(alert?.textContent).toContain("Scout stopped running by itself");
    const runs = h.section("runs", "Runs");
    if (!alert || !runs) throw new Error("No alert or no runs");
    expect(alert.compareDocumentPosition(runs) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(h.button("Let it run again", h.panel("runs"))).toBeDefined();
  });
});
