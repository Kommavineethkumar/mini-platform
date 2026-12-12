// The People page's network view as plain logic: which view a link opens, live reloads that never pile up, and the
// board a task from the network opens on.
import { describe, expect, it, vi } from "vitest";
import type { NetworkData } from "./network";
import { coalesce, initialView, taskWorkspace } from "./sections/People";

describe("initialView", () => {
  it("opens the view a link asks for, and only the list for guests", () => {
    expect(initialView("network", false)).toBe("network");
    expect(initialView("chart", false)).toBe("chart");
    expect(initialView(undefined, false)).toBe("list");
    expect(initialView("bogus", false)).toBe("list");
    expect(initialView("network", true)).toBe("list");
    expect(initialView("chart", true)).toBe("list");
  });
});

describe("coalesce", () => {
  it("runs a burst of triggers as at most two reloads", async () => {
    let release!: () => void;
    const run = vi.fn(() => new Promise<void>((r) => { release = r; }));
    const trigger = coalesce(run);
    const first = trigger();
    void trigger(); void trigger(); void trigger();
    expect(run).toHaveBeenCalledTimes(1);
    release();
    await Promise.resolve(); await Promise.resolve();
    expect(run).toHaveBeenCalledTimes(2);
    release();
    await first;
    expect(run).toHaveBeenCalledTimes(2);
    const next = trigger();
    expect(run).toHaveBeenCalledTimes(3);
    release();
    await next;
  });

  it("keeps going after a reload fails", async () => {
    const run = vi.fn().mockRejectedValueOnce(new Error("offline")).mockResolvedValue(undefined);
    const trigger = coalesce(run);
    await trigger();
    await trigger();
    expect(run).toHaveBeenCalledTimes(2);
  });
});

describe("taskWorkspace", () => {
  const data = {
    bots: [
      { address: "bot:a", workspaceId: "ws-a", recent: [{ taskId: "t1" }] },
      { address: "bot:b", workspaceId: "ws-b", recent: [] },
      { address: "bot:c", workspaceId: null, recent: [{ taskId: "t3" }] },
    ],
    links: [{ from: "bot:a", to: "bot:b", latest: { taskId: "t2" } }],
  } as unknown as NetworkData;

  it("finds the board of the bot that worked the task, or the bot a link handed it to", () => {
    expect(taskWorkspace(data, "t1")).toBe("ws-a");
    expect(taskWorkspace(data, "t2")).toBe("ws-b");
  });

  it("opens the receiving bot’s board when the originating bot has no workspace", () => {
    const handedOff = { ...data, links: [...data.links, { from: "bot:c", to: "bot:b", latest: { taskId: "t3" } }] } as NetworkData;
    expect(taskWorkspace(handedOff, "t3")).toBe("ws-b");
  });

  it("has no board for an unknown task or a bot outside a workspace", () => {
    expect(taskWorkspace(data, "nope")).toBeNull();
    expect(taskWorkspace(data, "t3")).toBeNull();
  });
});
