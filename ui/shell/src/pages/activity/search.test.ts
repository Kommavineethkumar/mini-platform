// What a search in Activity finds, and what the log says of a reminder that was set.
import { describe, expect, it } from "vitest";
import type { ActivityEvent } from "@mini/types";
import { applyFilter, eventLine, exactly } from "./logic";
import { EVERYTHING, suggestName } from "./views";

const NOW = Date.now();
const ev = (id: string, summary: string, more: Partial<ActivityEvent> = {}) => ({ id, at: NOW - 1000, kind: "action.invoke", actor: { kind: "user" }, appId: "dev.mini.notes", summary, result: "ok", detail: {}, ...more }) as ActivityEvent;
const log = [ev("a", "You: Create a note"), ev("b", "You: Create a task", { appId: "dev.mini.teamboard" }), ev("c", "Mini's agent: Read a file"), ev("d", "You: Open the file reader")];
const found = (q: string) => applyFilter(log, { ...EVERYTHING, q }).map((e) => e.id);

describe("a search in Activity", () => {
  it("finds the words in any order, wherever they stand", () => {
    expect(found("note create")).toEqual(["a"]);
    expect(found("teamboard create")).toEqual(["b"]);
    expect(found("create")).toEqual(["a", "b"]);
    expect(found("  ")).toHaveLength(4);
    expect(found("create nothing")).toEqual([]);
    // A number or a letter is a word of its own, and what is no letter is looked for as it is.
    const more = [ev("x14y", "You: List reminders", { task: "run_a14b" }), ev("n", "You: Reminder number 14")];
    expect(applyFilter(more, { ...EVERYTHING, q: "reminder 14" }).map((e) => e.id)).toEqual(["n"]);
    for (const q of ["note (", "a *", "- [", "\\ note"]) expect(() => found(q)).not.toThrow();
  });
  it("finds words between quotation marks as they stand, as More like this asks", () => {
    expect(found("read file")).toEqual(["c", "d"]);
    expect(found(exactly("Read a file"))).toEqual(["c"]);
    expect(found("“create a note”")).toEqual(["a"]);
    // The second mark is not typed yet.
    expect(found('"create a n')).toEqual(["a"]);
    expect(exactly("Create")).toBe("Create");
  });
  it("a kept search is named without a second pair of marks", () => {
    expect(suggestName({ ...EVERYTHING, q: '"Read a file"' }, "", "")).toBe("“Read a file”");
  });
});

describe("a reminder that was set", () => {
  const line = (summary: string) => eventLine({ kind: "schedule.set", action: "platform.reminder.fire.v1", appId: "dev.mini.platform", actor: { kind: "user" }, summary }, {});
  it("is not said to repeat because of how long Mini waits for it", () => {
    expect(line("Platform tools scheduled Tea and biscuits (Every minute)")).toBe("Reminder set: Tea and biscuits");
    expect(line("Platform tools scheduled 10-minute timer is up (Every 10 minutes)")).toBe("Timer set: 10-minute timer");
    expect(line("Platform tools scheduled Stand-up (Daily at 09:15)")).toBe("Reminder set: Stand-up (Daily at 09:15)");
  });
});
