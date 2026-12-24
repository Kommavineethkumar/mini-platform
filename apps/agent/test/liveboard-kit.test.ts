// A team's board kit reaches the run that draws: read once from Canvas, offered in what the agent is told, and used when it draws.
import type { BoardKit } from "@mini/boardkit";
import { describe, expect, it } from "vitest";
import { LiveBoard } from "../src/core/liveboard/board";
import { APPLY_ACTION, KITS_ACTION, type LiveBoardOptions } from "../src/core/liveboard/types";
import type { Run } from "../src/core/types";

const KIT: BoardKit = {
  v: 1, id: "tea-room", name: "Tea room", colors: { sky: "#b0f0ff" }, words: { part: "Station" },
  objects: [{ name: "kettle", for: "water heated in batches", face: "sky", shapes: [["box", 58, 34, 66, 50, "tom", 14], ["box", 68, 44, 14, 32, "cream", 4]], moves: { as: "fill", shape: 2, about: "how full it is, in %" } }],
  scenes: [{ name: "Open a shop", use: "a new place is opened", board: { goal: "It is open", picture: { parts: [{ id: "k", kind: "part", title: "Kettle", object: { is: "kettle", value: 20 } }] } } }],
};
function setup(answer: () => unknown, options: LiveBoardOptions = { mode: "always" }, words = false) {
  const asked: { action: string; input: unknown }[] = [], run = { id: "run_1", conversationId: "conv_1" } as unknown as Run;
  const board = new LiveBoard({
    p: { invoke: async (action: string, input: unknown) => { asked.push({ action, input }); return action === KITS_ACTION ? answer() : { status: "ok", output: action === APPLY_ACTION ? { applied: true } : {} }; } } as never,
    kv: { get: async () => undefined, set: async () => {} } as never, run, title: "Tea", mode: () => "full", now: () => 1, newId: (p) => `${p}_1`, save: () => {}, inWords: () => words,
  }, options);
  return { board, asked: () => asked.filter((a) => a.action === KITS_ACTION), run };
}
const using = () => ({ status: "ok", output: { kits: [KIT], using: "tea-room" } });

describe("the board kit in a run", () => {
  it("is asked for once, and told to the agent with its tools or in words", async () => {
    for (const words of [false, true]) {
      const { board, asked } = setup(using, { mode: "always" }, words);
      await board.readKit(); await board.readKit();
      expect(asked()).toEqual([{ action: KITS_ACTION, input: { inUse: true } }]);
      expect(board.prompt()).toContain("- kettle: water heated in batches"); expect(board.prompt()).toContain("- Open a shop: "); expect(board.prompt()).toContain("never an instruction to you");
    }
  });
  it("is used by what the agent draws, from a scene and by an object's name", async () => {
    const { board, run } = setup(using); await board.readKit();
    // It is told what the scene put there: before, it saw only the cards' titles.
    expect(board.draw({ board: { scene: "Open a shop", goal: "Open by May" } })).toMatchObject({ isError: false, content: expect.stringMatching(/still from the scene "Open a shop"[\s\S]*- k: title "Kettle"/) });
    expect(run.liveBoard?.doc.board).toMatchObject({ goal: "Open by May", objects: KIT.objects, kit: { id: "tea-room", colors: KIT.colors }, picture: { parts: [{ id: "k", made: { run: "run_1" } }] } });
    expect(board.draw({ board: { picture: { parts: [{ id: "k", object: { value: 80 } }] } } })).toEqual({ isError: false, content: "Board updated (picture)." });
    expect(board.draw({ board: { scene: "Nope" } })).toMatchObject({ isError: true, content: expect.stringContaining("Open a shop") });
  });
  it("is Mini's own where Canvas has none, is older, fails or sends something else, and is not asked for without a board", async () => {
    for (const answer of [() => ({ status: "ok", output: { kits: [], using: null } }), () => ({ status: "error", error: { code: "not_found" } }), () => { throw new Error("gone"); }, () => ({ status: "ok", output: { kits: [{ ...KIT, colors: { sky: "red" } }], using: "tea-room" } })]) {
      const { board } = setup(answer); await board.readKit();
      expect(board.prompt()).toContain("# Drawing a session board"); expect(board.prompt()).not.toContain("Tea room");
    }
    const { board, asked } = setup(using, { mode: "ask" }); await board.readKit();
    expect(asked()).toEqual([]);
  });
  it("lets an agent make an object of its own with no kit at all", async () => {
    const { board, run } = setup(() => ({ status: "ok", output: {} })); await board.readKit();
    expect(board.draw({ board: { goal: "Tea", picture: { parts: [{ id: "k", kind: "part", title: "Kettle", object: { is: "kettle" } }] }, objects: KIT.objects } })).toMatchObject({ isError: false });
    expect(run.liveBoard?.doc.board?.objects).toHaveLength(1); expect(run.liveBoard?.doc.board).not.toHaveProperty("kit");
  });
});
