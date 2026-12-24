// What getting ready to talk with a teammate puts in a note, and what a new event gets, as Schedule itself reads it.
import { describe, expect, it } from "vitest";
import { newDraft } from "../../schedule/src/form";
import { readSent, sentDraft } from "../../schedule/src/sentIn";
import { launcherPlace } from "./launcherOpen";
import { pairEvent, pairItems, pairNote, type PairInput } from "./pairDigest";
import { betweenTasks } from "./personWork";
import { LINES_MAX } from "./projectDigest";
import type { TeamItem } from "./teamItems";
import type { OrgTask } from "./types";

const NOW = new Date(2026, 11, 24, 15, 0).getTime(), TODAY = "2026-12-24";
const day = (iso: string) => new Date(`${iso}T00:00:00`).toLocaleDateString(undefined, { day: "numeric", month: "short", ...(iso.startsWith("2026") ? {} : { year: "numeric" }) });
const task = (title: string, o: Record<string, unknown> = {}) => ({ id: `t_${title}`, title, workspaceId: "w", projectId: "p1", assignee: "user:ben", scope: { project: { id: "p1", name: "Launch" } }, ...o }) as unknown as OrgTask;
const mine = { assignee: "user:maya", assignedBy: "user:ben" };
const rowsOf = (...tasks: OrgTask[]) => betweenTasks(tasks, "maya", "ben", TODAY);
const maya = { id: "maya", name: "M. (from the room)" }, ben = { id: "ben", name: "Benny" }, ana = { id: "ana", name: "Ana" };
const item = (title: string, to: typeof ben, by: typeof ben, at = NOW): TeamItem => ({ id: `i_${title}`, app: "dev.mini.notes", key: `k_${title}`, title, place: { kind: "workspace", id: "w" }, with: { to, by, at } });
const input = (o: Partial<PairInput> = {}): PairInput => ({ me: { id: "acct/maya", name: "Maya" }, them: { id: "ben", name: "Ben" }, rows: [], talk: { items: [], failed: false }, today: TODAY, ...o });
const note = (o?: Partial<PairInput>) => pairNote(input(o))?.data.text ?? "";
const event = (o?: Partial<PairInput>) => pairEvent(input(o))?.data;
const END = "\n\n## Decisions\n\n- ";
const full: Partial<PairInput> = {
  rows: rowsOf(task("Copy"), task("Pay", { due: "2026-12-20", assignedBy: "user:maya" }), task("Beta", { due: "2027-01-07" }), task("Odd", { due: "2026-02-31", scope: {} }), task("Budget", { ...mine, due: "2026-12-28" })),
  talk: { failed: false, items: [item("Plan", ben, maya, NOW - 1), item("Brief", maya, ben, NOW - 9), item("Elsewhere", ben, ana), item("Not theirs", ana, maya)] },
};

