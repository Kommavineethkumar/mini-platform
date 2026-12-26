// Asking for a drawing in words: a chat on Chat moves to Canvas only then, and wherever the model looks for a way to draw
// (the Canvas app's own tools, which only read) it is told which tool draws.
import { readFileSync } from "node:fs";
import { afterEach, describe, expect, it, vi } from "vitest";
import { capabilityGuide } from "@mini/types";
import { requestBoard } from "../src/core/liveboard/inbox";
import { APPLY_ACTION, type LiveBoardOptions } from "../src/core/liveboard/types";
import { liveBoardOptions } from "../src/core/liveboard/view";
import { runTurn } from "../src/core/loop";
import type { ActionInfo, CompleteRequest } from "../src/core/types";
import { action, done, FakePlatform, opts, text, tool, type Script } from "./fake";

// The Canvas app as it ships, among enough other actions that the model has to load an app's tools before it sees them.
const CANVAS = (JSON.parse(readFileSync(new URL("../../canvas/manifest.json", import.meta.url), "utf8")).actions as { id: string; sideEffect: never }[])
  .map((a) => ({ ...action(a.id, a.sideEffect), ...a, appId: "dev.mini.canvas", appName: "Canvas" })) as unknown as ActionInfo[];
const MANY = Array.from({ length: 60 }, (_, i) => action(`notes.thing${i}.v1`));
const ASK = "Draw how a database index works on the canvas, I want to learn it";
const PICTURE = { board: { title: "How an index works", goal: "Learn how an index finds a row", picture: { title: "One query", parts: [{ id: "q", kind: "part", title: "A query" }, { id: "i", kind: "part", title: "The index" }], links: [["q", "i"]] } } };

function platform(script: Script[], Platform = FakePlatform) {
  const p = new Platform({ actions: [...MANY, ...CANVAS], script });
  p.invokeImpl = (a) => ({ status: "ok", output: a === APPLY_ACTION ? { applied: true, frame: "frame_1", link: "mini://canvas/frame_1" } : { kits: [], using: null } });
  return p;
}
const drawn = (p: FakePlatform) => p.invocations.filter((i) => i.action === APPLY_ACTION).length;
const names = (r: CompleteRequest) => (r.tools ?? []).map((t) => t.name).filter((n) => /^(board|canvas)_/.test(n));
const said = (r: CompleteRequest) => JSON.stringify(r.messages.at(-1));
const chat = (more: Partial<LiveBoardOptions> = {}): LiveBoardOptions => ({ mode: "ask", asks: true, ...more });
const look: Script = [tool("t1", "activate_tools", { namespaces: ["canvas"] }), done("tool_use")];
const end: Script = [text("Here it is."), done()];

describe("a chat on Chat, asked in words for a drawing", () => {
  it("has one small tool for it, and no way to draw before that", async () => {
    const p = platform([end]);
    const r = await runTurn(p, { text: "What is 2+2?", options: opts({ liveBoard: chat() }) });
    expect(names(p.requests[0])).toEqual(["board_open"]);
    expect(p.requests[0].system).toMatch(/board_open[^.]*only when the person asks/i);
    expect(r.run.liveBoard).toBeUndefined();
    expect(r.conversation.canvas).toBeUndefined();
    expect(drawn(p)).toBe(0);
  });

  it("moves to Canvas as the switch does, and then draws and explains", async () => {
    const p = platform([[tool("t1", "board_open", {}), done("tool_use")], [tool("t2", "board_draw", PICTURE), done("tool_use")], end]);
    const r = await runTurn(p, { text: ASK, options: opts({ liveBoard: chat() }) });
    expect(names(p.requests[1])).toEqual(expect.arrayContaining(["board_draw", "board_explain", "board_respond"]));
    expect(names(p.requests[1])).not.toContain("board_open");
    expect(said(p.requests[1])).toContain("board_draw");
    expect(r.conversation.canvas).toBe(true);
    expect(r.run.liveBoard).toMatchObject({ on: true, startedBy: "person" });
    expect(JSON.stringify(r.run.liveBoard?.doc.board)).toContain("The index");
    expect(drawn(p)).toBeGreaterThan(0);
  });

  it("works too in a chat the person had moved back to Chat", async () => {
    const p = platform([[tool("t1", "board_open", {}), done("tool_use")], end]);
    const r = await runTurn(p, { text: ASK, options: opts({ liveBoard: chat({ canvas: false, mode: "auto" }) }) });
    expect(r.conversation.canvas).toBe(true);
    expect(r.run.liveBoard?.on).toBe(true);
  });

  it("does not come back in a task whose board the person switched off", async () => {
    let id = "";
    const p = platform([
      async () => {
        id = ([...(p.store as unknown as { data: Map<string, unknown> }).data.keys()].find((k) => k.startsWith("run:")) ?? "").slice(4);
        await requestBoard(p.store, id, { cmd: "close", at: Date.now() + 1000 });
        return [tool("t1", "notes__thing1__v1", {}), done("tool_use")];
      },
      [tool("t2", "board_open", {}), done("tool_use")],
      end,
    ]);
    const r = await runTurn(p, { text: "Go on", options: opts({ liveBoard: chat() }) });
    expect(names(p.requests[1])).toEqual([]);
    expect(r.run.liveBoard?.on).not.toBe(true);
    expect(r.conversation.canvas).not.toBe(true);
    expect(drawn(p)).toBe(0);
  });

  it("is only for the person's own message: a run nobody typed has no such tool", async () => {
    const p = platform([end]);
    await runTurn(p, { text: ASK, options: opts({ liveBoard: { mode: "ask" } }) });
    expect(names(p.requests[0])).toEqual([]);
    expect(p.requests[0].system).not.toMatch(/board_/);
    expect(liveBoardOptions({ labsLiveBoard: true, liveBoard: "ask" })?.asks).toBeUndefined();
    expect(liveBoardOptions({ labsLiveBoard: true, liveBoard: "ask" }, { asks: true })?.asks).toBe(true);
    expect(liveBoardOptions({ labsLiveBoard: false, liveBoard: "ask" }, { asks: true })).toBeUndefined();
  });
});

