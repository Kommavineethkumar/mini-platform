// @vitest-environment happy-dom
// Cue sheet (labs.cuesheet), the pure model: cues as arrangements with objects and a brief, stops for the scrub, minutes
// that point at their sources, and the Agent's lines kept apart as drafts until the person keeps them.
import { describe, expect, it } from "vitest";
import {
  CANVAS_APP, CHECKIN_APP, DRAFT_LINES, MAX_CUES, NOTES_APP, TEAMBOARD_APP, addCue, addDrafts, addMinute, addObject, bookKey, briefPrompt, cleanObject,
  closeSheet, cuePreview, draftLines, draftPrompt, dropDraft, dropMinute, editCue, editDraft, editMinute, emptySheet, forgetBefore, keepDraft, moveCue, nextIndex,
  objectOfHit, objectOfView, objectParams, objectsOnDesk, parseBook, prevIndex, previewWords, reachCue, removeCue, removeObject, replayAt, viewShows, type CueObject, type Sheet,
} from "./cueSheet";
import type { SavedLayout } from "./savedLayouts";

function must<T>(v: T | null | undefined): T {
  if (v === null || v === undefined) throw new Error("expected a value");
  return v;
}
const desk = (id: string, ...apps: string[]): SavedLayout => ({
  id, name: id, kind: "bundle", pinned: false, mode: Math.max(1, apps.length) as 1 | 2 | 3, weights: apps.map(() => 1),
  panes: apps.map((appId, col) => ({ col, appId, viewId: "main" })), createdAt: 0, updatedAt: 0,
});
const card: CueObject = { kind: "card", app: TEAMBOARD_APP, ref: "t_42", label: "Pricing copy" };
const sticky: CueObject = { kind: "sticky", app: CANVAS_APP, ref: "abc:12", label: "Plan names" };

function sheet3(): Sheet {
  let s = emptySheet("Atlas planning review", 1);
  s = addCue(s, { id: "c1", title: "Round", desk: desk("d1", CHECKIN_APP, NOTES_APP), brief: "Read the check-ins. Read-only everywhere else." }, 2);
  s = addCue(s, { id: "c2", title: "Vote on plan names", desk: desk("d2", CANVAS_APP, TEAMBOARD_APP), objects: [sticky], brief: "Tally votes. Do not move any sticky." }, 3);
  s = addCue(s, { id: "c3", title: "Decide and assign", desk: desk("d3", TEAMBOARD_APP), objects: [card] }, 4);
  return s;
}

