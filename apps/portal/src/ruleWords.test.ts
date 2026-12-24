import { expect, it } from "vitest";
import type { RiskRule } from "./policy";
import { actionWords, ruleErrors, ruleWords } from "./ruleWords";

const rule = (over: Partial<RiskRule> = {}): RiskRule => ({ action: "email.send", appliesTo: "Everyone", decision: "admin", routeTo: "approvers", slaMinutes: 240, ...over });

it("says what the agent does, and keeps the name of an action it has no words for", () => {
  expect(actionWords("terminal.run git push")).toBe("Running “git push” in the terminal");
  expect(actionWords("terminal.run.v1")).toBe("Running a command in the terminal");
  expect(actionWords("mail.send invoice")).toBe("Sending mail with “invoice” in it");
  expect(actionWords("files.delete")).toBe("Deleting files");
  expect(actionWords("notes.*")).toBe("Anything in notes");
  for (const plain of ["git push", "platform.command.frob", "*", "*.delete"]) expect(actionWords(plain)).toBe(`“${plain}”`);
});

it("says who answers and how soon, that it is blocked, or that the person decides", () => {
  expect(ruleWords(rule())).toBe("Sending mail needs an approver, answer within 4 hours.");
  expect(ruleWords(rule({ routeTo: "admins", slaMinutes: 1440 }))).toBe("Sending mail needs an admin, answer within 1 day.");
  expect(ruleWords(rule({ decision: "blocked", appliesTo: "Guests" }))).toBe("For Guests: sending mail is blocked.");
  expect(ruleWords(rule({ decision: "member" }))).toBe("Sending mail waits for the person’s own yes.");
  expect(ruleWords(rule({ slaMinutes: Number.NaN }))).toBe("Sending mail needs an approver.");
});

it("finds a missing or repeated action and a time out of range", () => {
  expect(ruleErrors(rule(), [])).toEqual({});
  expect(ruleErrors(rule({ action: "  " }), []).action).toContain("Name what the agent does");
  expect(ruleErrors(rule(), ["email.send"]).action).toContain("already");
  expect(ruleErrors(rule({ slaMinutes: 0 }), []).slaMinutes).toContain("7 days");
  expect(ruleErrors(rule({ slaMinutes: 0, decision: "blocked" }), [])).toEqual({});
});
