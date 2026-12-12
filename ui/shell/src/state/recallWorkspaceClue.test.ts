// @vitest-environment happy-dom
// Half-remembered, the workspace as a clue (labs.recall; command.html#recall lists SRC-20, "Search this workspace"): the
// clue form reads one workspace while the clue is sure, ranks by it as a maybe, and loosens it like any other clue.
import { describe, expect, it } from "vitest";
import { clueKey, clueLine, clueName, loosenClue, pickedClueKeys, pruneClueLevels, rankRecall, recallChoices, setClueLevel, weakestClue, type RecallClues, type RecallEntry, type RecallRecord } from "./layoutRecall";
import { fuzzyCluesFromQuery } from "./recallMatch";

const H = 3_600_000;
const NOW = Date.UTC(2026, 11, 12, 15);
const entry = (id: string, app: string, workspace: string, workspaceName: string | undefined, ago: number): RecallEntry => ({
  id, at: NOW - ago, until: NOW - ago + 60_000, workspace, ...(workspaceName ? { workspaceName } : {}), mode: 1, weights: [1],
  panes: [{ col: 0, appId: `dev.mini.${app.toLowerCase()}`, viewId: "main", app }], sig: `${workspace}|${id}`,
});
const record: RecallRecord = { entries: [
  entry("h1", "Terminal", "ws-b", "Home", 3 * H),
  entry("d1", "Notes", "", "Default", 2 * H),
  entry("a1", "Browser", "ws-a", "Design", H),
] };
const DESIGN = { id: "ws-a", name: "Design" };
const at = <T,>(xs: readonly T[], i: number): T => {
  const x = xs[i];
  if (x === undefined) throw new Error(`no result ${i}`);
  return x;
};
const sureIn = (ws = DESIGN): RecallClues => setClueLevel({ apps: [], workspace: ws }, clueKey.workspace, "sure");

describe("the workspace clue", () => {
  it("offers the named workspaces seen, newest first, keyed by id", () => {
    expect(recallChoices(record).workspaces).toEqual([DESIGN, { id: "", name: "Default" }, { id: "ws-b", name: "Home" }]);
    const unnamed: RecallRecord = { entries: [entry("x", "Notes", "ws-x", undefined, H)] };
    expect(recallChoices(unnamed).workspaces).toEqual([]);
  });

  it("marked sure, lists only the layouts recorded in that workspace", () => {
    const r = rankRecall(record, sureIn(), NOW);
    expect(r.map((x) => x.entry.id)).toEqual(["a1"]);
    expect(clueLine(at(r, 0))).toBe("Sure: in Design.");
  });

  it("reads the default workspace (an empty id) as one workspace, not as every one", () => {
    expect(rankRecall(record, sureIn({ id: "", name: "Default" }), NOW).map((x) => x.entry.id)).toEqual(["d1"]);
  });

  it("as a maybe, only ranks: every layout stays, the one there first, and each says where it was", () => {
    const r = rankRecall(record, { apps: [], workspace: DESIGN }, NOW);
    expect(r.map((x) => x.entry.id)).toEqual(["a1", "d1", "h1"]);
    expect(clueLine(at(r, 0))).toBe("Maybe, fits: in Design.");
    expect(clueLine(at(r, 2))).toBe("Maybe, missed: in Home, not Design.");
  });

  it("is a picked clue like the others: named, kept sure, pruned and loosened", () => {
    const c = sureIn();
    expect(pickedClueKeys(c)).toEqual([clueKey.workspace]);
    expect(clueName(c, clueKey.workspace)).toBe("workspace Design");
    expect(pruneClueLevels(c)).toBe(c);
    expect(loosenClue(c, clueKey.workspace)).toEqual({ apps: [], workspace: DESIGN });
    expect(loosenClue({ apps: [], workspace: DESIGN }, clueKey.workspace)).toEqual({ apps: [] });
  });

  it("when nothing in the workspace fits, the weakest clue to loosen is the workspace", () => {
    const c = setClueLevel({ ...sureIn(), apps: ["dev.mini.terminal"] }, clueKey.app("dev.mini.terminal"), "sure");
    expect(rankRecall(record, c, NOW)).toEqual([]);
    const l = weakestClue(record, c, NOW);
    // Terminal and the workspace each rule out two layouts; on a tie the clue picked first is offered.
    expect(l && { key: l.key, to: l.to, back: l.back }).toEqual({ key: clueKey.app("dev.mini.terminal"), to: "maybe", back: 1 });
    const onlyWs = sureIn();
    const empty = { entries: record.entries.filter((e) => e.workspace !== "ws-a") };
    const back = weakestClue(empty, onlyWs, NOW);
    expect(back && clueName(onlyWs, back.key)).toBe("workspace Design");
    expect(back?.back).toBe(2);
  });
});

describe("typed words name a workspace", () => {
  it("seeds the clue from a workspace's name, and a how-sure word marks it", () => {
    expect(fuzzyCluesFromQuery("the layout in design", record, NOW).workspace).toEqual(DESIGN);
    const sure = fuzzyCluesFromQuery("definitely design", record, NOW);
    expect(sure.workspace).toEqual(DESIGN);
    expect(sure.sure).toEqual([clueKey.workspace]);
  });

  it("leaves a word an app took to the app, and reads nothing when only one workspace was ever named", () => {
    const c = fuzzyCluesFromQuery("browser yesterday", record, NOW);
    expect(c.workspace).toBeUndefined();
    const one: RecallRecord = { entries: record.entries.filter((e) => e.workspace === "ws-a") };
    expect(fuzzyCluesFromQuery("design", one, NOW).workspace).toBeUndefined();
  });
});
