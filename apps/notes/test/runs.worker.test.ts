// Only the person's press in Notes' view runs or schedules a note: Notes' worker never names a run, stop, history or
// schedule action, and the manifest grants Notes exactly those engine actions by their exact ids (no wildcard).
import { BOARD_ACTIONS } from "../src/board/send";
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { NOTE_ENGINE_ACTIONS, RUN_ACTIONS } from "@mini/sdk/runs";
import { PUBLISH, TAKE_DOWN } from "../src/orgPage";

describe("Notes' worker", () => {
  it("never names a run, stop, history or schedule action: only the person's press in the view runs or schedules a note", () => {
    const src = readFileSync(new URL("../src/worker.ts", import.meta.url), "utf8");
    for (const id of [...NOTE_ENGINE_ACTIONS, ...BOARD_ACTIONS, PUBLISH, TAKE_DOWN]) expect(src).not.toContain(id);
    expect(src).not.toMatch(/sdk\/runs|\.note\.run|notebook\.run|runs\/client|\.note\.schedule|schedule\.v1/);
    expect(NOTE_ENGINE_ACTIONS).toContain(RUN_ACTIONS.recipe.schedule);
  });

  it("the manifest lets Notes invoke exactly these engine, Board, page and picture actions, Reader's citation details and passages, a note's pages in the Browser and their copies in Articles, and which boards of Canvas a note is on, by their exact ids", () => {
    const m = JSON.parse(readFileSync(new URL("../manifest.json", import.meta.url), "utf8"));
    const invoke = m.capabilities.find((c: { id: string }) => c.id === "actions.invoke");
    expect(invoke.actions).toEqual(["*.kept.list.v1", "*.kept.about.v1", "*.kept.item.v1", "reader.cite.details.v1", "reader.passages.find.v1", "agent.report.facts.v1", "browser.tabs.sources.v1", "articles.copies.list.v1", "articles.copies.keep.v1", "articles.copies.check.v1", ...NOTE_ENGINE_ACTIONS, ...BOARD_ACTIONS, PUBLISH, TAKE_DOWN, "files.picture.keep.v1", "files.picture.read.v1", "files.recording.keep.v1", "files.recording.read.v1", "teamboard.work.tasks.v1", "canvas.copies.where.v1", "terminal.steps.ready.v1", "editor.code.look.v1"]);
    expect(invoke.actions).toHaveLength(32);
  });
});
