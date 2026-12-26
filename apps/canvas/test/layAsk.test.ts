// What Notes, Tables and Files open Canvas with (src/layAsk.ts): read strictly, not for long, and out of the intent when it came in one.
import { describe, expect, it } from "vitest";
import { CANVAS_OPEN_INTENT, layOutParams } from "@mini/sdk/onBoards";
import { addSeen, HANDOFF_MAX_AGE_MS, readSeen } from "../src/handoff";
import { layAskId, openedWith, readLayAsk } from "../src/layAsk";
import { linkOfParams, wholeBoardOf } from "../src/links";

const NOW = 1_800_000_000_000;

describe("a press in another app", () => {
  it("is what the other apps send", () => {
    expect(readLayAsk(layOutParams("note", "n_1", NOW), NOW)).toEqual({ kind: "note", id: "n_1", at: NOW });
    expect(readLayAsk(layOutParams("table", "sheets/Plan.TSV", NOW), NOW)).toEqual({ kind: "table", id: "sheets/Plan.TSV", at: NOW });
  });
  it("counts for ten minutes", () => {
    const at = (d: number) => readLayAsk(layOutParams("note", "n_1", NOW), NOW + d);
    expect([at(HANDOFF_MAX_AGE_MS), at(HANDOFF_MAX_AGE_MS + 1), at(-HANDOFF_MAX_AGE_MS - 1)].map(Boolean)).toEqual([true, false, false]);
  });
  it.each([null, "x", [], {}, { layOut: null }, { layOut: [] }, { layOut: { kind: "file", id: "a.csv", at: NOW } }, { layOut: { kind: "note", id: "", at: NOW } }, { layOut: { kind: "note", id: 4, at: NOW } },
    { layOut: { kind: "note", id: "n".repeat(1025), at: NOW } }, { layOut: { kind: "note", id: "n_1" } }, { layOut: { kind: "note", id: "n_1", at: Number.NaN } }, { layOut: { kind: "table", id: "Budget.xlsx", at: NOW } }])("%j is none", (params) => {
    expect(readLayAsk(params, NOW)).toBeNull();
  });
  it("has an id the list of hand-offs keeps", () => {
    const id = layAskId({ kind: "note", id: "n_1", at: NOW });
    expect(readSeen(addSeen([], id))).toEqual([id]);
  });
});

describe("out of the intent", () => {
  it("a frame, a whole board and a press read as they do without it", () => {
    const sent = (data: unknown) => openedWith({ intent: CANVAS_OPEN_INTENT, from: "dev.mini.tables", data });
    expect(linkOfParams(sent({ go: "f:1", ws: "ws_1" }))).toEqual({ ids: ["f:1"], board: null, place: { workspace: "ws_1", project: null } });
    expect(["canvas.copy.b1", null].map((board) => wholeBoardOf((sent(board ? { board } : {}) as { params: unknown }).params))).toEqual(["canvas.copy.b1", null]);
    expect(readLayAsk(sent(layOutParams("table", "a.csv", NOW)), NOW)?.id).toBe("a.csv");
  });
  it("leaves every other params as they are", () => {
    for (const p of [undefined, { go: "f:1" }, { intent: "share.text", data: { go: "f:1" } }, { intent: CANVAS_OPEN_INTENT, data: "x" }]) expect(openedWith(p)).toBe(p);
  });
});