describe("objects", () => {
  it("keep only ids their app could have made, with the app taken from the kind", () => {
    expect(cleanObject({ kind: "card", ref: "t_42", label: "Pricing", app: "evil.app" })).toEqual({ kind: "card", app: TEAMBOARD_APP, ref: "t_42", label: "Pricing" });
    expect(cleanObject({ kind: "sticky", ref: "abc:12", label: "" })).toEqual({ kind: "sticky", app: CANVAS_APP, ref: "abc:12", label: "Canvas sticky" });
    expect(cleanObject({ kind: "sticky", ref: "https://x.example/" })).toBeNull();
    expect(cleanObject({ kind: "card", ref: "../../etc" })).toBeNull();
    expect(cleanObject({ kind: "checkins", ref: "x" })).toBeNull();
    expect(cleanObject({ kind: "vote", ref: "1" })).toBeNull();
  });

  it("open at their deep link: a card by task id, a sticky by shape, a note by id, Check-ins as the app", () => {
    expect(objectParams(card)).toEqual({ task: "t_42", taskId: "t_42" });
    expect(objectParams(sticky)).toEqual({ surfaceShape: "abc:12" });
    expect(objectParams({ kind: "note", app: NOTES_APP, ref: "n1", label: "x" })).toEqual({ noteId: "n1" });
    expect(objectParams({ kind: "checkins", app: CHECKIN_APP, ref: "", label: "Check-ins" })).toBeUndefined();
  });

  it("are read off the views on the desk by their params, each once", () => {
    const items = [
      { id: "a", appId: TEAMBOARD_APP, viewId: "main", slot: "pane" as const, params: { task: "t_42" } },
      { id: "b", appId: CANVAS_APP, viewId: "main", slot: "pane" as const, params: { surfaceShape: "abc:12" } },
      { id: "c", appId: TEAMBOARD_APP, viewId: "main", slot: "dock" as const, params: { taskId: "t_42" } },
      { id: "d", appId: CANVAS_APP, viewId: "main", slot: "pane" as const },
      { id: "e", appId: CHECKIN_APP, viewId: "main", slot: "sidebar-panel" as const },
      { id: "f", appId: "dev.mini.browser", viewId: "main", slot: "pane" as const, params: { url: "https://example.com" } },
    ];
    expect(objectsOnDesk(items, (i) => `view ${i.id}`).map((o) => `${o.kind}:${o.ref}:${o.label}`)).toEqual(["card:t_42:view a", "sticky:abc:12:view b", "checkins::view e"]);
    expect(objectOfView({ appId: TEAMBOARD_APP }, "Board")).toBeNull();
  });

  it("know when a view already shows them", () => {
    expect(viewShows({ appId: TEAMBOARD_APP, params: { taskId: "t_42" } }, card)).toBe(true);
    expect(viewShows({ appId: TEAMBOARD_APP, params: { task: "t_9" } }, card)).toBe(false);
    expect(viewShows({ appId: CANVAS_APP }, card)).toBe(false);
    expect(viewShows({ appId: CHECKIN_APP }, { kind: "checkins", app: CHECKIN_APP, ref: "", label: "" })).toBe(true);
  });

  it("come from the palette's board tasks and notes only", () => {
    expect(objectOfHit({ kind: "task", ref: "t_42", title: "Pricing copy" })).toEqual(card);
    expect(objectOfHit({ kind: "note", ref: "n_1", title: "Minutes" })).toMatchObject({ kind: "note", app: NOTES_APP });
    expect(objectOfHit({ kind: "tab", ref: "1", title: "A tab" })).toBeNull();
  });
});

describe("cues", () => {
  it("are added at the end, with a title, a bundle desk, objects and a brief, up to the limit", () => {
    const s = sheet3();
    expect(s.cues.map((c) => c.title)).toEqual(["Round", "Vote on plan names", "Decide and assign"]);
    expect(addCue(s, { id: "c4", title: "", desk: desk("d4", NOTES_APP) }, 5).cues[3]?.title).toBe("Step 4");
    expect(addCue(s, { id: "c1", title: "Again", desk: desk("d", NOTES_APP) }, 5)).toBe(s);
    expect(addCue(s, { id: "cx", title: "Shape", desk: { ...desk("d", NOTES_APP), kind: "structure" } }, 5)).toBe(s);
    let full = emptySheet("Full", 0);
    for (let i = 0; i < MAX_CUES + 2; i++) full = addCue(full, { id: `k${i}`, title: `${i}`, desk: desk(`d${i}`, NOTES_APP) }, i);
    expect(full.cues).toHaveLength(MAX_CUES);
  });

  it("are renamed, re-briefed, re-arranged and given objects", () => {
    let s = editCue(sheet3(), "c1", { title: "  Round:  where is everyone? ", brief: "Read the three check-ins.", desk: desk("dx", NOTES_APP) }, 9);
    expect(s.cues[0]).toMatchObject({ title: "Round: where is everyone?", brief: "Read the three check-ins.", desk: { id: "dx" } });
    expect(editCue(s, "c1", { title: "   " }, 10).cues[0]?.title).toBe("Round: where is everyone?");
    s = addObject(s, "c1", card, 11);
    expect(addObject(s, "c1", card, 12)).toBe(s);
    expect(removeObject(s, "c1", card, 13).cues[0]?.objects).toEqual([]);
  });

  it("move and go, and the live cue stays the same cue", () => {
    let s = reachCue(sheet3(), 1, 10);
    s = moveCue(s, "c2", -1, 11);
    expect(s.cues.map((c) => c.id)).toEqual(["c2", "c1", "c3"]);
    expect(s.live).toBe(0);
    s = removeCue(s, "c1", 12);
    expect(s.cues.map((c) => c.id)).toEqual(["c2", "c3"]);
    expect(s.live).toBe(0);
    expect(removeCue(s, "c2", 13).live).toBeNull();
  });
});

