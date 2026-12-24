import { describe, expect, it, vi } from "vitest";
import { ADD_WORK_WORDS, addWork, canAddWork, openBoard, workTitle, type AddWork } from "../src/addWork";

const HERE = { workspace: "local:ws_1" }, TEAM = { account: "acc_1", workspace: "acc_1/ws_1" };
const work = addWork("n_1", "# Launch plan\nSecret body", 5) as AddWork;
const host = (apps: unknown) => ({ request: vi.fn(async () => { if (apps instanceof Error) throw apps; return apps; }), openView: vi.fn() });
const still = () => true;

describe("what goes to Board", () => {
  it("is the title and the way back, and nothing else", () => {
    expect(work).toEqual({ addWork: { v: 1, id: expect.stringMatching(/^[a-z0-9]{16}$/), at: 5, from: "notes", title: "Launch plan", back: { noteId: "n_1" } } });
    expect(JSON.stringify(work)).not.toContain("Secret");
  });
  it("has a new id each time", () => {
    expect(addWork("n_1", "x", 5)?.addWork.id).not.toBe(addWork("n_1", "x", 5)?.addWork.id);
  });
  it("has a title that is one printable line, never empty and never cut through an emoji", () => {
    expect(workTitle("")).toBe("Untitled");
    expect(workTitle("a\u0007b\tc\u2028d")).toBe("a b c d");
    for (const text of [`${"a".repeat(78)}😀😀😀`, `${"a".repeat(77)}😀😀😀`, "x".repeat(500)]) {
      const title = workTitle(text);
      expect(title.length).toBeLessThanOrEqual(120);
      expect(() => encodeURIComponent(title)).not.toThrow();
    }
  });
  it("is nothing for an id Board would refuse", () => {
    for (const id of ["", "../x", "n 1", "n".repeat(81)]) expect(addWork(id, "x", 5)).toBeNull();
  });
});

describe("which notes can go on a task", () => {
  it("in a personal workspace: any saved note, since Board is on this device too", () => {
    expect(canAddWork({ at: HERE, saved: true, teamNote: false })).toBe(true);
    expect(canAddWork({ at: HERE, saved: false, teamNote: false })).toBe(false);
  });
  it("in a team workspace: only a saved note the team has", () => {
    expect(canAddWork({ at: TEAM, saved: true, teamNote: true })).toBe(true);
    expect(canAddWork({ at: TEAM, saved: true, teamNote: false })).toBe(false);
    expect(canAddWork({ at: TEAM, saved: false, teamNote: true })).toBe(false);
  });
});

describe("opening Board", () => {
  it("opens it when it is installed and on, and when the list cannot be read", async () => {
    for (const apps of [[{ id: "dev.mini.teamboard", enabled: true }], new Error("offline"), { odd: true }]) {
      const h = host(apps);
      expect(await openBoard(work, h, still)).toBeNull();
      expect(h.request).toHaveBeenCalledWith("GET", "/api/v1/apps?context=current");
      expect(h.openView).toHaveBeenCalledExactlyOnceWith({ app: "dev.mini.teamboard", view: "main", params: work });
    }
  });
  it("says so when it is missing or turned off, and opens nothing", async () => {
    const missing = host([{ id: "dev.mini.canvas" }, null]), off = host([{ id: "dev.mini.teamboard", enabled: false }]);
    expect(await openBoard(work, missing, still)).toBe(ADD_WORK_WORDS.missing);
    expect(await openBoard(work, off, still)).toBe(ADD_WORK_WORDS.off);
    expect(missing.openView).not.toHaveBeenCalled();
    expect(off.openView).not.toHaveBeenCalled();
  });
  it("opens nothing once the person has moved on, and says why when the shell refuses", async () => {
    const h = host([{ id: "dev.mini.teamboard" }]);
    expect(await openBoard(work, h, () => false)).toBeNull();
    expect(h.openView).not.toHaveBeenCalled();
    h.openView.mockImplementation(() => { throw new Error("no room"); });
    expect(await openBoard(work, h, still)).toBe("Board could not be opened: no room");
  });
});
