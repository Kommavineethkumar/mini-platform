// @vitest-environment happy-dom
// Running the agent from its board: the real Agent worker and the real Canvas; Mini's own part (who may answer) is stood in for.
import { describe, expect, it, vi } from "vitest";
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
import type { MiniCollab } from "@mini/sdk";
import { cardOf } from "../src/cards";
import { chatBoard } from "../src/chatBoard";
import type { CanvasRoom } from "../src/collab";
import type { Shape } from "../src/model";
import type { Run } from "../../agent/src/core/types";
import worker from "../../agent/src/worker";
import { boardPane } from "../../agent/src/ui/boardModel";
import { ON, call, fakeCtx, say, type CapArgs } from "../../agent/test/liveboardHost";
import { CANCEL, GET, PAUSE, STEER } from "../src/useRun";
import { TUNE } from "../src/useTune";
import { FORK, MOMENTS } from "../src/WayBar";

const shell = vi.hoisted(() => ({ answer: undefined as unknown as (id: string, reply: { choiceId?: string; text?: string }) => Promise<{ ok: true } | { ok: false; error: string }>, reviewed: [] as string[] }));
vi.mock("../src/askShell", () => ({ askShell: () => ({ answer: (id: string, r: { choiceId?: string }) => shell.answer(id, r), review: (id: string) => { shell.reviewed.push(id); } }) }));
import agentManifest from "../../agent/manifest.json";
import { joinHarness, tick, until, violations, type Schema } from "./liveboardJoin";

// This DOM decodes no pictures: they go as they are, as in a browser that cannot draw them.
vi.stubGlobal("createImageBitmap", undefined);
const join = joinHarness(mocks);
const CHAT = "conv_44444444-aaaa-4bbb-8ccc-000000000004";
const MOVE = {
  goal: "Move a year of orders",
  picture: { parts: [{ id: "orders", kind: "store", title: "Orders" }, { id: "reader", kind: "limit", title: "Reader", value: "At most 8" }], links: [["orders", "reader"]] },
};
type Ask = NonNullable<Parameters<typeof fakeCtx>[5]>;
const OWN = [STEER, PAUSE, CANCEL, GET, TUNE, MOMENTS, FORK] as const;
/** Canvas's calls to the Agent reach the real worker, as Canvas. */
const joined = () => {
  const calls: { action: string; input: Record<string, unknown> }[] = [], was = mocks.call;
  mocks.call = async (action, input) => {
    if (!(OWN as readonly string[]).includes(action)) return was(action, input);
    calls.push({ action, input: input as Record<string, unknown> });
    const ctx = { ...fakeCtx(() => [], ON, join.kv).ctx, actor: { kind: "app", appId: "dev.mini.canvas" } };
    return await (worker as unknown as Record<string, (i: unknown, c: unknown) => Promise<unknown>>)[action](input, ctx);
  };
  return calls;
};
const run = (respond: (args: CapArgs, n: number) => Promise<unknown[]> | unknown[], ask?: Ask) =>
  worker["agent.ask.v1"]({ prompt: "move the orders", conversationId: CHAT } as never, fakeCtx(respond as never, ON, join.kv, join.toCanvas, undefined, ask).ctx as never) as Promise<{ status: string; runId: string }>;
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

const MODELS = { models: [{ id: "m", provider: "host", kind: "openai", default: true, contextWindow: 100_000 }] };
const DRAW = { board: MOVE }, BOARD = chatBoard(CHAT) as string;
const face = () => decodeURIComponent($<HTMLImageElement>(".dock-face img, .dock-back img")?.src ?? "");
const note = () => [...(join.pane()?.querySelectorAll(".run-note") ?? [])].map((n) => n.textContent);
const keys = () => [...(join.pane()?.querySelectorAll(".run-key") ?? [])].map((k) => k.textContent);

