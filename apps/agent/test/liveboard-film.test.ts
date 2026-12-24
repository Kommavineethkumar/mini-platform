// The board explained (`board_explain`): what the model may send, what it is told, and that Canvas always gets something to play.
import { CLOSEUPS, validFilm } from "@mini/boardkit";
import { describe, expect, it } from "vitest";
import worker from "../src/worker";
import { boardPrompt } from "../src/core/liveboard/board";
import { applyDraw, newDoc, renderDoc } from "../src/core/liveboard/doc";
import { explain } from "../src/core/liveboard/film";
import { boardSpecs } from "../src/core/liveboard/tools";
import type { LiveBoardDoc, LiveBoardState } from "../src/core/liveboard/types";
import { ON, call, fakeCtx, say } from "./liveboardHost";

let ids = 0;
const o = { now: 100, newId: (p: string) => `${p}_${++ids}` };
const BOARD = {
  goal: "Orders are searchable in a second",
  picture: { parts: [{ id: "db", kind: "store", title: "Orders database" }, { id: "reader", kind: "limit", title: "Reader", value: "At most 8", note: "The shop stays fast" }], links: [["db", "reader"]] },
};
const drawn = (): LiveBoardState => {
  const s: LiveBoardState = { on: true, mode: "always", doc: newDoc("run_1", "Move the orders"), origin: {}, edits: [], resolves: [], held: [] };
  applyDraw(s, { board: BOARD }, o.newId);
  return s;
};
const film = (s: LiveBoardState) => renderDoc(s).film ?? [];

describe("explaining the board", () => {
  it("plays from the cards when the model has written nothing, and from the steps when there is no picture", () => {
    expect(film(drawn()).map((s) => s.say)).toEqual(["Orders are searchable in a second.", "Orders database.", "Reader: At most 8. The shop stays fast."]);
    const s = drawn(); delete s.doc.board;
    expect(film(s)).toEqual([]);
    applyDraw(s, { steps: [{ id: "a", text: "Copy one day", detail: ["40,000 rows"] }] }, o.newId);
    expect(film(s).map((x) => x.say)).toEqual(["Move the orders.", "Copy one day. 40,000 rows."]);
  });
  it("keeps what the model wrote, and fills in the cards it left out", () => {
    const s = drawn();
    expect(explain(s, { scenes: [{ show: "reader", say: "Eight readers share the work.", closeup: { is: "lanes", count: 8 } }] }, o)).toEqual({ content: "1 scene on the board.", isError: false });
    expect(film(s).map((x) => x.show?.[0])).toEqual([undefined, "db", "reader"]);
    expect(film(s)[2]).toMatchObject({ say: "Eight readers share the work.", closeup: { is: "lanes", count: 8 } });
    expect(validFilm(film(s))).toBeNull();
  });
  it("offers every kind of close-up in the tool, and passes each on to Canvas", () => {
    expect(JSON.stringify(boardSpecs({ respond: true }))).toContain(JSON.stringify(Object.keys(CLOSEUPS)));
    const s = drawn(), scenes = Object.values(CLOSEUPS).map((c) => ({ say: "Look.", closeup: JSON.parse(c.example) }));
    expect(explain(s, { scenes }, o)).toEqual({ content: `${scenes.length} scenes on the board.`, isError: false });
    expect(film(s).map((x) => x.closeup?.is)).toEqual(Object.keys(CLOSEUPS));
    expect(validFilm(film(s))).toBeNull();
  });
  it("follows a card the model changes later", () => {
    const s = drawn();
    applyDraw(s, { board: { picture: { parts: [{ id: "reader", value: "At most 4" }] } } }, o.newId);
    expect(film(s)[2].say).toContain("At most 4");
  });
  it("takes the input however it comes: a bare list, one scene, or text", () => {
    for (const sent of [["Eight readers share it."], { say: "Eight readers share it." }, { scenes: '[{"say":"Eight readers share it."}]' }, { film: { caption: "Eight readers share it." } }]) {
      const s = drawn();
      expect(explain(s, sent, o).isError).toBe(false);
      expect(s.film?.[0].say).toBe("Eight readers share it.");
    }
  });
  it("keeps the good scenes and answers the bad one in words", () => {
    const s = drawn(), out = explain(s, { scenes: [{ say: "Good." }, { title: "No words" }] }, o);
    expect(out).toEqual({ content: '1 scene on the board. Not used:\n- Scene 2 needs "say": one or two sentences.', isError: false });
    expect(explain(s, { scenes: [{ title: "No words" }] }, o)).toMatchObject({ isError: true, content: expect.stringContaining("Nothing was changed") });
    expect(s.film).toHaveLength(1);
  });
  it("shows the guide for an empty call, and asks for the picture first when there is none", () => {
    const s = drawn();
    expect(explain(s, {}, o).content).toContain("# Explaining the board");
    delete s.doc.board;
    expect(explain(s, { scenes: ["x"] }, o)).toMatchObject({ isError: true, content: expect.stringContaining("board_draw") });
  });
  it("puts an answer on the board, about its cards, and keeps only the newest few", () => {
    const s = drawn();
    for (let i = 0; i < 9; i++) explain(s, { answer: `Answer ${i}.`, show: ["reader", "nothing"], scenes: [] }, o);
    expect(renderDoc(s).said).toHaveLength(6);
    expect(renderDoc(s).said?.at(-1)).toMatchObject({ text: "Answer 8.", show: ["reader"], at: 100 });
    expect(s.film).toBeUndefined();
  });
});

it("is offered only on a board that is on, and the prompt says when to use it", () => {
  expect(boardSpecs({ respond: false }).map((s) => s.name)).toEqual(["board_draw"]);
  expect(boardSpecs({ respond: true }).map((s) => s.name)).toContain("board_explain");
  expect(boardPrompt(true)).toContain("board_explain");
  expect(boardPrompt(false)).not.toContain("board_explain");
});

it("in a run: the guide comes once with the first picture, and the scenes reach Canvas", async () => {
  const seen: LiveBoardDoc[] = [];
  const { ctx, models } = fakeCtx((_a, n) => [call("t1", "board_draw", { board: BOARD }), call("t2", "board_explain", { scenes: [{ show: ["reader"], say: "Eight share the work." }], answer: "Because of the shop." }), call("t3", "board_draw", { board: { picture: { parts: [{ id: "reader", value: "At most 6" }] } } }), say("Done.")][n], ON, new Map(), (action, input) => {
    if (action === "canvas.liveboard.apply.v1") seen.push((input as { doc: LiveBoardDoc }).doc);
    return { status: "ok", output: { applied: true, frame: "s:1" } };
  });
  await (worker as unknown as Record<string, (i: unknown, c: unknown) => Promise<{ status: string }>>)["agent.ask.v1"]({ prompt: "Move the orders" }, ctx);
  const told = JSON.stringify(models().at(-1)?.messages);
  expect(told.split("# Explaining the board")).toHaveLength(2);
  expect(seen.at(-1)?.film?.map((s) => s.say)).toContain("Eight share the work.");
  expect(seen.at(-1)?.said?.[0].text).toBe("Because of the shop.");
  expect(seen.at(-1)?.status).toBe("complete");
});
