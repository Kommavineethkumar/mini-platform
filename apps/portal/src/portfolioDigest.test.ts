// What "Write up these projects…" puts in a note, and what it gives the Agent.
import { describe, expect, it } from "vitest";
import { PROJECTS_MAX, countWords, statusNote, summaryAsk, toWrite, type PortfolioInput } from "./portfolioDigest";
import type { ProjectRow } from "./projects";
import type { OrgTask, ProjectUpdate } from "./types";

const TODAY = "2026-12-24", NOW = new Date(2026, 11, 22, 15, 0).getTime();
const day = (iso: string, year = false) => new Date(`${iso}T00:00:00`).toLocaleDateString(undefined, { day: "numeric", month: "short", ...(year ? { year: "numeric" } : {}) });
const row = (name: string, o: Partial<ProjectRow> = {}): ProjectRow => ({
  key: name, kind: "project", projectId: name, workspaceId: "ws1", workspaceName: "Design", name, status: "active", health: "on_track", healthFrom: "tasks",
  total: 14, done: 6, open: 8, overdue: 0, targetDate: null, nextMilestone: null, nextDue: null, latestUpdate: null, countsFrom: "server", ...o,
} as ProjectRow);
const update = (o: Partial<ProjectUpdate> = {}): ProjectUpdate => ({ id: "u1", health: "on_track", body: "Waiting on legal\nMore below", author: { id: "ana", name: "Ana" }, createdAt: NOW, ...o });
const task = (projectId: string | null, due: string, o: Partial<OrgTask> = {}): OrgTask => ({ id: `t_${due}`, title: "Pay", workspaceId: "acct/ws1", projectId, due, done: false, ...o } as OrgTask);
const input = (rows: ProjectRow[], o: Partial<PortfolioInput> = {}): PortfolioInput => ({ rows, filter: { scope: "all", q: "" }, manyWorkspaces: false, tasks: [], unread: { details: [], rollups: [] }, today: TODAY, ...o });
const text = (rows: ProjectRow[], o?: Partial<PortfolioInput>) => statusNote(input(rows, o))?.data.text ?? "";

