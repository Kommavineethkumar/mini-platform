// @vitest-environment happy-dom
// The film in the real Canvas, written by the real Agent worker: it plays by itself, the person takes over, asks, and is answered.
import { beforeAll, describe, expect, it, vi } from "vitest";
import { act } from "preact/test-utils";

const mocks = vi.hoisted(() => ({
  collab: undefined as unknown,
  params: {} as Record<string, string>,
  commands: new Set<(c: unknown) => void>(),
  handlers: new Map<string, (input: unknown) => unknown>(),
  call: undefined as unknown as (action: string, input: unknown) => Promise<unknown>,
}));
vi.mock("@mini/sdk", async (actual) => {
  const real = await actual<typeof import("@mini/sdk")>();
  const handle = (action: string, fn: (input: unknown) => unknown) => {
    mocks.handlers.set(action, fn);
    return () => { if (mocks.handlers.get(action) === fn) mocks.handlers.delete(action); };
  };
  return {
    ...real,
    mini: {
      get collab() { return mocks.collab; }, get context() { return { workspace: "ws_1" }; }, settings: {},
      get view() { return { params: mocks.params }; }, on(name: string, fn: (c: unknown) => void) {
        if (name !== "command") return () => {};
        mocks.commands.add(fn);
        return () => { mocks.commands.delete(fn); };
      }, handle, duplicate: real.makeDuplicate(() => () => {}),
      call: (action: string, input: unknown) => mocks.call(action, input),
      ui: { setTitle: () => {}, toast: vi.fn() },
      activeInterval: () => () => {},
    },
  };
});
import type { Run } from "../../agent/src/core/types";
import worker from "../../agent/src/worker";
import { boardPane } from "../../agent/src/ui/boardModel";
import { ON, call, fakeCtx, say, type CapArgs } from "../../agent/test/liveboardHost";
import { STEER } from "../src/useFilm";
import { loadEvery } from "../src/late";
import { joinHarness, tick, until } from "./liveboardJoin";

// What is fetched when it is first used is here already; its coming has a test of its own (late.ui.test.tsx).
beforeAll(loadEvery, 60_000);

const join = joinHarness(mocks);
const CHAT = "conv_44444444-aaaa-4bbb-8ccc-000000000004";
const MOVE = {
  goal: "Move a year of orders",
  picture: { parts: [{ id: "orders", kind: "store", title: "Orders" }, { id: "reader", kind: "limit", title: "Reader", value: "At most 8" }], links: [["orders", "reader"]] },
};
const run = (respond: (args: CapArgs, n: number) => Promise<unknown[]> | unknown[]) =>
  worker["agent.ask.v1"]({ prompt: "move the orders", conversationId: CHAT } as never, fakeCtx(respond as never, ON, join.kv, join.toCanvas).ctx as never) as Promise<{ status: string; runId: string }>;
const openBoard = async () => {
  const id = [...join.kv.keys()].find((k) => k.startsWith("run:"))?.slice(4) as string;
  await until("the run has the link", () => !!join.run<Run>(id).liveBoard?.link);
  const params = boardPane(join.run<Run>(id).liveBoard?.link, { session: CHAT }).params;
  await act(async () => { for (const fn of mocks.commands) fn({ name: "view.params", args: params }); });
  await tick(200);
};
const $ = <T extends Element = HTMLElement>(q: string) => join.pane()?.querySelector<T>(q) ?? null;
const bubble = () => $(".board-dock [role=status]")?.textContent ?? "";
const press = async (label: string) => { const b = [...(join.pane()?.querySelectorAll("button") ?? [])].find((x) => x.getAttribute("aria-label") === label || x.textContent === label); if (!b) throw new Error(`no button ${label}`); await act(async () => { b.click(); }); };
const type = async (text: string) => {
  const el = $<HTMLInputElement>(".dock-more input");
  if (!el) throw new Error("no box");
  await act(async () => { el.value = text; el.dispatchEvent(new Event("input", { bubbles: true })); });
  await act(async () => { el.form?.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })); });
};

