import { describe, expect, it } from "vitest";
import { cleanThought, makeInput, makeKey, PARKED_MAX, parseParked, readFailure, readMade, THOUGHT_MAX, withoutThought, withThought, type Thought } from "../src/parkedThoughts";

const t = (id: string, at = 1): Thought => ({ id, text: `Thought ${id}`, at });
const full = Array.from({ length: PARKED_MAX }, (_, i) => t(String(i), i));

it("keeps one line, trimmed and cut without breaking a character", () => {
  expect(cleanThought("  call \n the  bank ")).toBe("call the bank");
  expect(cleanThought("x".repeat(400))).toHaveLength(THOUGHT_MAX);
  expect(cleanThought(`${"x".repeat(THOUGHT_MAX - 1)}😀`)).toBe("x".repeat(THOUGHT_MAX - 1));
});

it("reads back only thoughts, each once, and never more than it keeps", () => {
  expect(parseParked([t("a"), null, 4, { id: "", text: "x" }, { id: "b", text: "  " }, { id: "c", text: 3 }, t("a"), { id: "d", text: "ok", at: "x" }])).toEqual([t("a"), { id: "d", text: "ok", at: 0 }]);
  for (const bad of [null, undefined, "x", {}]) expect(parseParked(bad)).toEqual([]);
  expect(parseParked([...full, t("last", 99)])).toHaveLength(PARKED_MAX);
});

it("puts a thought in its place by time, once, and refuses one too many instead of dropping another", () => {
  const list = [t("a", 1), t("c", 3)];
  expect(withThought(list, t("b", 2))?.map((x) => x.id)).toEqual(["a", "b", "c"]);
  expect(withThought(list, t("a", 9))).toBe(list);
  expect(withThought(full, t("new", 99))).toBeNull();
  expect(withoutThought(list, "a").map((x) => x.id)).toEqual(["c"]);
  expect(withoutThought(list, "zzz")).toBe(list);
});

it("gives each app what its action takes", () => {
  expect(makeInput("note", "Call the bank", "w")).toEqual({ text: "Call the bank", expectedWorkspace: "w" });
  expect(makeInput("task", "Call the bank", "w")).toEqual({ title: "Call the bank", assignee: "me" });
  const long = "word ".repeat(60).trim(), made = makeInput("task", long, "w");
  expect(String(made.title).length).toBeLessThanOrEqual(200);
  expect(made.notes).toBe(long);
  expect(makeKey("task", "a", 0)).not.toBe(makeKey("note", "a", 0));
});

describe("what Mini's answer means", () => {
  const denied = (detail: object, message = "No.") => ({ status: "denied", error: { code: "conflict", message, detail } });
  it("counts an earlier run that worked as made, and one that failed as free to try again", () => {
    expect(readMade({ status: "ok", output: {} })).toEqual({ is: "made" });
    expect(readMade(denied({ reason: "already_ran", outcome: "ok" }))).toEqual({ is: "made" });
    expect(readMade(denied({ reason: "already_ran", outcome: "error", errorCode: "worker_error" }))).toEqual({ is: "again" });
  });
  it("is not sure when the answer was lost", () => {
    for (const d of [{ reason: "in_progress" }, { reason: "outcome_unknown" }, { reason: "idempotency_key_reused" }, { reason: "already_ran", outcome: "error", errorCode: "timeout" }]) expect(readMade(denied(d))).toMatchObject({ is: "unsure" });
    expect(readFailure(Object.assign(new Error("x"), { code: "network_error" }))).toMatchObject({ is: "unsure" });
  });
  it("says a refusal in its own words, and asks when a rule does", () => {
    expect(readMade(denied({}, "Your rule says no."))).toEqual({ is: "refused", message: "Your rule says no." });
    expect(readFailure(new Error("Priority is required."))).toEqual({ is: "refused", message: "Priority is required." });
    expect(readMade({ status: "pending", request: "req_1" })).toEqual({ is: "ask", request: "req_1" });
    expect(readMade(null)).toEqual({ is: "refused", message: "Mini did not say why." });
  });
});
