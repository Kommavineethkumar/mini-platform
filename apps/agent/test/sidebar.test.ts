import { describe, expect, it } from "vitest";
import { chatEntries } from "../src/ui/sidebar";

describe("sidebar entries", () => {
  it("publishes chats newest first and nests a live run under its chat", () => {
    const e = chatEntries([
      { id: "c1", title: "Find flights", updatedAt: 10, lastRunId: "r1", lastStatus: "done" },
      { id: "c2", title: "Summarise PRs", updatedAt: 20, lastRunId: "r2", lastStatus: "running" },
      { id: "c3", title: "", updatedAt: 5, lastRunId: "r3", lastStatus: "waiting" },
    ] as any, "c1");
    expect(e.map((x) => [x.id, x.kind, x.title, x.parentId ?? null])).toEqual([
      ["c2", "chat", "Summarise PRs", null],
      ["run:r2", "run", "Working…", "c2"],
      ["c1", "chat", "Find flights", null],
      ["c3", "chat", "New chat", null],
      ["run:r3", "run", "Needs your approval", "c3"],
    ]);
    expect(e[0]!.state).toEqual({ active: false, agent: true, unread: false });
    expect(e[2]!.state?.active).toBe(true);
    expect(e[1]!.state).toEqual({ agent: true, loading: true });
    expect(e[4]!.state).toEqual({ agent: true, loading: false });
    expect(e[0]!.actions?.[0]).toEqual({ id: "delete", label: "Delete chat", destructive: true });
  });
  it("marks the chat whose run this view is driving even before its summary says so", () => {
    const e = chatEntries([{ id: "c1", title: "x", updatedAt: 1, lastRunId: "r1", lastStatus: "done" }] as any, undefined, "c1");
    expect(e.map((x) => x.id)).toEqual(["c1", "run:r1"]);
  });
});
