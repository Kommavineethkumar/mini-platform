import { describe, expect, it } from "vitest";
import type { FanoutChild, Step } from "../src/core/types";
import { familySummary } from "../src/ui/run/model";

const tool = (id: string, extra: Partial<Step> = {}): Step => ({ id, kind: "tool", name: "files.read.v1", status: "done", ...extra }) as Step;
const child = (id: string): FanoutChild => ({ id, subRunId: `r_${id}`, task: `task ${id}`, status: "done", startedAt: 0 }) as FanoutChild;

describe("familySummary", () => {
  it("counts one call that fans out to sub-agents as that many sub-tasks", () => {
    expect(familySummary([tool("p", { name: "agent.delegate.parallel.v1", virtualKind: "fanout", children: [child("t1"), child("t2")] } as Partial<Step>)])).toBe("2 sub-tasks");
    expect(familySummary([tool("d", { virtual: "delegate" } as Partial<Step>)])).toBe("1 sub-task");
  });
});
