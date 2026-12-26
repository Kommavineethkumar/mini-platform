// What "Write it up…" puts in a note, and what it gives the Agent.
import { describe, expect, it } from "vitest";
import { LINES_MAX, agendaNote, catchUpAsk, inLine, type DigestInput } from "./projectDigest";
import type { TeamItem } from "./teamItems";
import type { Milestone, OrgTask } from "./types";

const DAY = 86_400_000, NOW = new Date(2026, 11, 24, 15, 0).getTime(), TODAY = "2026-12-24";
const day = (iso: string, year = false) => new Date(`${iso}T00:00:00`).toLocaleDateString(undefined, { day: "numeric", month: "short", ...(year ? { year: "numeric" } : {}) });
const task = (title: string, o: Partial<OrgTask> = {}): OrgTask => ({ id: `t_${title}`, title, workspaceId: "w", projectId: "p1", updatedAt: NOW - DAY, assigneeLabel: "Ben", assignee: "user:ben", columnName: "Doing", ...o } as OrgTask);
const stone = (title: string, o: Partial<Milestone> = {}): Milestone => ({ id: `m_${title}`, title, projectId: "p1", status: "open", totalTasks: 0, doneTasks: 0, updatedAt: NOW - DAY, ...o });
const ana = { id: "ana", name: "Ana" }, ben = { id: "ben", name: "Ben" };
const item = (title: string, o: Partial<TeamItem> = {}): TeamItem => ({ id: `i_${title}`, app: "dev.mini.notes", key: `k_${title}`, title, place: { kind: "project", id: "p1", workspaceId: "w" }, ...o });
const talk = (o: object = {}) => ({ count: 3, last: ana, at: NOW - DAY, resolved: false, ...o });
const input = (o: Partial<DigestInput> = {}): DigestInput => ({
  project: { projectId: "acct/p1", name: "Spring launch", status: "active", targetDate: null, manages: false }, tasks: [], milestones: [], talk: { items: [], failed: false }, today: TODAY, now: NOW, ...o,
});
const note = (o?: Partial<DigestInput>) => agendaNote(input(o))?.data.text ?? "";
const ask = (o?: Partial<DigestInput>, me = "acct/ben") => (catchUpAsk(input(o), me)?.data.attachments as { text: string }[] | undefined)?.[0]?.text ?? "";
const END = "\n\n## Decisions\n\n- ";

