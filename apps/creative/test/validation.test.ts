import { describe, expect, it } from "vitest";
import {
  isKind, itemProblem, KIND_ICON, KIND_LABEL, KINDS, LIMITS, sessionProblem, SESSIONS_ROOM, validItem, validSession,
} from "../src/model";

const who = { id: "u1", name: "Rico" };
const T = 1_700_000_000_000;
const session = (o: Record<string, unknown> = {}) => ({ title: "Plan", kind: "meeting", by: who, at: T, ...o });
const card = (o: Record<string, unknown> = {}) => ({ t: "card", text: "idea", lane: "ideas", by: who, at: T, ...o });

describe("kinds", () => {
  it("isKind accepts only the known kinds", () => {
    for (const k of KINDS) expect(isKind(k)).toBe(true);
    for (const x of ["", "Meeting", "party", null, undefined, 3, {}, ["meeting"]]) expect(isKind(x)).toBe(false);
  });
  it("every kind has an icon and a label", () => {
    for (const k of KINDS) {
      expect(KIND_ICON[k]).toMatch(/\S/);
      expect(KIND_LABEL[k]).toMatch(/\S/);
    }
    expect(Object.keys(KIND_ICON).sort()).toEqual([...KINDS].sort());
    expect(Object.keys(KIND_LABEL).sort()).toEqual([...KINDS].sort());
  });
  it("names the sessions room", () => {
    expect(SESSIONS_ROOM).toBe("sessions");
  });
});

describe("sessionProblem edge cases", () => {
  it("accepts a plain session and one with a valid time range", () => {
    expect(sessionProblem(session())).toBeNull();
    expect(sessionProblem(session({ starts: T, ends: T + 1 }))).toBeNull();
  });
  it.each([null, undefined, "x", 4, []])("rejects non-record %j", (v) => {
    expect(sessionProblem(v)).toBe("This is not a session.");
  });
  it("rejects blank, non-string and over-long titles", () => {
    expect(sessionProblem(session({ title: "   " }))).toMatch(/title/);
    expect(sessionProblem(session({ title: 5 }))).toMatch(/title/);
    expect(sessionProblem(session({ title: "x".repeat(LIMITS.title) }))).toBeNull();
    expect(sessionProblem(session({ title: "x".repeat(LIMITS.title + 1) }))).toMatch(/under/);
  });
  it("rejects an unknown kind and a missing author or timestamp", () => {
    expect(sessionProblem(session({ kind: "party" }))).toMatch(/kind/);
    expect(sessionProblem(session({ by: undefined }))).toMatch(/who made it/);
    expect(sessionProblem(session({ at: undefined }))).toMatch(/who made it/);
  });
  it("requires start and end together, in order", () => {
    expect(sessionProblem(session({ starts: T }))).toMatch(/both a start and an end/);
    expect(sessionProblem(session({ ends: T }))).toMatch(/both a start and an end/);
    expect(sessionProblem(session({ starts: T, ends: T }))).toMatch(/times cannot be read/);
    expect(sessionProblem(session({ starts: T + 5, ends: T }))).toMatch(/times cannot be read/);
    expect(sessionProblem(session({ starts: "a", ends: "b" }))).toMatch(/times cannot be read/);
  });
});

describe("itemProblem edge cases", () => {
  it("accepts a card and a vote", () => {
    expect(itemProblem(card())).toBeNull();
    expect(itemProblem({ t: "vote", card: "c1", by: who, at: T })).toBeNull();
  });
  it("rejects non-records and unknown item types", () => {
    expect(itemProblem(null)).toBe("This is not a card.");
    expect(itemProblem(card({ t: "poll" }))).toBe("This is not a card.");
  });
  it("rejects items without an author or time before looking at their type", () => {
    expect(itemProblem(card({ by: null }))).toMatch(/who wrote it/);
    expect(itemProblem({ t: "vote", card: "c1" })).toMatch(/who wrote it/);
  });
  it("enforces card text and lane rules", () => {
    expect(itemProblem(card({ text: "  " }))).toMatch(/Write something/);
    expect(itemProblem(card({ text: 7 }))).toMatch(/Write something/);
    expect(itemProblem(card({ text: "x".repeat(LIMITS.text) }))).toBeNull();
    expect(itemProblem(card({ text: "x".repeat(LIMITS.text + 1) }))).toMatch(/under/);
    expect(itemProblem(card({ lane: "" }))).toMatch(/where it belongs/);
    expect(itemProblem(card({ lane: undefined }))).toMatch(/where it belongs/);
  });
  it("requires a vote to name a card within the id limit", () => {
    expect(itemProblem({ t: "vote", by: who, at: T })).toMatch(/which card/);
    expect(itemProblem({ t: "vote", card: "", by: who, at: T })).toMatch(/which card/);
    expect(itemProblem({ t: "vote", card: "x".repeat(LIMITS.id + 1), by: who, at: T })).toMatch(/which card/);
  });
});

describe("room validators", () => {
  it("ignore the id and delegate to the problem checks", () => {
    expect(validSession("any", session())).toBeNull();
    expect(validSession("any", { nope: 1 })).toBe(sessionProblem({ nope: 1 }));
    expect(validItem("any", card())).toBeNull();
    expect(validItem("any", "junk")).toBe(itemProblem("junk"));
  });
});
