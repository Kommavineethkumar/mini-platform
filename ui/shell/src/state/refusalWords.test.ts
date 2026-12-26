import { describe, expect, it } from "vitest";
import type { Decision } from "@mini/types";
import { HostError } from "../api/client";
import { decideRefusal } from "./trustModel";
import { keptAfter, narrowDecisions, refusalWords } from "./refusalWords";

const refused = (reason: string) => new HostError(400, { code: "invalid_input" as never, message: "lasting_needs_ledger: refused", detail: { reason } });
const r = (reason: string) => decideRefusal(refused(reason))!;
const plain = (e: unknown) => (e instanceof Error ? e.message : String(e));

describe("refusalWords", () => {
  it("says a refused decision in the card's own words", () => {
    expect(refusalWords(refused("blocked"), plain)).toBe("Mini won't let anything spend without a stated amount. This can only be declined.");
    expect(refusalWords(refused("stained"), plain)).toBe("This has text from other sites, so it can only be allowed once.");
    expect(refusalWords(refused("lasting_needs_ledger"), plain)).toContain("A lasting permission for this is added in Settings");
  });
  it("leaves any other error to the usual message", () => {
    expect(refusalWords(new Error("offline"), plain)).toBe("offline");
    expect(refusalWords(refused("some_new_reason"), plain)).toBe("lasting_needs_ledger: refused");
  });
});

describe("keptAfter", () => {
  it("always keeps Don't allow and answers", () => {
    for (const reason of ["blocked", "stained", "task_yes_not_offered"]) {
      expect(keptAfter("deny", [r(reason)])).toBe(true);
      expect(keptAfter("answer", [r(reason)])).toBe(true);
    }
  });
  it("drops what a refusal leaves out, every task yes alike", () => {
    expect(keptAfter("allow_once", [r("blocked")])).toBe(false);
    expect(keptAfter("allow_once", [r("stained")])).toBe(true);
    for (const d of ["allow_task", "allow_task_site", "allow_task_where", "allow_always"] as Decision[]) expect(keptAfter(d, [r("stained")])).toBe(false);
    expect(keptAfter("allow_task", [r("lasting_needs_ledger")])).toBe(true);
    expect(keptAfter("allow_always", [r("lasting_needs_ledger")])).toBe(false);
  });
  it("adds refusals up", () => {
    expect(keptAfter("allow_task", [r("lasting_needs_ledger")])).toBe(true);
    expect(keptAfter("allow_task", [r("lasting_needs_ledger"), r("task_yes_needs_place")])).toBe(false);
    expect(keptAfter("allow_task", [])).toBe(true);
  });
});

describe("narrowDecisions", () => {
  const list = [
    { decision: "deny" as Decision, label: "Deny" }, { decision: "allow_once" as Decision, label: "Allow once" },
    { decision: "allow_task" as Decision, label: "Allow for this task", primary: true }, { decision: "allow_always" as Decision, label: "Always allow" },
  ];
  it("keeps everything with no refusal", () => {
    expect(narrowDecisions(list, [])).toEqual(list);
  });
  it("moves the primary to Allow once when the primary went", () => {
    const left = narrowDecisions(list, [r("task_yes_not_offered")]);
    expect(left.map((d) => d.decision)).toEqual(["deny", "allow_once"]);
    expect(left.find((d) => d.primary)?.decision).toBe("allow_once");
  });
  it("never makes Don't allow primary", () => {
    const left = narrowDecisions(list, [r("blocked")]);
    expect(left.map((d) => d.decision)).toEqual(["deny"]);
    expect(left.some((d) => d.primary)).toBe(false);
  });
});
