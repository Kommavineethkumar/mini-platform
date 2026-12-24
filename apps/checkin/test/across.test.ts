import { describe, expect, it } from "vitest";
import { asText, byWords, closedProjects, contextOf, countWords, firstLines, inOrder, latestOf, quietWords, readProjects, standingOf, type Row } from "../src/across";
import type { Health, Update } from "../src/core";

const now = new Date(2026, 11, 24, 15).getTime(), ago = (days: number) => new Date(2026, 11, 24 - days, 10).getTime();
const said = (days: number, health: Health, body = "## Completed\n- Shipped sign-up\n- Fixed the form\n\n## Up next\n- Pricing page\n\n## Blockers\nNone"): Update => ({ id: `u${days}`, health, createdAt: ago(days), body, author: { name: "Asha" } });
const row = (name: string, update?: Update | null, problem?: string): Row => ({ project: { id: name, name, workspace: "ws_1", workspaceName: "Design" }, ...(problem ? { problem } : { update }) });

describe("which projects", () => {
  const me = { orgs: [{ id: "org_2", workspaces: [{ id: "w", projects: [{ id: "x", name: "Elsewhere" }] }] },
    { id: "org_1", workspaces: [{ id: "ws_1", name: "Design", projects: [{ id: "prj_b", name: "Website" }, { id: "prj_a", name: " App \n" }, { name: "No id" }] }, { id: "ws_2", name: "Empty" }] }] };
  it("those of the organisation in front, by name", () => {
    expect(readProjects(me, "acct_1/org_1").map(p => [p.id, p.name, p.workspace, p.workspaceName])).toEqual([["prj_a", "App", "ws_1", "Design"], ["prj_b", "Website", "ws_1", "Design"]]);
    expect(() => readProjects({}, "org_1")).toThrow(/did not list your projects/);
    expect(closedProjects({ projects: [{ id: "a", status: "archived" }, { id: "b", status: "active" }, { id: "c", status: "completed" }] })).toEqual(["a", "c"]);
    expect(closedProjects(null)).toEqual([]);
  });
  it("opens in its own workspace", () => {
    expect(contextOf({ id: "prj_a", name: "App", workspace: "ws_1", workspaceName: "" }, { account: "acct_1", org: "org_1", workspace: "acct_1/ws_9", project: "prj_z" })).toEqual({ account: "acct_1", org: "org_1", workspace: "acct_1/ws_1", project: "prj_a" });
  });
});

describe("where a project stands", () => {
  it("passes over what Mini posts by itself", () => {
    const weekly = { ...said(0, "on_track"), title: "Weekly check 2026-W52: Tests" };
    expect(latestOf([said(9, "at_risk"), weekly, said(3, "off_track")])?.id).toBe("u3");
    expect(latestOf([weekly])).toBeNull();
  });
  it("lists off track, at risk, then quiet for longest, then on track; what is not known last", () => {
    const rows = [row("Fine", said(1, "on_track")), row("Reading"), row("Old", said(12, "on_track")), row("Never", null), row("Lost", undefined, "No access."), row("Risk", said(20, "at_risk")), row("Older", said(40, "on_track")), row("Off", said(2, "off_track"))];
    expect(inOrder(rows, now).map(r => r.project.name)).toEqual(["Off", "Risk", "Never", "Older", "Old", "Fine", "Lost", "Reading"]);
    expect(rows.map(r => standingOf(r, now))).toEqual(["on_track", null, "quiet", "quiet", null, "at_risk", "quiet", "off_track"]);
    expect(countWords(rows, now)).toBe("8 projects: 1 off track, 1 at risk, 3 quiet, 1 on track, 1 not read.");
  });
  it("says how long it has been quiet, and who wrote last", () => {
    expect(quietWords(said(6, "on_track"), now)).toBe("");
    expect(quietWords(said(12, "on_track"), now)).toBe("No check-in for 12 days");
    expect(quietWords(null, now)).toBe("No check-in yet");
    expect(byWords(said(1, "on_track"), now)).toBe("Asha, yesterday");
    expect(byWords(said(12, "on_track"), now)).toMatch(/^Last by Asha on .*12/);
    expect(byWords({ ...said(0, "on_track"), author: undefined }, now)).toBe("Today");
  });
  it("gives the first line of each part, and of a check-in in another form its first line", () => {
    expect(firstLines(said(1, "on_track"))).toEqual([{ label: "Completed", text: "Shipped sign-up", more: 1 }, { label: "Up next", text: "Pricing page", more: 0 }]);
    expect(firstLines(said(1, "on_track", "# Hello\nAll fine"))).toEqual([{ label: "Says", text: "Hello", more: 0 }]);
  });
  it("copies the same as text", () => {
    const text = asText([row("Website", said(1, "at_risk")), row("App", null), row("Lost", undefined, "No access.")], now, true);
    expect(text.split("\n\n").slice(1)).toEqual(["Website (Design): at risk. Asha, yesterday\n- Completed: Shipped sign-up (and 1 more)\n- Up next: Pricing page", "App (Design): no check-in yet", "Lost (Design): could not be read"]);
    expect(text).toMatch(/^Where things stand, .*2026/);
  });
});
