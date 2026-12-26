import { describe, expect, it } from "vitest";
import { createTestHost } from "@mini/sdk/testing";
import worker, { type CanvasActions } from "../src/worker";
import { AGENT_KEY } from "../src/agentBoards";
import { ownBoardsKey } from "../src/widgets";

type Out<K extends keyof CanvasActions> = CanvasActions[K]["output"];

describe("Canvas opt-in headless Agent board actions", () => {
  it("refuses Agent by default when agentBoards is off, and refuses team workspaces", async () => {
    const host = createTestHost();
    await expect(
      host.run(worker, "canvas.boards.list.v1", {}, { actor: { kind: "agent", appId: "dev.mini.agent", runId: "r1" } }),
    ).rejects.toMatchObject({ code: "forbidden" });

    await expect(
      host.run(
        worker,
        "canvas.boards.list.v1",
        {},
        {
          actor: { kind: "agent", appId: "dev.mini.agent", runId: "r1" },
          settings: { [AGENT_KEY]: true },
          context: { account: "acc-1", org: "org-1", workspace: "ws-team" },
        },
      ),
    ).rejects.toMatchObject({ code: "conflict" });

    // Other apps are never let in even when agentBoards is enabled.
    await expect(
      host.run(
        worker,
        "canvas.boards.list.v1",
        {},
        {
          actor: { kind: "app", appId: "dev.mini.other" },
          settings: { [AGENT_KEY]: true },
        },
      ),
    ).rejects.toMatchObject({ code: "forbidden" });
  });

  it("adds sticky notes in a frame, lists & summarizes the board, and undoes cleanly", async () => {
    const host = createTestHost();
    const agentOpts = {
      actor: { kind: "agent" as const, appId: "dev.mini.agent", runId: "r1" },
      settings: { [AGENT_KEY]: true },
    };

    const empty = await host.run<Out<"canvas.boards.list.v1">>(worker, "canvas.boards.list.v1", {}, agentOpts);
    expect(empty.boards).toEqual([]);

    const added = await host.run<Out<"canvas.notes.add.v1">>(
      worker,
      "canvas.notes.add.v1",
      {
        frame: "Launch risks",
        notes: ["Check billing webhook", { text: "Verify offline mode", color: "ok" }],
      },
      agentOpts,
    );
    expect(added.board.id).toBe("main");
    expect(added.frame?.title).toBe("Launch risks");
    expect(added.notes).toHaveLength(2);
    expect(added.open.params.go).toBeTruthy();

    const listed = await host.run<Out<"canvas.boards.list.v1">>(worker, "canvas.boards.list.v1", { query: "webhook" }, agentOpts);
    expect(listed.boards).toHaveLength(1);
    expect(listed.boards[0]?.preview).toContain("Check billing webhook");

    const summary = await host.run<Out<"canvas.board.summary.v1">>(worker, "canvas.board.summary.v1", { board: "main" }, agentOpts);
    expect(summary.frames).toHaveLength(1);
    expect(summary.frames[0]?.title).toBe("Launch risks");
    expect(summary.frames[0]?.notes.map((n) => n.text)).toEqual(["Check billing webhook", "Verify offline mode"]);
    expect(summary.private).toBe(true);

    const undone = await host.run<Out<"canvas.notes.undo.v1">>(worker, "canvas.notes.undo.v1", added.undo.input, agentOpts);
    expect(undone).toEqual({ removed: true });

    const afterUndo = await host.run<Out<"canvas.boards.list.v1">>(worker, "canvas.boards.list.v1", {}, agentOpts);
    expect(afterUndo.boards).toEqual([]);
  });

  it("refuses undo with conflict if a note was edited since", async () => {
    const host = createTestHost();
    const agentOpts = {
      actor: { kind: "agent" as const, appId: "dev.mini.agent", runId: "r1" },
      settings: { [AGENT_KEY]: true },
    };
    const added = await host.run<Out<"canvas.notes.add.v1">>(
      worker,
      "canvas.notes.add.v1",
      { frame: "Draft notes", notes: ["Initial text"] },
      agentOpts,
    );
    const noteId = added.notes[0]?.id;
    expect(noteId).toBeTruthy();
    if (!noteId) return;

    // Simulate the person editing that sticky note on the board.
    const key = `collab/v1/p/canvas/e/${noteId}`;
    const existing = host.kv.get(key) as { value: Record<string, unknown>; seq: number; by: string; at: number };
    host.kv.set(key, { ...existing, seq: existing.seq + 1, value: { ...existing.value, text: "Person edited this" } });

    await expect(host.run(worker, "canvas.notes.undo.v1", added.undo.input, agentOpts)).rejects.toMatchObject({
      code: "conflict",
    });

    const summary = await host.run<Out<"canvas.board.summary.v1">>(worker, "canvas.board.summary.v1", { board: "main" }, agentOpts);
    expect(summary.frames[0]?.notes[0]?.text).toBe("Person edited this");
  });

  it("hides hidden shapes and reads flowchart links on named personal boards", async () => {
    const host = createTestHost();
    const boardId = "canvas.copy.roadmap";
    host.kv.set(ownBoardsKey(host.ctx.context.workspace), {
      v: 1,
      boards: [{ id: boardId, title: "Product Roadmap", at: 1000 }],
    });
    host.kv.set(`collab/v1/p/${boardId}/e/u:1`, {
      seq: 1,
      by: "me",
      at: 1000,
      value: { kind: "rect", parent: { id: "root", pos: "a" }, x: 0, y: 0, w: 160, h: 80, rot: 0, fill: "neutral", stroke: "neutral", text: "Plan" },
    });
    host.kv.set(`collab/v1/p/${boardId}/e/u:2`, {
      seq: 2,
      by: "me",
      at: 1001,
      value: { kind: "rect", parent: { id: "root", pos: "b" }, x: 240, y: 0, w: 160, h: 80, rot: 0, fill: "neutral", stroke: "neutral", text: "Ship" },
    });
    host.kv.set(`collab/v1/p/${boardId}/e/u:3`, {
      seq: 3,
      by: "me",
      at: 1002,
      value: { kind: "sticky", parent: { id: "root", pos: "c" }, x: 480, y: 0, w: 160, h: 80, rot: 0, fill: "neutral", stroke: "neutral", text: "Secret hidden note", hidden: true },
    });
    host.kv.set(`collab/v1/p/${boardId}/e/u:4`, {
      seq: 4,
      by: "me",
      at: 1003,
      value: { kind: "connector", parent: { id: "root", pos: "d" }, from: { shape: "u:1", side: "right" }, to: { shape: "u:2", side: "left" }, route: "elbow", fromHead: "none", toHead: "arrow", stroke: "neutral", text: "ready" },
    });

    const summary = await host.run<Out<"canvas.board.summary.v1">>(
      worker,
      "canvas.board.summary.v1",
      { board: "Product Roadmap" },
      { actor: { kind: "agent", appId: "dev.mini.agent", runId: "r1" }, settings: { [AGENT_KEY]: true } },
    );
    expect(summary.board.id).toBe(boardId);
    expect(summary.notes.map((n) => n.text)).toEqual(["Plan", "Ship"]);
    expect(summary.links).toEqual([{ from: "Plan", to: "Ship", label: "ready" }]);
    expect(JSON.stringify(summary)).not.toContain("Secret hidden note");
  });
});