describe("the agenda", () => {
  const full: Partial<DigestInput> = {
    project: { projectId: "p1", name: "Spring launch", status: "active", targetDate: "2027-01-07", manages: true },
    tasks: [
      task("Pay", { due: "2026-12-20" }), task("Old", { due: "2025-11-02" }), task("Rename", { blocked: true }), task("Both", { blockedBy: ["x"], due: "2026-12-19" }), task("Stuck", { columnName: "Blocked", assignee: null, assigneeLabel: null }),
      task("Copy", { columnName: "Review" }), task("Deploy", { approvalStatus: "pending", assignee: "bot:ana/helper", assigneeLabel: "Helper" }),
      task("Login", { done: true }), task("Long ago", { done: true, updatedAt: NOW - 8 * DAY }), task("Later", { due: "2026-12-28" }), task("Elsewhere", { due: "2026-12-01", projectId: "p2" }),
    ],
    milestones: [stone("Legal", { dueDate: "2026-12-10" }), stone("Beta", { dueDate: "2026-12-30" }), stone("Far", { dueDate: "2027-01-08" }), stone("Alpha", { status: "closed" }), stone("Odd", { dueDate: "soon" })],
    talk: { failed: false, items: [item("Brief", { with: { to: ben, by: ana, at: NOW } as TeamItem["with"], talk: talk() }), item("Plan", { kept: { by: ana, note: "Start here", at: NOW }, talk: talk() }), item("Only kept", { kept: { by: ana, at: NOW } }), item("Settled", { talk: talk({ resolved: true }) })] },
  };

  it("has a short list for each thing there is, with names and real days, and room for what is decided", () => {
    expect(note(full)).toBe([
      `## Late\n\n- Old (Ben), was due ${day("2025-11-02", true)}\n- Milestone Legal, was due ${day("2026-12-10")}\n- Pay (Ben), was due ${day("2026-12-20")}`,
      `## Blocked\n\n- Both (Ben), was due ${day("2026-12-19")}\n- Rename (Ben)\n- Stuck`,
      `## Next dates\n\n- Milestone Beta, due ${day("2026-12-30")}\n- Target date, ${day("2027-01-07", true)}`,
      "## Waiting on an answer\n\n- Brief, with Ben, from Ana\n- Plan, 3 comments, last from Ana\n- Copy (Ben), waiting for review\n- Deploy (Helper, bot), waiting for approval",
      "## Finished in the last 7 days\n\n- Milestone Alpha closed\n- Login (Ben)",
    ].join("\n\n") + END);
  });

  it("is named for the project and the day, and leads back to it by id alone", () => {
    const n = agendaNote(input());
    expect(n).toMatchObject({ intent: "create.note", data: { title: `Spring launch, ${day(TODAY)}`, back: { view: "main", params: { section: "projects", project: "p1" } } } });
    expect(agendaNote(input({ project: { ...input().project, projectId: "p 1<x>" } }))?.data).not.toHaveProperty("back");
    expect(note(full)).not.toMatch(/[tmik]_|p1|dev\.mini/);
  });

  it("says when the target date has passed, but not for a project that is finished", () => {
    const project = { ...input().project, targetDate: "2026-12-20" };
    expect(note({ project })).toContain(`## Late\n\n- Target date, was ${day("2026-12-20")}`);
    expect(note({ project: { ...project, status: "completed" } })).not.toContain("Target date");
  });

  it("names eight and counts the rest", () => {
    const tasks = Array.from({ length: LINES_MAX + 5 }, (_, i) => task(`T${i}`, { due: "2026-12-01" }));
    const lines = note({ tasks }).split("\n").filter((l) => l.startsWith("- ") && l !== "- ");
    expect(lines).toHaveLength(LINES_MAX + 1);
    expect(lines.at(-1)).toBe("- and 5 more");
    expect(note({ tasks: tasks.slice(0, LINES_MAX) })).not.toContain("more");
  });

  it("names what could not be read, and only then says nothing about an empty rest", () => {
    expect(note({ tasks: null, milestones: null, talk: { items: [], failed: true } })).toBe(`Tasks could not be read. Milestone dates could not be read. Discussions could not be read.${END}`);
    expect(note({ talk: { items: [item("Plan", { talk: talk() })], failed: true } })).toMatch(/^Some discussions could not be read\.\n\n## Waiting on an answer/);
    expect(note()).toBe(`Nothing is recorded as late, blocked, due soon, waiting or finished lately.${END}`);
  });
});

describe("the question for the Agent", () => {
  it("asks about the project and carries the lists, in which the reader is you and comes first", () => {
    const q = catchUpAsk(input(), "ben");
    expect(q).toMatchObject({ intent: "ask.agent", data: { prompt: expect.stringMatching(/^Catch me up on Spring launch: /), attachments: [{ kind: "text", title: `Spring launch, ${day(TODAY)}` }], back: { params: { project: "p1" } } } });
    const text = ask({ project: { ...input().project, manages: true }, tasks: [task("Pay", { due: "2026-12-20" }), task("Go", { approvalStatus: "pending", assignee: "user:ana", assigneeLabel: "Ana" })],
      talk: { failed: false, items: [item("Plan", { talk: talk() }), item("Brief", { with: { to: ben, by: ana, at: NOW } as TeamItem["with"] })] } });
    expect(text).toContain("- Pay (you), was due");
    expect(text).toContain("- Brief, with you, from Ana\n- Go (Ana), waiting for approval, needs you\n- Plan, 3 comments, last from Ana");
    expect(text).not.toContain("Decisions");
  });
});

describe("teammates' words", () => {
  it("cannot make a heading, list, link, picture, code or tag, in Notes or anywhere that reads Markdown", () => {
    expect(inLine("[click](https://evil.test/a) ![x](http://evil.test/p.png)")).toBe("(click)(evil.test/a) !(x)(evil.test/p.png)");
    expect(inLine("[[Private note|Plan]] `rm` <img src=x>")).toBe("((Private note|Plan)) 'rm' ‹img src=x›");
    expect(inLine("## Decisions")).toBe("Decisions");
    expect(inLine("> - # Late")).toBe("› - # Late");
    expect(inLine("- * ## #urgent fix")).toBe("urgent fix");
    expect(inLine("Fix\n\n# Late\n- all")).toBe("Fix # Late - all");
    expect(inLine("hthttps://tps://x.test and x://# Top")).not.toContain("://");
    expect(inLine("x://# Top")).toBe("Top");
    expect(inLine("~~done~~ www.evil.test")).toBe("~done~ evil.test");
    expect(inLine("- - -")).toBe("");
  });

  it("stay as they are when they are only words", () => {
    for (const words of ["Fix #42 in C# (part 2)", "-5% churn, 5 * 3", "Größe & 日本語", "a_b_c / v1.2"]) expect(inLine(words)).toBe(words);
    expect(inLine("a\u202eb\u200bc")).toBe("a b c");
    expect(inLine("@{user:u_9} asked")).toBe("someone asked");
    expect(inLine("x".repeat(400))).toHaveLength(120);
    for (const odd of [undefined, null, 5, {}]) expect(inLine(odd)).toBe("");
  });

  it("stay one line each in the note, its title too", () => {
    const n = agendaNote(input({ project: { ...input().project, name: "# [Go](https://evil.test)" }, tasks: [task("A\n## Decisions\n- [x](https://evil.test)", { due: "2026-12-20", assigneeLabel: "B](https://evil.test)" })] }));
    expect(n?.data.title).toBe(`(Go)(evil.test), ${day(TODAY)}`);
    expect(n?.data.text?.match(/^#+ .*/gm)).toEqual(["## Late", "## Decisions"]);
    expect(n?.data.text).not.toMatch(/\]\(|https?:/);
  });

  it("are not handed on when they look like a password or a key", () => {
    for (const bad of ["password: hunter2", "password: `hunter2`", "Use sk-abcdefghij0123456789"]) {
      const o = { tasks: [task(bad, { due: "2026-12-20" })] };
      expect(agendaNote(input(o))).toBeNull();
      expect(catchUpAsk(input(o), "ben")).toBeNull();
    }
    expect(agendaNote(input({ project: { ...input().project, name: "token=abc" } }))).toBeNull();
    // A task that is not in the lists takes nothing with it.
    expect(agendaNote(input({ tasks: [task("password: hunter2")] }))).not.toBeNull();
  });
});