describe("running the agent from its board", () => {
  it("a question is on big keys, and a press answers it", { timeout: 60_000 }, async () => {
    joined();
    let settle: (d: { status: "allowed"; answer: { choiceId?: string } }) => void = () => {};
    const answers: unknown[] = [];
    shell.answer = async (id, reply) => { answers.push([id, reply]); settle({ status: "allowed", answer: reply }); return { ok: true }; };
    const out = await run(async (_, n) => {
      if (n === 0) return call("t0", "board_draw", DRAW);
      if (n === 1) { await openBoard(); await until("the pill is there", () => !!$(".board-dock")); return call("t1", "ask_user", { question: "How should new orders get across?", choices: ["As they happen", "Once a night"] }); }
      return say("Done.");
    }, async () => {
      const decided = new Promise<never>((resolve) => { settle = resolve as never; });
      void (async () => {
        await until("the question is on the board", () => !!$(".run-ask"));
        expect($(".run-ask p")?.textContent).toBe("How should new orders get across?");
        expect(keys()).toEqual(["As they happen", "Once a night"]);
        // Put off, it waits behind the face, and comes back.
        await press("Answer later");
        expect($(".run-ask")).toBeNull();
        await press("See its question");
        await press("Once a night");
      })().catch((e) => { settle({ status: "allowed", answer: { choiceId: String(e) } }); });
      return await decided;
    });
    expect(out.status).toBe("done");
    expect(answers).toHaveLength(1);
    expect(answers[0]).toEqual([expect.any(String), { choiceId: expect.not.stringContaining("Error") }]);
    await until("the question is gone", () => !$(".run-ask"));
    expect(join.refused).toEqual([]);
  });

  it("pauses, goes on, and stops", { timeout: 60_000 }, async () => {
    const calls = joined();
    const out = await run(async (_, n) => {
      if (n === 0) return call("t0", "board_draw", DRAW);
      if (n === 1) {
        await openBoard();
        await until("it can be paused", () => !!$('[aria-label="Pause the agent"]'));
        await press("Pause the agent");
        expect(bubble()).toBe("I'll pause after this step.");
        void (async () => { await until("it has paused", () => bubble().startsWith("I've paused.")); await press("Go on"); })();
        return call("t1", "notes__create__v1", { text: "x" });
      }
      if (n === 2) {
        await until("it goes on", () => !!$('[aria-label="Pause the agent"]:not([disabled])'));
        await press("Stop the agent");
        return call("t2", "notes__create__v1", { text: "y" });
      }
      return say("Too far.");
    });
    expect(out.status).toBe("stopped");
    expect(calls.filter((c) => c.action !== GET).map((c) => [c.action, c.input.resume])).toEqual([[PAUSE, undefined], [PAUSE, true], [CANCEL, undefined]]);
    await until("it says that it has stopped", () => bubble().startsWith("I've stopped."));
    expect($('[aria-label="Pause the agent"]')).toBeNull();
  });

  it("what is said about a picked card stands on paper beside it, and is marked once the run has it", { timeout: 60_000 }, async () => {
    const real = mocks.collab as MiniCollab;
    let room: CanvasRoom | undefined, heard = "";
    mocks.collab = { ...real, room: async (name: string, o: never) => { const r = await real.room(name, o); if (name === BOARD) room = r as unknown as CanvasRoom; return r; } };
    await join.closePane(); await join.openPane();
    joined();
    const out = await run(async (args, n) => {
      if (n === 0) return call("t0", "board_draw", DRAW);
      if (n === 1) {
        await openBoard();
        await until("the pill is there", () => !!$(".board-dock"));
        const card = (room?.entries() ?? []).find((e) => cardOf(e.value as unknown as Shape)?.id === "reader");
        await act(async () => { for (const fn of mocks.commands) fn({ name: "view.params", args: { go: card?.id, board: BOARD, ws: "ws_1" } }); });
        await until("the card is picked", () => !!$('[aria-label="Stop talking about Reader"]'));
        await type("use 4");
        await until("the paper is there", () => note().length === 1);
        expect(note()[0]).toBe("use 4Takes it at the next step");
        return call("t1", "notes__create__v1", { text: "x" });
      }
      if (n === 2) { heard = JSON.stringify(args.messages); await until("it is taken", () => note()[0] === "use 4Taken"); }
      return say("Done.");
    });
    expect(out.status).toBe("done");
    expect(JSON.parse(`"${heard.replace(/\\?"/g, "'")}"`)).toContain("To the board, about 'Reader' (reader): use 4");
  });

  it("a helper is put on a card, works there, and its finding stands on the card and reaches the agent; the mark is set on the way", { timeout: 60_000 }, async () => {
    const calls = joined();
    let release: () => void = () => {}, heard = "", main = 0;
    const helping = new Promise<void>((r) => { release = r; });
    const made = fakeCtx((async (args: CapArgs) => {
      if (JSON.stringify(args.messages).includes("Another agent works on this task")) { await helping; return say("Eight is too many. Use four."); }
      const mine = main++;
      if (mine === 0) return call("t0", "board_draw", DRAW);
      if (mine === 1) {
        await openBoard();
        await until("its helpers are there", () => !!$('[aria-label="Helpers"]') && !!$('[aria-label^="Memory"]'));
        await press("Helpers"); await press("Violet helper"); await press("Put it on Reader");
        await until("it stands on the card", () => $(".tune-helper")?.dataset.state === "waiting");
        await act(async () => { $<HTMLButtonElement>('[aria-label^="Memory"]')?.click(); });
        await act(async () => { $("[role=slider]")?.dispatchEvent(new KeyboardEvent("keydown", { key: "End", bubbles: true })); });
        await until("the mark is on its way", () => calls.some((c) => c.input.compactAt === 90));
        return call("t1", "notes__list__v1", {});
      }
      if (mine === 2) {
        await until("it works there", () => $(".tune-helper")?.dataset.state === "working");
        release();
        return call("t2", "notes__list__v1", {});
      }
      heard = JSON.stringify(args.messages);
      return say("Done.");
    }) as never, ON, join.kv, join.toCanvas);
    const cap = made.ctx.cap.bind(made.ctx);
    made.ctx.cap = (async (c: string, op: string, a: CapArgs) => (c === "model" && op === "models" ? MODELS : cap(c, op, a))) as never;
    const out = await (worker["agent.ask.v1"]({ prompt: "move the orders", conversationId: CHAT } as never, made.ctx as never) as Promise<{ status: string }>);
    expect(out.status).toBe("done");
    await until("what it found is on the card", () => $(".tune-helper")?.dataset.state === "done");
    expect($(".tune-says p")?.textContent).toBe("Eight is too many. Use four.");
    expect(heard).toContain("Eight is too many. Use four.");
    expect(join.run<Run>([...join.kv.keys()].find((k) => k.startsWith("run:"))!.slice(4)).tune).toMatchObject({ mark: 90 });
    expect(join.refused).toEqual([]);
  });

  it("a picture dropped on a card reaches the model, and a helper's question is answered on the board", { timeout: 60_000 }, async () => {
    const calls = joined(), steerInput = (agentManifest.actions as unknown as { id: string; input: Schema }[]).find((a) => a.id === STEER)!.input;
    let settle: (d: { status: "allowed"; answer: { choiceId?: string } }) => void = () => {}, heard = "", main = 0, helper = 0;
    const answers: string[] = [];
    shell.answer = async (id, reply) => { answers.push(id); settle({ status: "allowed", answer: reply }); return { ok: true }; };
    const made = fakeCtx((async (args: CapArgs) => {
      if (JSON.stringify(args.messages).includes("Another agent works on this task")) return helper++ === 0 ? call("q0", "ask_user", { question: "Which shop first?", choices: ["Pune", "Delhi"] }) : say("Pune has 40 orders.");
      const mine = main++;
      if (mine === 0) return call("t0", "board_draw", DRAW);
      if (mine === 1) {
        await openBoard();
        await until("its helpers are there", () => !!$('[aria-label="Helpers"]'));
        const stage = $(".stage") as HTMLElement, e = new Event("drop", { bubbles: true, cancelable: true });
        Object.assign(e, { clientX: -9999, clientY: -9999, dataTransfer: { types: ["Files"], files: [new File([new Uint8Array([0x89, 0x50, 0x4e, 0x47])], "table.png", { type: "image/png" })], getData: () => "" } });
        await act(async () => { stage.dispatchEvent(e); });
        await until("the picture is on its way", () => calls.some((c) => c.action === STEER));
        await press("Helpers"); await press("Violet helper"); await press("Put it on Reader");
        await until("the helper is asked for", () => calls.some((c) => c.input.helper));
        return call("t1", "notes__list__v1", {});
      }
      heard = JSON.stringify(args.messages);
      return mine === 2 ? call("t2", "notes__list__v1", {}) : say("Done.");
    }) as never, ON, join.kv, join.toCanvas, undefined, async () => {
      const decided = new Promise<never>((resolve) => { settle = resolve as never; });
      void (async () => {
        await until("the helper's question is on the board", () => $(".run-who")?.textContent === "Helper on Reader");
        expect($(".run-ask p")?.textContent).toBe("Which shop first?");
        expect($(".tune-helper")?.dataset.state).toBe("asking");
        await press("Pune");
      })().catch((e) => { settle({ status: "allowed", answer: { choiceId: String(e) } }); });
      return await decided;
    });
    const cap = made.ctx.cap.bind(made.ctx);
    made.ctx.cap = (async (c: string, op: string, a: CapArgs) => (c === "model" && op === "models" ? MODELS : cap(c, op, a))) as never;
    const out = await (worker["agent.ask.v1"]({ prompt: "move the orders", conversationId: CHAT } as never, made.ctx as never) as Promise<{ status: string }>);
    expect(out.status).toBe("done");
    expect(calls.filter((c) => c.action === STEER).flatMap((c) => violations(steerInput, c.input))).toEqual([]);
    expect(heard).toContain('"type":"image","mediaType":"image/png","data":"iVBORw=="');
    expect(answers).toHaveLength(1);
    await until("what the helper found is on the card", () => $(".tune-helper")?.dataset.state === "done");
    expect($(".tune-says p")?.textContent).toBe("Pune has 40 orders.");
    expect($(".run-ask")).toBeNull();
    expect(join.refused).toEqual([]);
  });

  it("stops at a cable where the person put a stop point, and goes on when it is let past", { timeout: 60_000 }, async () => {
    const calls = joined();
    let settle: (d: { status: "allowed"; answer: { choiceId?: string } }) => void = () => {}, heard = "";
    shell.answer = async (_, reply) => { settle({ status: "allowed", answer: reply }); return { ok: true }; };
    const out = await run(async (args, n) => {
      if (n === 0) return call("t0", "board_draw", DRAW);
      if (n === 1) {
        await openBoard();
        await until("its stops are there", () => !!$('[aria-label="Where it stops and asks you"]'));
        await press("Where it stops and asks you"); await press("Stop between Orders and Reader");
        expect($(".stop-point[data-state=shut]")).not.toBeNull();
        return call("t1", "notes__list__v1", {});
      }
      if (n === 2) return call("t2", "board_gate", { gate: "orders>reader", did: "Read the table: a year of orders.", next: "Set the reader up." });
      heard = JSON.stringify(args.messages);
      await until("it was let past", () => !!$(".stop-point[data-state=open]"));
      return say("Done.");
    }, async () => {
      const decided = new Promise<never>((resolve) => { settle = resolve as never; });
      void (async () => {
        await until("it asks at the cable", () => !!$(".run-ask") && !!$(".stop-point[data-state=asking]"));
        expect($(".run-ask p")?.textContent).toContain("Read the table: a year of orders.");
        await press("Go on");
      })().catch((e) => { settle({ status: "allowed", answer: { choiceId: String(e) } }); });
      return await decided;
    });
    expect(out.status).toBe("done");
    expect(calls.filter((c) => c.action === TUNE).map((c) => c.input.gate)).toEqual([{ from: "orders", to: "reader", title: "Reader", on: true }]);
    expect(heard).toContain("Go on");
    expect(join.refused).toEqual([]);
  });

  it("another way from an earlier moment starts in a chat of its own, with the board as it was", { timeout: 60_000 }, async () => {
    const calls = joined(), inner = mocks.call;
    let other = "", first = "";
    mocks.call = async (action, input) => {
      if (action !== "agent.ask.v1") return inner(action, input);
      other = (input as { conversationId: string }).conversationId;
      return worker["agent.ask.v1"](input as never, fakeCtx(((a: CapArgs) => { first ||= JSON.stringify(a.messages); return say("Done."); }) as never, ON, join.kv, join.toCanvas).ctx as never);
    };
    await run(async (_, n) => {
      if (n === 0) return call("t0", "board_draw", DRAW);
      if (n === 1) { await openBoard(); await until("the pill is there", () => !!$(".board-dock")); return call("t1", "notes__list__v1", {}); }
      return say("Done.");
    });
    // The board is recorded once it has been quiet for a moment.
    await until("it can look back", () => !!$('[aria-label="Look back"]'));
    await tick(9000);
    await press("Look back");
    await until("it says what it was doing", () => !!$(".way-bar"));
    await press("Try another way from here");
    const el = $<HTMLInputElement>(".way-bar input") as HTMLInputElement;
    await act(async () => { el.value = "Use one export"; el.dispatchEvent(new Event("input", { bubbles: true })); });
    await act(async () => { el.form?.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })); });
    await until("the new chat's board is on show", () => !!other && !$(".canvas-history") && !!$(".board-dock"));
    expect(other).not.toBe(CHAT);
    expect(first).toContain("Use one export");
    expect(calls.map((c) => c.action)).toContain(FORK);
    const made = [...join.kv.entries()].flatMap(([k, v]) => (k.startsWith("run:") && (v as Run).conversationId === other ? [(v as Run).liveBoard] : []))[0];
    expect(made).toMatchObject({ board: { session: other }, lastApply: { applied: true }, doc: { board: { picture: { parts: [{ id: "orders" }, { id: "reader" }] } } } });
    expect($(".canvas-app")?.textContent).toContain(MOVE.goal);
  });
});