describe("the agenda", () => {
  it("says what each has, late first, with the due day and the project, and what one handed the other", () => {
    expect(note(full)).toBe([
      `## Ben has\n\n- Pay, was due ${day("2026-12-20")}, Launch\n- Beta, due ${day("2027-01-07")}, Launch\n- Copy, Launch\n- Odd`,
      `## You have\n\n- Budget, due ${day("2026-12-28")}, Launch`,
      "## With you two\n\n- Brief, with you, from Ben\n- Plan, with Ben, from you",
    ].join("\n\n") + END);
  });

  it("is named for both and the day, and leads back to the teammate's sheet by id alone", () => {
    const n = pairNote(input(full));
    expect(n).toMatchObject({ intent: "create.note", data: { title: `Ben and Maya, ${day(TODAY)}`, back: { view: "main", params: { section: "people", person: "ben" } } } });
    expect(launcherPlace(n?.data.back?.params)).toEqual({ section: "people", params: { person: "ben" } });
    expect(pairNote(input({ them: { id: "b/<x>", name: "Ben" } }))?.data).not.toHaveProperty("back");
    expect(note(full)).not.toMatch(/[ti]_|p1|dev\.mini/);
  });

  it("names eight of each and counts the rest", () => {
    const lines = note({ rows: rowsOf(...Array.from({ length: LINES_MAX + 5 }, (_, i) => task(`T${i}`))) }).split("\n").filter((l) => l.startsWith("- ") && l !== "- ");
    expect(lines).toHaveLength(LINES_MAX + 1);
    expect(lines.at(-1)).toBe("- and 5 more");
  });

  it("names what could not be read, so that a short list is not taken for all of it", () => {
    expect(note({ rows: null, talk: { items: [], failed: true } })).toBe(`Tasks could not be read. Discussions could not be read.${END}`);
    expect(note({ ...full, stale: true, talk: { items: [item("Brief", maya, ben)], failed: true, part: true } })).toMatch(
      /^Tasks could not be read again, so some may have changed\. Some discussions could not be read\. Discussions were looked for in only some of your workspaces and projects\.\n\n## Ben has/);
    expect(note()).toBe(`Nothing is recorded between you two.${END}`);
  });
});

describe("the event", () => {
  it("has both names and nothing of the tasks: others may come to see it", () => {
    expect(event(full)).toEqual({ title: "Maya and Ben", back: { view: "main", params: { section: "people", person: "ben" } } });
  });

  it("opens Schedule's form as a plain new event does", () => {
    const sent = readSent({ intent: "create.event", data: event(full), from: "dev.mini.portal" });
    if (!sent) throw new Error("not read");
    const base = newDraft(NOW), { draft, said } = sentDraft(sent, { base, now: NOW, weekStart: 1 });
    expect(said).toBe("");
    expect(draft).toMatchObject({ title: "Maya and Ben", notes: "", date: base.date, start: base.start, end: base.end, people: "" });
  });
});

describe("what one handed the other", () => {
  it("is with the reader first, then the newest, and never someone else's or a person's own", () => {
    const list = [item("old", ben, maya, 1), item("new", ben, maya, 5), item("mine", maya, ben, 2), item("own", ben, ben), item("other", ana, ben), { ...item("kept", ben, maya), with: undefined } as unknown as TeamItem];
    expect(pairItems(list, "acct/maya", "ben").map((i) => i.title)).toEqual(["mine", "new", "old"]);
    expect(pairItems(list, "ben", "acct/ben")).toEqual([]);
  });
});

describe("teammates' words", () => {
  const bad = "A\n## Decisions\n- [x](https://evil.test) <img src=x>";
  const said: Partial<PairInput> = { them: { id: "ben", name: "# [Ben](https://evil.test)" }, rows: rowsOf(task(bad, { scope: { project: { name: "`P`\n# Late" } } })), talk: { failed: false, items: [item(bad, ben, maya)] } };

  it("stay one line each and make no heading, link or picture", () => {
    expect(note(said).match(/^#+ .*/gm)).toEqual(["## (Ben)(evil.test) has", "## With you two", "## Decisions"]);
    expect(`${note(said)}${event(said)?.title}`).not.toMatch(/\]\(|https?:|<|`/);
    expect(event({ ...said, me: { id: "maya", name: "" } })?.title).toBe("(Ben)(evil.test)");
  });

  it("are not handed on when they look like a password or a key", () => {
    for (const o of [{ rows: rowsOf(task("password: `hunter2`")) }, { talk: { failed: false, items: [item("Use sk-abcdefghij0123456789", ben, maya)] } }, { them: { id: "ben", name: "token=abc" } }]) {
      expect(pairNote(input(o))).toBeNull();
    }
    expect(pairEvent(input({ them: { id: "ben", name: "token=abc" } }))).toBeNull();
    // What is not in the lists takes nothing with it.
    expect(pairNote(input({ talk: { failed: false, items: [item("password: hunter2", ana, maya)] } }))).not.toBeNull();
  });
});