describe("looking for a way to draw among the Canvas app's own tools", () => {
  const reasonAfter = async (liveBoard?: LiveBoardOptions) => {
    const p = platform([look, end]);
    await runTurn(p, { text: ASK, options: opts(liveBoard ? { liveBoard } : {}) });
    return said(p.requests[1]);
  };
  it("on Canvas: names the tool that draws", async () => {
    expect(await reasonAfter({ mode: "ask", canvas: true })).toMatch(/only read.*board_draw/);
  });
  it("on Chat: names the tool that moves the chat to Canvas", async () => {
    expect(await reasonAfter(chat())).toMatch(/only read.*board_open/);
  });
  it("in a run nobody typed: says where the switch is", async () => {
    expect(await reasonAfter({ mode: "ask" })).toMatch(/only read.*Chat \| Canvas/);
  });
  it("with the lab off: says which lab draws", async () => {
    const got = await reasonAfter();
    expect(got).toMatch(/only read.*Live board.*Settings/);
    expect(got).not.toMatch(/board_/);
  });
  it("is told so beside the list of apps, before it looks", async () => {
    const list = async (liveBoard?: LiveBoardOptions) => {
      const p = platform([end]);
      await runTurn(p, { text: ASK, options: opts(liveBoard ? { liveBoard } : {}) });
      return p.requests[0].system ?? "";
    };
    expect(await list(chat())).toMatch(/activate_tools.*only read.*board_open/);
    expect(await list({ mode: "ask", canvas: true })).toMatch(/activate_tools.*only read.*board_draw/);
    const off = await list();
    expect(off).toMatch(/Installed apps you can use:.*Canvas/);
    expect(off).not.toMatch(/only read|Live board/); // with the lab off, nothing is added
  });
  it("says nothing of it when other tools were asked for", async () => {
    const p = platform([[tool("t1", "activate_tools", { namespaces: ["notes"] }), done("tool_use")], end]);
    await runTurn(p, { text: "Find my notes", options: opts({ liveBoard: chat() }) });
    expect(said(p.requests[1])).not.toMatch(/schemas?: [^.]*\. The Canvas/);
  });
});

it("on Canvas, the prompt says that board_draw is how to draw there, for learning too", async () => {
  const p = platform([end]);
  await runTurn(p, { text: ASK, options: opts({ liveBoard: { mode: "ask", canvas: true } }) });
  expect(p.requests[0].system).toMatch(/board_draw[^\n]*Canvas/);
  expect(p.requests[0].system).toMatch(/learn/);
});

it("the platform guide says how to draw, and never sends Mini's own agent to the Canvas app's tools", async () => {
  expect(capabilityGuide("collab.messages")?.agentNote).toMatch(/Canvas.*board_draw/);
  const p = platform([end]);
  await runTurn(p, { text: ASK, options: opts({ liveBoard: chat() }) });
  expect(p.requests[0].system).not.toMatch(/the canvas tools/);
});

describe("in Mini's background worker, which had no structuredClone", () => {
  afterEach(() => { vi.unstubAllGlobals(); vi.resetModules(); });
  it("draws, explains and ends", async () => {
    vi.stubGlobal("structuredClone", undefined);
    vi.resetModules(); // everything is loaded without it, as there
    const [{ runTurn }, { FakePlatform }] = await Promise.all([import("../src/core/loop"), import("./fake")]);
    const p = platform([
      [tool("t1", "board_open", {}), done("tool_use")],
      [tool("t2", "board_draw", PICTURE), done("tool_use")],
      [tool("t3", "board_explain", { scenes: [{ say: "A query asks for one row.", show: ["q"] }, { say: "The index says where it is.", show: ["i"] }] }), done("tool_use")],
      [tool("t4", "board_explain", { answer: "It keeps the keys in order." }), done("tool_use")],
      end,
    ], FakePlatform);
    const r = await runTurn(p, { text: ASK, options: opts({ liveBoard: chat() }) });
    expect(r.run.error).toBeUndefined();
    expect(r.run.status).toBe("done");
    expect(r.run.liveBoard?.doc.board).toBeDefined();
    expect(drawn(p)).toBeGreaterThan(0);
  });
});
