import { describe, expect, it } from "vitest";
import { parseIntentBack } from "@mini/sdk";
import { milestoneDay, milestoneEvent, targetDay, targetEvent } from "./projectDates";
import { usedWords } from "./useShared";

const TODAY = "2026-12-24";
const row = { name: "Spring launch", projectId: "acct/p1", status: "active" as const, targetDate: "2027-03-01" };
const m = { id: "m1", title: "Public launch", description: "Site is live.\nPress is told.", status: "open", dueDate: "2027-02-10" };

describe("when a date can go into Schedule", () => {
  it("takes an open milestone due today or later", () => {
    expect(milestoneDay(m, TODAY)).toBe("2027-02-10");
    expect(milestoneDay({ ...m, dueDate: TODAY }, TODAY)).toBe(TODAY);
  });
  it("leaves out a closed one, one without a date, one that has passed, and what is no day", () => {
    expect(milestoneDay({ ...m, status: "closed" }, TODAY)).toBeUndefined();
    for (const dueDate of [null, undefined, "", "2026-12-23", "2027-02-30", "2027-13-01", "2027-02-10T10:00", "soon", 20270210 as never]) expect(milestoneDay({ ...m, dueDate }, TODAY), String(dueDate)).toBeUndefined();
  });
  it("holds a project's target date to the same, while the project goes on", () => {
    expect(targetDay(row, TODAY)).toBe("2027-03-01");
    expect(targetDay({ ...row, targetDate: "2026-12-01" }, TODAY)).toBeUndefined();
    expect(targetDay({ ...row, targetDate: null }, TODAY)).toBeUndefined();
    expect(targetDay({ ...row, status: "completed" }, TODAY)).toBeUndefined();
    expect(targetDay({ ...row, projectId: null }, TODAY)).toBeUndefined();
  });
});

describe("the event Schedule is given", () => {
  it("names the milestone and its project, says what it is about, and leads back to it", () => {
    const r = milestoneEvent(m, "2027-02-10", row);
    expect(r).toEqual({ intent: "create.event", data: {
      title: "Public launch · Spring launch", notes: "Site is live.\nPress is told.", start: "2027-02-10",
      back: { view: "main", params: { section: "projects", project: "p1", milestone: "m1" } },
    } });
    expect(parseIntentBack(r?.data.back)).toEqual(r?.data.back);
  });
  it("names the target date without the project's description", () => {
    expect(targetEvent(row, "2027-03-01")?.data).toEqual({ title: "Target date · Spring launch", start: "2027-03-01", back: { view: "main", params: { section: "projects", project: "p1" } } });
  });
  it("leaves out empty notes and ids that would open nothing", () => {
    expect(milestoneEvent({ ...m, description: "  " }, "2027-02-10", row)?.data).not.toHaveProperty("notes");
    expect(milestoneEvent({ ...m, description: { a: 1 } as never }, "2027-02-10", row)?.data).not.toHaveProperty("notes");
    expect(milestoneEvent({ ...m, id: "../m" }, "2027-02-10", row)?.data.back?.params).toEqual({ section: "projects", project: "p1" });
    expect(milestoneEvent(m, "2027-02-10", { ...row, projectId: "p 1" })?.data).not.toHaveProperty("back");
  });
  it("keeps long words within what Mini takes", () => {
    const d = milestoneEvent({ ...m, title: "策".repeat(400), description: "word ".repeat(5_000) }, "2027-02-10", { ...row, name: "名".repeat(300) })?.data;
    const size = (s = "") => new TextEncoder().encode(s).length;
    expect(size(d?.title)).toBeLessThanOrEqual(500);
    expect(d?.title).not.toContain("\ufffd");
    expect(size(d?.notes)).toBeLessThanOrEqual(4_000);
    expect(d?.notes?.endsWith("(cut)")).toBe(true);
  });
  it("hands on nothing that looks like a password, wherever it stands", () => {
    expect(milestoneEvent({ ...m, description: "password: hunter2" }, "2027-02-10", row)).toBeNull();
    expect(milestoneEvent({ ...m, title: "password: hunter2" }, "2027-02-10", row)).toBeNull();
    expect(targetEvent({ ...row, name: "password: hunter2" }, "2027-03-01")).toBeNull();
  });
});

it("says what came of it", () => {
  const schedule = "dev.mini.schedule/view:main";
  expect(usedWords("event", { ok: true, status: "opened", handler: schedule })).toEqual({ text: "Opened in Schedule. Nothing is saved until you create the event." });
  expect(usedWords("event", { ok: true, status: "opened", handler: "com.acme.cal/view:main" }).text).toBe("Opened in the app you chose.");
  expect(usedWords("event", { ok: false, status: "none", handler: null })).toEqual({ text: "No app here can take this. Install Schedule to add dates.", bad: true });
  expect(usedWords("event", undefined)).toEqual({ text: "Schedule could not be opened. Try again.", bad: true });
});