describe("the film", () => {
  it("plays by itself from the cards, takes what the agent writes, and brings its answer to the board", { timeout: 60_000 }, async () => {
    const steers: unknown[] = [];
    const wasCall = mocks.call;
    mocks.call = async (action, input) => {
      if (action !== STEER) return wasCall(action, input);
      steers.push(input);
      return await worker[STEER](input as never, fakeCtx(() => [], ON, join.kv).ctx as never);
    };
    let seen = "";
    const out = await run(async (args, n) => {
      if (n === 0) return call("t0", "board_draw", { board: MOVE });
      if (n === 1) {
        await openBoard();
        await until("the film shows", () => !!$(".board-dock"));
        // Nothing is written yet, and it explains itself from its cards.
        expect(bubble()).toBe("Move a year of orders.");
        expect($('[aria-label="Pause"]')).not.toBeNull();
        return call("t1", "board_explain", { scenes: [{ id: "why", title: "Eight readers", show: "reader", say: "Eight readers share the work.", simple: "Eight helpers.", more: "Each opens a connection.", weighed: "Twenty would slow the shop.", closeup: { is: "lanes", count: 8 }, source: "https://example.com/docs" }] });
      }
      if (n === 2) {
        await until("the scene is in the film", () => !!$('[aria-label="Go to: Eight readers"]'));
        await press("Go to: Eight readers");
        expect(bubble()).toBe("Eight readers share the work.");
        expect($<HTMLImageElement>(".film-drawing img")?.alt).toContain("8");
        expect($<HTMLAnchorElement>(".dock-bubble a")?.href).toBe("https://example.com/docs");
        await press("Go deeper");
        expect(bubble()).toBe("Each opens a connection.");
        await type("simpler");
        expect(bubble()).toContain("Eight helpers.");
        expect(steers).toEqual([]);
        await type("why not 20?");
        await until("it is on its way", () => bubble().startsWith("I'll answer at my next step"));
        await until("the agent has it", () => steers.length === 1);
        return call("t2", "notes__create__v1", { text: "x" });
      }
      if (n === 3) { seen = JSON.stringify(args.messages); return call("t3", "board_explain", { answer: "Twenty readers would slow the shop down.", show: ["reader"] }); }
      if (n === 4) { await until("the answer is on the board", () => bubble() === "Twenty readers would slow the shop down."); }
      return say("Done.");
    });
    expect(out.status).toBe("done");
    expect(join.refused).toEqual([]);
    expect(steers[0]).toMatchObject({ task: out.runId, text: 'To the board, while it showed "Eight readers": why not 20?' });
    expect(seen).toContain("why not 20?");
    // As an article: every scene, the drawing, and what else was considered.
    await press("Read");
    const article = $(".film-article");
    expect(article?.querySelector("h1")?.textContent).toBeTruthy();
    expect(article?.textContent).toContain("Eight helpers.");
    expect(article?.textContent).toContain("Twenty would slow the shop.");
    expect(article?.querySelectorAll("img.film-figure")).toHaveLength(1);
    await press("Watch");
    expect($(".film-article")).toBeNull();
    // The person takes the board: it stops, and stays where it is.
    await press("Play");
    await act(async () => { $("canvas")?.dispatchEvent(new Event("wheel", { bubbles: true, cancelable: true })); });
    expect($('[aria-label="Play"]')).not.toBeNull();
    // A draft left in the box does not hold the film for ever.
    const draft = $<HTMLInputElement>(".dock-more input");
    await act(async () => { if (draft) { draft.value = "half a"; draft.dispatchEvent(new Event("input", { bubbles: true })); } });
    await press("Hide this");
    expect($(".board-dock")).toBeNull();
    await press("Explain this board");
    expect($(".board-dock")).not.toBeNull();
    expect($("[data-now]")?.getAttribute("style") ?? "").not.toContain("paused");
    // Escape leaves the article.
    await press("Read");
    await act(async () => { $(".film-article")?.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })); });
    expect($(".film-article")).toBeNull();
  });

  it("goes from one scene to the next on its own, and rests at the end", { timeout: 60_000 }, async () => {
    const out = await run(async (_, n) => {
      if (n === 0) return call("t0", "board_draw", { board: { goal: "Go", picture: { parts: [{ id: "a", kind: "store", title: "A" }] } } });
      if (n === 1) { await openBoard(); await until("it has started", () => bubble() === "Go."); await until("it goes on", () => bubble() === "A."); await until("it rests", () => !!$('[aria-label="Play again"]')); }
      return say("Done.");
    });
    expect(out.status).toBe("done");
    expect(bubble()).toBe("A.");
  });

  it("answers in the chat's own words once the work is over", { timeout: 60_000 }, async () => {
    const asked: unknown[] = [];
    const out = await run((_, n) => (n === 0 ? call("t0", "board_draw", { board: MOVE }) : say("Done.")));
    expect(out.status).toBe("done");
    mocks.call = async (action, input) => { asked.push([action, input]); return { text: "Because of the shop.", status: "done" }; };
    await openBoard();
    await until("the film shows", () => !!$(".board-dock"));
    await type("why 8?");
    await until("the answer shows", () => bubble() === "Because of the shop.");
    expect(asked.filter((x) => (x as unknown[])[0] !== "agent.run.get.v1")).toEqual([["agent.ask.v1", { prompt: 'To the board, while it showed "The goal": why 8?', conversationId: CHAT }]]);
    // Two in a row wait for each other, and both are answered.
    let open = 0;
    mocks.call = async (_a, input) => { if (open++) throw new Error("chat_busy"); await new Promise((r) => setTimeout(r, 300)); open = 0; return { text: `On ${(input as { prompt: string }).prompt.slice(-6)}`, status: "done" }; };
    await type("first?"); await type("other?");
    await until("the first is answered", () => bubble() === "On first?");
    await until("the second is answered", () => bubble() === "On other?");
    mocks.call = async () => { throw new Error("gone"); };
    await type("and why not 4?");
    await until("it says so", () => bubble().startsWith("I couldn't reach the agent"));
  });
});
