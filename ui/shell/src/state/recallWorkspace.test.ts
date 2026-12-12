// Half-remembered in "Search this workspace" (state/recallWorkspace.ts): the scoped search reads only the layouts
// recorded in the workspace in front.
import { describe, expect, it } from "vitest";
import { recallInWorkspace, scopedRecallLabel, scopedRecallTitle } from "./recallWorkspace";
import type { RecallEntry, RecallRecord } from "./layoutRecall";

const entry = (id: string, workspace: string): RecallEntry => ({ id, at: 1, until: 2, workspace, mode: 1, weights: [1], panes: [{ col: 0, appId: "dev.mini.notes", viewId: "main", app: "Notes" }], sig: `${workspace}|${id}` });
const record: RecallRecord = { entries: [entry("a1", "ws-a"), entry("b1", "ws-b"), entry("d1", ""), entry("a2", "ws-a")] };

describe("recallInWorkspace", () => {
  it("keeps only the layouts recorded in that workspace", () => {
    expect(recallInWorkspace(record, "ws-a").entries.map((e) => e.id)).toEqual(["a1", "a2"]);
    expect(recallInWorkspace(record, "ws-c").entries).toEqual([]);
  });
  it("reads the default workspace (an empty id) as one workspace, not as every one", () => {
    expect(recallInWorkspace(record, "").entries.map((e) => e.id)).toEqual(["d1"]);
  });
  it("gives the same record back with no scope, or when every layout is already there", () => {
    expect(recallInWorkspace(record, undefined)).toBe(record);
    const one: RecallRecord = { entries: [entry("a1", "ws-a")] };
    expect(recallInWorkspace(one, "ws-a")).toBe(one);
  });
});

describe("the scoped heading", () => {
  it("names the workspace, or this workspace, and counts for a screen reader", () => {
    expect(scopedRecallTitle("Design")).toBe("What you had open in Design");
    expect(scopedRecallTitle("  ")).toBe("What you had open in this workspace");
    expect(scopedRecallLabel("Design", 1)).toBe("What you had open in Design, 1 result");
    expect(scopedRecallLabel(undefined, 3)).toBe("What you had open in this workspace, 3 results");
  });
});
