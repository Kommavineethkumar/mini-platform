// Bring in from Builder and Canvas (bringSources.ts) against the real Builder and Canvas workers.
import { createTestHost } from "@mini/sdk/testing";
import { describe, expect, it } from "vitest";
import builderWorker from "../../builder/src/worker";
import canvasWorker from "../../canvas/src/worker";
import { ownBoardsKey } from "../../canvas/src/widgets";
import { countWords, emptyWords, readApps, readBoards, Refused, SOURCES, type BringHost, type SourceId } from "../src/bringSources";
import { teamSource } from "../src/cardSource";

const CREATIVE_ACTOR = { kind: "app" as const, appId: "dev.mini.creative" };
const read = (id: SourceId, host: BringHost, q = "") => {
  const s = SOURCES.find((x) => x.id === id);
  if (!s) throw new Error(id);
  return s.read(host, q, () => true, Date.now());
};

describe("Creative Bring in from Builder and Canvas", () => {
  it("lists Builder apps as cards with back-links and keeps them device-local on shared sessions", async () => {
    const builderHost = createTestHost({ actor: CREATIVE_ACTOR });
    const created = await builderHost.run<{ draftId: string; name: string }>(
      builderWorker,
      "builder.draft.create.v1",
      { name: "Launch Tracker", prompt: "Track launch tasks and readiness" },
      { actor: { kind: "user" } },
    );

    const host: BringHost = {
      actions: async () => ({ actions: [{ id: "builder.apps.list.v1" }] }),
      invoke: async (action, input) => ({
        status: "ok",
        output: await builderHost.run(builderWorker, action as never, input as never, { actor: CREATIVE_ACTOR }),
      }),
    };

    const answer = await read("apps", host, "Launch");
    expect(answer.whole).toBe(true);
    expect(answer.found).toHaveLength(1);
    const [card] = answer.found;
    expect(card?.card.text).toBe("Launch Tracker");
    expect(card?.card.source).toMatchObject({
      app: "dev.mini.builder",
      back: { view: "main", params: { project: created.draftId } },
    });
    expect(card?.detail).toContain("Draft");
    // Builder draft links never leak onto shared team session cards.
    expect(card?.card.source && teamSource(card.card.source)).toBeNull();
  });

  it("lists personal Canvas boards with previews, hides team workspaces quietly, and refuses untrusted callers", async () => {
    const canvasHost = createTestHost({ actor: CREATIVE_ACTOR });
    const boardId = "canvas.copy.flow1";
    canvasHost.kv.set(ownBoardsKey(canvasHost.ctx.context.workspace), {
      v: 1,
      boards: [{ id: boardId, title: "Onboarding Flow", at: 1000 }],
    });
    await canvasHost.run(
      canvasWorker,
      "canvas.notes.add.v1",
      { board: boardId, frame: "Signup", notes: ["Verify email"] },
      { actor: { kind: "user" } },
    );

    const host: BringHost = {
      actions: async () => ({ actions: [{ id: "canvas.boards.cards.v1" }] }),
      invoke: async (action, input) => ({
        status: "ok",
        output: await canvasHost.run(canvasWorker, action as never, input as never, { actor: CREATIVE_ACTOR }),
      }),
    };

    const answer = await read("boards", host, "Onboarding");
    expect(answer.whole).toBe(true);
    expect(answer.found).toHaveLength(1);
    const [board] = answer.found;
    expect(board?.card.text).toBe("Onboarding Flow");
    expect(board?.card.source).toMatchObject({
      app: "dev.mini.canvas",
      back: { view: "main", params: { board: boardId } },
    });
    expect(board?.detail).toContain("1 frame");
    expect(board?.detail).toContain("Verify email");
    expect(board?.card.source && teamSource(board.card.source)).toBeNull();

    // In a team workspace, Canvas refuses with conflict and BringIn translates that to Refused so the tab hides cleanly.
    const teamHost: BringHost = {
      actions: async () => ({ actions: [{ id: "canvas.boards.cards.v1" }] }),
      invoke: async (action, input) => ({
        status: "ok",
        output: await canvasHost.run(canvasWorker, action as never, input as never, {
          actor: CREATIVE_ACTOR,
          context: { account: "acc", org: "org", workspace: "ws_team" },
        }),
      }),
    };
    await expect(read("boards", teamHost)).rejects.toBeInstanceOf(Refused);

    // Agents and unrelated apps are refused on canvas.boards.cards.v1.
    await expect(
      canvasHost.run(canvasWorker, "canvas.boards.cards.v1", {}, { actor: { kind: "agent", appId: "dev.mini.agent", runId: "r1" } }),
    ).rejects.toMatchObject({ code: "forbidden" });
    await expect(
      canvasHost.run(canvasWorker, "canvas.boards.cards.v1", {}, { actor: { kind: "app", appId: "dev.mini.recipes" } }),
    ).rejects.toMatchObject({ code: "forbidden" });
  });

  it("drops malformed rows cleanly and formats plain-English wording", () => {
    expect(readApps({ apps: [null, { draftId: "d1" }, { name: "Missing id" }, { draftId: "d2", name: "Good", published: true }], more: 0 })?.found.map((f) => [f.card.text, f.detail]))
      .toEqual([["Good", "Published"]]);
    expect(readBoards({ boards: [null, { id: "main", title: "Personal canvas", shapes: 3, frames: 0 }], more: 1 })?.whole).toBe(false);
    expect(emptyWords("apps", "personal", false)).toBe("No apps in Builder yet.");
    expect(emptyWords("boards", "personal", false)).toBe("No personal boards with shapes in Canvas yet.");
    expect([countWords("apps", 1, false), countWords("boards", 2, true)]).toEqual(["1 app", "2 boards match"]);
  });
});
