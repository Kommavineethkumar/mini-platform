import { expect, it } from "vitest";
import { shorterLine } from "./privacyModel";

const row = (id: string, what: string, pick: number, now: Partial<{ days: number; personDays: number; orgMax: number; orgMin: number }>) => ({ id, what, pick, now: { days: 90, personDays: now.days ?? 90, ...now } });

it("names only what a new time would delete", () => {
  expect(shorterLine([row("history", "browsing history", 90, {})])).toBe("");
  expect(shorterLine([row("history", "browsing history", 0, {})])).toBe("");
  expect(shorterLine([row("history", "browsing history", 30, { days: 0 })])).toBe("Once you save, browsing history older than 30 days is deleted for good within a day.");
  expect(shorterLine([row("transcripts", "chats", 30, {}), row("history", "browsing history", 1, {})])).toBe("Once you save, chats older than 30 days and browsing history older than 1 day are deleted for good within a day.");
});

it("counts the organisation's own rule, as the host does", () => {
  // At most 7 days already: choosing 30 changes nothing.
  expect(shorterLine([row("audit", "activity", 30, { days: 7, personDays: 90, orgMax: 7 })])).toBe("");
  // Kept for at least 60 days: a shorter choice stops there.
  expect(shorterLine([row("audit", "activity", 30, { orgMin: 60 })])).toContain("older than 60 days");
  expect(shorterLine([row("audit", "activity", 30, { days: 60, personDays: 60, orgMin: 60 })])).toBe("");
});

it("says that the conversations someone chose to keep stay", () => {
  expect(shorterLine([row("transcripts", "chats", 30, {})], true)).toMatch(/The older conversations you chose to keep stay\.$/);
  expect(shorterLine([row("history", "browsing history", 30, {})], true)).not.toContain("chose to keep");
});
