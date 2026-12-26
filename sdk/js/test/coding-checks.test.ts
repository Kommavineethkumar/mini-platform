// What `coding.checks` lets through: whole entries, ids and commands a person could see, and nothing that throws.
import { expect, it } from "vitest";
import { parseCheckResult, parseChecks, parseFollow } from "../src/codingChecks";

const CHECK = { chat: "conv_1", command: "npm test", folder: "/w", running: false, last: { startedAt: 1, endedAt: 2, exit: 1, errors: 2 } };
it("reads a state and drops what is not whole", () => {
  expect(parseChecks({ v: 1, checks: [CHECK, { ...CHECK, chat: "a b" }, { ...CHECK, command: "a\nb" }, null] })).toEqual([CHECK]);
  expect(parseChecks({ v: 1, checks: [{ ...CHECK, last: { exit: 0 }, folder: 4 }] })).toEqual([{ ...CHECK, folder: "", last: null }]);
  for (const v of [null, 1, {}, { v: 2, checks: [CHECK] }, { v: 1, checks: "x" }]) expect(parseChecks(v)).toEqual([]);
});
it("follows only a command, a session and a chat that are ones", () => {
  const ok = { chat: "conv_1", command: "npm test", session: "s1", since: 5, cwd: "/w" };
  expect(parseFollow({ ...ok, extra: 1 })).toEqual(ok);
  for (const bad of [{ chat: "" }, { command: "a\u202eb" }, { session: 4 }, { since: -1 }, { cwd: "/w\n" }]) expect(parseFollow({ ...ok, ...bad })).toBeNull();
});
it("a result is text for the message box, or why there is none", () => {
  expect(parseCheckResult({ ok: true, prompt: "It still fails.", attachment: { kind: "page", title: "t", text: "x", from: 1 } })).toEqual({ ok: true, prompt: "It still fails.", attachment: { kind: "terminal", title: "t", text: "x" } });
  expect(parseCheckResult(null)).toMatchObject({ ok: false });
});