describe("running the meeting", () => {
  it("Next starts at step 1 and walks to the end; Previous goes back", () => {
    let s = sheet3();
    expect(nextIndex(s)).toBe(0);
    expect(prevIndex(s)).toBeNull();
    s = reachCue(s, 0, 10, desk("before", "dev.mini.browser"));
    expect(nextIndex(s)).toBe(1);
    s = reachCue(s, 2, 20);
    expect(nextIndex(s)).toBeNull();
    expect(prevIndex(s)).toBe(1);
    expect(nextIndex(emptySheet("x", 0))).toBeNull();
  });

  it("keeps a stop for every cue reached, as it was then, and the desk from before the meeting", () => {
    let s = reachCue(sheet3(), 0, 10, desk("before", "dev.mini.browser"));
    s = reachCue(s, 1, 20);
    s = editCue(s, "c2", { brief: "Changed later" }, 25);
    expect(s.stops.map((p) => [p.cue, p.at, p.brief])).toEqual([["c1", 10, "Read the check-ins. Read-only everywhere else."], ["c2", 20, "Tally votes. Do not move any sticky."]]);
    expect(s.before?.id).toBe("before");
    s = closeSheet(s, 30);
    expect(s.live).toBeNull();
    expect(s.stops).toHaveLength(2);
    // A new meeting starts a new run of stops and remembers the desk from before it.
    const again = reachCue(s, 0, 40, desk("before2", NOTES_APP));
    expect(again.stops.map((p) => p.at)).toEqual([40]);
    expect(again.before?.id).toBe("before2");
    expect(forgetBefore(again, 50).before).toBeUndefined();
  });

  it("a replay shows a stop's desk, brief and the minutes written under it by then", () => {
    let s = reachCue(sheet3(), 0, 10);
    s = addMinute(s, { id: "m1", cue: "c1", text: "Dev is blocked on pricing copy." }, 12);
    s = reachCue(s, 1, 20);
    s = addMinute(s, { id: "m2", cue: "c1", text: "Written later under cue 1." }, 22);
    s = addMinute(s, { id: "m3", cue: "c2", text: "Gold leads 4 to 2.", source: sticky }, 23);
    const r = must(replayAt(s, 0));
    expect(r.number).toBe(1);
    expect(r.stop.desk.id).toBe("d1");
    expect(r.minutes.map((m) => m.id)).toEqual(["m1"]);
    expect(must(replayAt(s, 1)).minutes.map((m) => m.id)).toEqual(["m3"]);
    expect(replayAt(s, 5)).toBeNull();
    expect(must(replayAt(removeCue(s, "c1", 30), 0)).number).toBeNull();
  });
});

describe("minutes", () => {
  it("are written per step, with an optional source, edited, relinked and dropped", () => {
    let s = addMinute(sheet3(), { id: "m1", cue: "c3", text: "  Ship   Gold. ", source: card }, 5);
    expect(s.minutes[0]).toMatchObject({ id: "m1", cue: "c3", text: "Ship Gold.", source: card, at: 5 });
    expect(addMinute(s, { id: "m2", cue: "nope", text: "x" }, 6)).toBe(s);
    expect(addMinute(s, { id: "m2", cue: "c3", text: "   " }, 6)).toBe(s);
    s = editMinute(s, "m1", { text: "Ship Gold this week." }, 7);
    expect(s.minutes[0]).toMatchObject({ text: "Ship Gold this week.", source: card });
    s = editMinute(s, "m1", { source: null }, 8);
    expect(s.minutes[0]?.source).toBeUndefined();
    expect(dropMinute(s, "m1", 9).minutes).toEqual([]);
  });
});

