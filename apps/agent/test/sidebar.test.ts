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
    expect(e[0]!.actions?.at(-1)).toEqual({ id: "delete", label: "Delete chat", destructive: true });
  });
  it("puts pinned chats first, leaves archived ones out and badges unread ones", () => {
    const e = chatEntries([
      { id: "a", title: "old pinned", updatedAt: 1, lastStatus: "done", pinned: true },
      { id: "b", title: "new", updatedAt: 50, lastStatus: "done", unread: true },
      { id: "c", title: "gone", updatedAt: 99, lastStatus: "done", archived: true },
      { id: "d", title: "open and unread", updatedAt: 40, lastStatus: "done", unread: true },
    ] as any, "d");
    expect(e.map((x) => x.id)).toEqual(["a", "b", "d"]);
    expect(e.find((x) => x.id === "a")!.actions![0]).toEqual({ id: "pin", label: "Unpin" });
    expect(e.find((x) => x.id === "b")!.state?.unread).toBe(true);
    expect(e.find((x) => x.id === "d")!.state?.unread).toBe(false);
  });
  it("marks every chat this view has a run in", () => {
    const e = chatEntries([{ id: "c1", title: "x", updatedAt: 1, lastRunId: "r1", lastStatus: "done" }, { id: "c2", title: "y", updatedAt: 2, lastRunId: "r2", lastStatus: "done" }] as any, undefined, new Set(["c1", "c2"]));
    expect(e.filter((x) => x.kind === "run").map((x) => x.id).sort()).toEqual(["run:r1", "run:r2"]);
  });
  it("marks the chat whose run this view is driving even before its summary says so", () => {
    const e = chatEntries([{ id: "c1", title: "x", updatedAt: 1, lastRunId: "r1", lastStatus: "done" }] as any, undefined, "c1");
    expect(e.map((x) => x.id)).toEqual(["c1", "run:r1"]);
  });
});