describe("the status note", () => {
  it("puts what needs attention first, and says health and why, progress, the next date and the newest check-in", () => {
    const rows = [
      row("Website", { targetDate: "2027-01-07" }),
      row("Spring launch", { health: "off_track", overdue: 3, targetDate: "2026-12-20", nextMilestone: "2026-12-30", latestUpdate: update() }),
      row("Payroll", { workspaceName: "Finance", workspaceId: "ws2", health: "at_risk", healthFrom: "checkin", status: "at_risk", nextMilestone: "2026-12-10" }),
      row("ws:ws1", { kind: "workspace", projectId: null, key: "ws:ws1", name: "Design board", total: 0, done: 0 }),
    ];
    const n = statusNote(input(rows, { manyWorkspaces: true, tasks: [task("acct/Website", "2026-12-28"), task("Website", "2026-12-26", { done: true }), task("Website", "2026-12-01"), task(null, "2026-12-29")] }));
    expect(n).toMatchObject({ intent: "create.note", data: { title: `Projects, ${day(TODAY)}`, back: { view: "main", params: { section: "projects" } } } });
    expect(n?.data.text).toBe([
      "3 projects and 1 workspace board.",
      `## Needs attention\n\n- **Spring launch** (Design): off track, 3 tasks overdue, target date was ${day("2026-12-20")}\n  - 6 of 14 done, next milestone ${day("2026-12-30")}\n  - Check-in ${day("2026-12-22")}, Ana: Waiting on legal`,
    ].join("\n\n") + `\n- **Payroll** (Finance): at risk, milestone was due ${day("2026-12-10")}\n  - 6 of 14 done\n\n## Everything else\n\n`
      + `- **Website** (Design): on track\n  - 6 of 14 done, next task due ${day("2026-12-28")}\n- **Design board**\n  - No tasks yet, next task due ${day("2026-12-29")}`);
    expect(n?.data.text).not.toMatch(/ws1|ws2|acct|t_/);
  });

  it("needs no heading and no workspace where there is nothing to tell apart", () => {
    expect(text([row("A"), row("B", { status: "paused" })])).toBe("2 projects.\n\n- **A**: on track\n  - 6 of 14 done\n- **B**: paused, on track\n  - 6 of 14 done");
  });

  it("says what narrowed the page", () => {
    const late = row("A", { health: "at_risk", overdue: 1 });
    expect(text([late], { filter: { scope: "attention", q: " launch ", workspace: "Design" }, manyWorkspaces: true })).toMatch(/^1 project in Design that needs attention, matching “launch”\.\n\n## Needs attention\n\n- \*\*A\*\*: at risk, 1 task overdue\n/);
    expect(text([late, row("B")], { filter: { scope: "attention", q: "" } })).toMatch(/^2 projects that need attention\./);
    expect(text([late], { filter: { scope: "overdue", q: "" } })).toMatch(/^1 project with overdue tasks\./);
    expect(text([late], { filter: { scope: "mine", q: "" } })).toMatch(/^1 project that you work on\./);
  });

  it("leaves finished and archived projects out and says so, unless they were searched for or are all there is", () => {
    const rows = [row("Old", { status: "archived", overdue: 2, targetDate: "2026-01-01", latestUpdate: update() }), row("Done", { status: "completed" }), row("Now")];
    expect(text(rows)).toBe("1 project. 2 finished or archived projects left out.\n\n- **Now**: on track\n  - 6 of 14 done");
    expect(text(rows, { filter: { scope: "all", q: "o" } })).toContain(`- **Now**: on track\n  - 6 of 14 done\n- **Old**: archived\n  - 6 of 14 done\n  - Check-in`);
    expect(toWrite(rows.slice(0, 2), "")).toHaveLength(2);
    expect(countWords(toWrite(rows, ""))).toBe("1 project");
  });

  it("names forty and counts the rest, those that need attention first", () => {
    const rows = [...Array.from({ length: PROJECTS_MAX + 4 }, (_, i) => row(`P${i}`)), row("Late", { health: "off_track", overdue: 1 })];
    const lines = text(rows).split("\n");
    expect(lines[0]).toBe("45 projects.");
    expect(lines.filter((l) => l.startsWith("- **"))).toHaveLength(PROJECTS_MAX);
    expect(lines.find((l) => l.startsWith("- **"))).toContain("Late");
    expect(lines.at(-1)).toBe("- and 5 more");
    expect(text(rows.slice(0, PROJECTS_MAX))).not.toContain("more");
    expect(text(rows.map((r) => ({ ...r, health: "off_track" as const })))).toMatch(/- and 5 more$/);
  });

  it("takes a check-in's title, or its first line under a heading", () => {
    const said = (o: Partial<ProjectUpdate>) => text([row("A", { latestUpdate: update({ author: null, ...o }) })]).split("\n").at(-1);
    expect(said({ title: "Week 51" })).toBe(`  - Check-in ${day("2026-12-22")}: Week 51`);
    expect(said({ body: "What moved\n- Login (Ben)\n- Pay" })).toBe(`  - Check-in ${day("2026-12-22")}: Login (Ben)`);
    expect(said({ body: "\n## Late\n\nLegal is slow" })).toBe(`  - Check-in ${day("2026-12-22")}: Legal is slow`);
    expect(said({ createdAt: 0 })).toBe("  - Check-in: Waiting on legal");
    expect(said({ createdAt: 9e15 })).toBe("  - Check-in: Waiting on legal");
    expect(said({ body: " \n" })).toBe("  - 6 of 14 done");
  });
});

describe("what could not be read", () => {
  it("is named, and nothing is claimed from it", () => {
    const unknown = row("A", { countsFrom: "tasks", total: 0, done: 0, open: 0 });
    expect(text([unknown, row("B", { overdue: 2, health: "at_risk" })], { tasks: null })).toBe("2 projects.\n\nTasks could not be read, so some counts and dates are missing.\n\n## Needs attention\n\n- **B**: at risk, 2 tasks overdue\n  - 6 of 14 done\n\n## Everything else\n\n- **A**");
    expect(text([row("A")], { stale: true })).toContain("Tasks could not be read again, so counts may be out of date.");
  });

  it("is said only of the workspaces that are written about", () => {
    const rows = [row("A", { countsFrom: "tasks" })];
    expect(text(rows, { unread: { details: ["ws1"], rollups: ["ws1"] } })).toContain("Some project details could not be read, so target dates and health may be missing. Some check-ins and milestone dates could not be read.");
    expect(text(rows, { unread: { details: ["ws2"], rollups: ["ws2"] } })).not.toContain("could not");
    // The rollup carries the details too.
    expect(text([row("A")], { unread: { details: ["ws1"], rollups: [] } })).not.toContain("could not");
  });
});

it("asks the Agent a plain question, with the same text attached", () => {
  const rows = [row("Spring launch", { latestUpdate: update() })], q = summaryAsk(input(rows));
  expect(q).toMatchObject({ intent: "ask.agent", data: { prompt: expect.stringMatching(/^Sum up how my projects stand/), attachments: [{ kind: "text", title: `Projects, ${day(TODAY)}`, text: text(rows) }] } });
  expect(q?.data.prompt).not.toMatch(/Spring|legal/);
});

describe("teammates' words", () => {
  it("cannot end the bold, or make a heading, link, picture or tag", () => {
    const t = text([row("# A** [x](https://evil.test)", { workspaceName: "**W** <img>", latestUpdate: update({ body: "![p](https://evil.test/p.png) #urgent", author: { id: "x", name: "B\n## Late" } }) })], { manyWorkspaces: true, filter: { scope: "all", q: "[[note]]" } });
    expect(t).toContain("matching “((note))”.");
    expect(t).toContain("- **A∗∗ (x)(evil.test)** (**W** ‹img›)");
    expect(t).not.toMatch(/https?:|\]\(|\[\[|^#|#urgent/m);
    expect(t.split("\n")).toHaveLength(5);
  });

  it("with dates that are no dates are not believed", () => {
    expect(text([row("A", { targetDate: "soon", nextMilestone: "2026-13-40" })], { tasks: [task("A", "later")] })).toBe("1 project.\n\n- **A**: on track\n  - 6 of 14 done");
  });

  it("are not handed on when they look like a password or a key", () => {
    for (const bad of [row("token=abc"), row("A", { latestUpdate: update({ body: "password: `hunter2`" }) })]) {
      expect(statusNote(input([bad]))).toBeNull();
      expect(summaryAsk(input([bad]))).toBeNull();
    }
    // A project that is left out takes nothing with it.
    expect(statusNote(input([row("A"), row("token=abc", { status: "archived" })]))).not.toBeNull();
  });
});