describe("the Agent's drafts", () => {
  it("are read as lines, list marks off, a trailing [n] linking only to the step's own object n", () => {
    const lines = draftLines("Here you go:\n- Gold leads the vote 4 to 2. [1]\n2. Dev is blocked [3]\n\n* Decision: ship Gold [2]\n```\n", [sticky, card]);
    expect(lines).toEqual([
      { text: "Here you go:" },
      { text: "Gold leads the vote 4 to 2.", source: sticky },
      { text: "Dev is blocked" },
      { text: "Decision: ship Gold", source: card },
    ]);
    expect(draftLines(Array.from({ length: 9 }, (_, i) => `line ${i}`).join("\n"), [])).toHaveLength(DRAFT_LINES);
  });

  it("wait apart until kept, edited or dropped; a kept line is a minute marked as the Agent's", () => {
    let n = 0;
    const id = () => `d${++n}`;
    let s = addDrafts(sheet3(), "c2", [{ text: "Gold leads.", source: sticky }, { text: "Six votes in." }], 10, id);
    expect(s.minutes).toEqual([]);
    expect(s.drafts.map((d) => d.text)).toEqual(["Gold leads.", "Six votes in."]);
    // A second draft for the same cue replaces the first.
    s = addDrafts(s, "c2", [{ text: "Gold leads 4 to 2." }, { text: "Six votes in." }], 11, id);
    expect(s.drafts.map((d) => d.id)).toEqual(["d3", "d4"]);
    s = editDraft(s, "d3", "Gold leads the vote 4 to 2.", 12);
    s = keepDraft(s, "d3", 13);
    expect(s.minutes).toEqual([{ id: "d3", cue: "c2", text: "Gold leads the vote 4 to 2.", at: 13, agent: true }]);
    s = dropDraft(s, "d4", 14);
    expect(s.drafts).toEqual([]);
    expect(addDrafts(s, "missing", [{ text: "x" }], 15, id)).toBe(s);
  });
});

describe("words for the Agent", () => {
  it("the brief is a draft that names the step, the brief and the objects", () => {
    const s = sheet3();
    const p = briefPrompt(s, must(s.cues[1]), 2);
    expect(p).toContain("step 2 of the meeting “Atlas planning review”: Vote on plan names");
    expect(p).toContain("Tally votes. Do not move any sticky.");
    expect(p).toContain("[1] Canvas sticky: Plan names");
  });

  it("the draft question says to only read, change nothing, and not to repeat the minutes", () => {
    const s = addMinute(sheet3(), { id: "m1", cue: "c3", text: "Ship Gold." }, 5);
    const p = draftPrompt(s, must(s.cues[2]), 3, s.minutes);
    expect(p).toContain("Only read. Do not create, change, send or post anything.");
    expect(p).toContain("[1] Team board card: Pricing copy");
    expect(p).toContain("- Ship Gold.");
  });
});

describe("storage", () => {
  it("is per workspace, and keeps only valid sheets by room id", () => {
    expect(bookKey("")).toBe("mini.cuesheet.v1.default");
    expect(bookKey("ws1")).toBe("mini.cuesheet.v1.ws1");
    let s = reachCue(sheet3(), 1, 10, desk("before", NOTES_APP));
    s = addMinute(s, { id: "m1", cue: "c2", text: "Gold leads.", source: sticky }, 11);
    const raw = JSON.stringify({ rm_atlas: s, "bad room!": s, rm_junk: { cues: "no" }, rm_empty: { cues: [{ id: "x", desk: { kind: "bundle" } }] } });
    const book = parseBook(raw);
    expect(Object.keys(book).sort()).toEqual(["rm_atlas", "rm_empty", "rm_junk"]);
    expect(book.rm_atlas).toEqual(s);
    expect(book.rm_empty?.cues).toEqual([]);
    expect(parseBook("not json")).toEqual({});
    expect(parseBook(null)).toEqual({});
  });

  it("drops a live index that points past the steps, and a source that is not an object (the minute's words stay)", () => {
    const s = { ...sheet3(), live: 7, minutes: [{ id: "m1", cue: "c1", text: "x", at: 1, source: { kind: "card", ref: "javascript:alert(1)" } }] };
    const back = must(parseBook(JSON.stringify({ rm_a: s })).rm_a);
    expect(back.live).toBeNull();
    expect(back.minutes).toEqual([{ id: "m1", cue: "c1", text: "x", at: 1 }]);
  });
});

describe("looking ahead at a step", () => {
  const NAMES: Record<string, string> = { [CANVAS_APP]: "Canvas", [TEAMBOARD_APP]: "Team board", [NOTES_APP]: "Notes", [CHECKIN_APP]: "Check-ins", "dev.mini.browser": "Browser", core: "Settings" };
  const opts = (over: Partial<Parameters<typeof cuePreview>[2]> = {}) => ({ available: () => true, name: (a: string) => NAMES[a] ?? a, maxCols: 3, core: "core", ...over });
  const on = (...apps: string[]) => apps.map((appId, i) => ({ id: `v${i}`, appId, viewId: "main" }));

  it("says which panes would open, which already on the desk stay, and what would be parked", () => {
    const p = cuePreview(desk("vote", CANVAS_APP, TEAMBOARD_APP), on("dev.mini.browser", TEAMBOARD_APP), opts());
    expect(p).toEqual({ panes: [{ where: 0, appId: CANVAS_APP, name: "Canvas", fate: "opens" }, { where: 1, appId: TEAMBOARD_APP, name: "Team board", fate: "stays" }], parks: ["Browser"] });
    expect(previewWords(p)).toBe("Opens Canvas, keeps Team board, parks Browser.");
  });

  it("leaves out an app that is not installed, keeps to the columns that fit, and counts the dock", () => {
    const d: SavedLayout = { ...desk("three", CANVAS_APP, NOTES_APP, CHECKIN_APP), dock: { size: 0.3, span: "first", appId: TEAMBOARD_APP, viewId: "main" } };
    const p = cuePreview(d, on(TEAMBOARD_APP), opts({ available: (a) => a !== NOTES_APP, maxCols: 2 }));
    expect(p.panes.map((x) => [x.where, x.name, x.fate])).toEqual([[0, "Canvas", "opens"], [1, "Notes", "missing"], ["dock", "Team board", "stays"]]);
    expect(p.parks).toEqual([]);
    expect(previewWords(p)).toBe("Opens Canvas, keeps Team board. Not installed here: Notes.");
  });

  it("matches one view on the desk once, and a shell page is always there", () => {
    const p = cuePreview(desk("two notes", NOTES_APP, NOTES_APP), on(NOTES_APP), opts());
    expect(p.panes.map((x) => x.fate)).toEqual(["stays", "opens"]);
    const core: SavedLayout = { ...desk("settings"), mode: 1, weights: [1], panes: [{ col: 0, appId: "core", viewId: "settings" }] };
    expect(cuePreview(core, [], opts({ available: () => false })).panes[0]?.fate).toBe("opens");
  });

  it("says so when nothing of the step can open: the desk would stay as it is", () => {
    const p = cuePreview(desk("gone", CHECKIN_APP), on(NOTES_APP), opts({ available: () => false }));
    expect(previewWords(p)).toBe("Nothing in this step can open here; the desk would stay as it is. Not installed here: Check-ins.");
    expect(previewWords(cuePreview(desk("same", NOTES_APP), on(NOTES_APP), opts()))).toBe("Keeps Notes.");
  });
});
