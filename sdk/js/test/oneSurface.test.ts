// One surface (`mini.surface`, CONTRACT § 5 "One surface"): the messages an app sends are checked here with the shell's own
// check, the state the shell sends is read defensively, and `surfaceSteps` decides how an item follows its object.
import { describe, expect, it } from "vitest";
import {
  SURFACE_TEXT_MAX, afterSteps, alsoOnLine, longLine, parseSurfaceMessage, parseSurfaceParams, parseSurfaceState, parseSurfaceTake, parseSurfaceTakeAnswer,
  afterLong, surfaceHeard, surfaceLong, surfaceMissing, surfaceOf, surfaceSteps, surfaceWhere, type SurfaceState, type SurfaceView,
} from "@mini/types/oneSurface";
import { makeSurface } from "../src/oneSurface";

const NOTES = "dev.mini.notes", CANVAS = "dev.mini.canvas";
const place = { scope: "local:ws_1", item: "n_1", where: "Notes", params: { noteId: "n_1" } };

/** The value, or a failed test that says what was missing. */
function need<T>(v: T | null | undefined, what: string): T {
  if (v === null || v === undefined) throw new Error(`missing: ${what}`);
  return v;
}
describe("the messages an app sends (checked as the shell checks them)", () => {
  it("takes the messages and drops every other field", () => {
    expect(parseSurfaceMessage({ type: "surface.hello", extra: 1 })).toEqual({ type: "surface.hello" });
    expect(parseSurfaceMessage({ type: "surface.put", place, text: "Plan", to: CANVAS, secret: "x" })).toEqual({ type: "surface.put", place, text: "Plan", to: CANVAS });
    expect(parseSurfaceMessage({ type: "surface.edit", id: "obj_abcd12", text: "New" })).toEqual({ type: "surface.edit", id: "obj_abcd12", text: "New" });
    expect(parseSurfaceMessage({ type: "surface.seen", id: "obj_abcd12", rev: 3 })).toEqual({ type: "surface.seen", id: "obj_abcd12", rev: 3 });
    expect(parseSurfaceMessage({ type: "surface.unlink", id: "obj_abcd12", why: "copy" })).toEqual({ type: "surface.unlink", id: "obj_abcd12", why: "copy" });
    expect(parseSurfaceMessage({ type: "surface.open", id: "obj_abcd12", app: NOTES })).toEqual({ type: "surface.open", id: "obj_abcd12", app: NOTES });
    expect(parseSurfaceMessage({ type: "surface.restore", id: "obj_abcd12", place, text: "x" })).toEqual({ type: "surface.restore", id: "obj_abcd12", place });
    expect(parseSurfaceMessage({ type: "surface.long", id: "obj_abcd12", long: true, text: "x" })).toEqual({ type: "surface.long", id: "obj_abcd12", long: true });
    expect(parseSurfaceMessage({ type: "surface.choose", id: "obj_abcd12", rev: 3, pick: 1, text: "x" })).toEqual({ type: "surface.choose", id: "obj_abcd12", rev: 3, pick: 1 });
  });

  it("refuses an unknown app, a bad id, text that is too long and params that could carry words", () => {
    expect(parseSurfaceMessage({ type: "surface.put", place, text: "Plan", to: "dev.mini.browser" })).toBeNull();
    expect(parseSurfaceMessage({ type: "surface.put", place, text: "x".repeat(SURFACE_TEXT_MAX + 1), to: CANVAS })).toBeNull();
    expect(parseSurfaceMessage({ type: "surface.put", place: { ...place, params: { q: "two words" } }, text: "Plan", to: CANVAS })).toBeNull();
    expect(parseSurfaceMessage({ type: "surface.put", place: { ...place, params: { a: "1", b: "2", c: "3" } }, text: "Plan", to: CANVAS })).toBeNull();
    expect(parseSurfaceMessage({ type: "surface.put", place: { ...place, where: "" }, text: "Plan", to: CANVAS })).toBeNull();
    expect(parseSurfaceMessage({ type: "surface.edit", id: "../obj", text: "x" })).toBeNull();
    expect(parseSurfaceMessage({ type: "surface.seen", id: "obj_abcd12", rev: -1 })).toBeNull();
    expect(parseSurfaceMessage({ type: "surface.unlink", id: "obj_abcd12", why: "everywhere" })).toBeNull();
    expect(parseSurfaceMessage({ type: "surface.delete", id: "obj_abcd12" })).toBeNull();
    expect(parseSurfaceMessage({ type: "surface.restore", id: "obj_abcd12" })).toBeNull();
    expect(parseSurfaceMessage({ type: "surface.restore", id: "nope", place })).toBeNull();
    expect(parseSurfaceMessage({ type: "surface.long", id: "obj_abcd12", long: "yes" })).toBeNull();
    for (const bad of [{ rev: 1, pick: -1 }, { rev: 1, pick: 6 }, { rev: 1, pick: 0.5 }, { rev: 1 }, { rev: -1, pick: 0 }, { pick: 0 }]) expect(parseSurfaceMessage({ type: "surface.choose", id: "obj_abcd12", ...bad })).toBeNull();
    expect(parseSurfaceParams({ surfaceShape: "ab12:7" })).toEqual({ surfaceShape: "ab12:7" });
    expect(parseSurfaceParams({ url: "https://x.example/a" })).toBeNull();
  });

  it("keeps a place's name to one short line", () => {
    expect(surfaceWhere("  Launch\n canvas ")).toBe("Launch canvas");
    expect(surfaceWhere("x".repeat(100))).toHaveLength(60);
    expect(surfaceWhere(3)).toBe("");
  });

  it("mini.surface sends only checked messages", () => {
    const sent: [string, Record<string, unknown>][] = [];
    const handlers = new Map<string, (i: unknown) => unknown>();
    const sf = makeSurface((t, p) => sent.push([t, p]), (n, fn) => { handlers.set(n, fn); return () => handlers.delete(n); });
    expect(sf.hello()).toBe(true);
    expect(sf.put(place, "Plan", CANVAS)).toBe(true);
    expect(sf.put(place, "Plan", "dev.mini.agent")).toBe(false);
    expect(sf.edit("obj_abcd12", "Plan v2")).toBe(true);
    expect(sf.open("nope", NOTES)).toBe(false);
    expect(sf.restore("obj_abcd12", place)).toBe(true);
    expect(sf.restore("obj_abcd12", { ...place, where: "" })).toBe(false);
    expect(sent).toEqual([["surface.hello", {}], ["surface.put", { place, text: "Plan", to: CANVAS }], ["surface.edit", { id: "obj_abcd12", text: "Plan v2" }], ["surface.restore", { id: "obj_abcd12", place }]]);
  });

  it("answers surface.take with the app's place, or why not", async () => {
    const handlers = new Map<string, (i: unknown) => unknown>();
    const sf = makeSurface(() => {}, (n, fn) => { handlers.set(n, fn); return () => handlers.delete(n); });
    sf.onTake(({ text }) => (text === "no" ? { refused: "This board is view only." } : { place }));
    const take = need(handlers.get("surface.take"), "surface.take handler");
    expect(await take({ id: "obj_abcd12", text: "Plan" })).toEqual({ place });
    expect(await take({ id: "obj_abcd12", text: "no" })).toEqual({ refused: "This board is view only." });
    expect(await take({ id: "bad", text: "Plan" })).toMatchObject({ refused: expect.any(String) });
    sf.onTake(() => { throw new Error("The board is not open yet."); });
    expect(await need(handlers.get("surface.take"), "surface.take handler")({ id: "obj_abcd12", text: "x" })).toEqual({ refused: "The board is not open yet." });
    expect(parseSurfaceTake({ id: "obj_abcd12", text: 5 })).toBeNull();
    expect(parseSurfaceTakeAnswer({ refused: "" })).toBeNull();
    expect(parseSurfaceTakeAnswer({ place: { ...place, item: "" } })).toBeNull();
  });
});

describe("the state the shell sends", () => {
  it("reads as off unless it says on, and leaves out what is malformed", () => {
    expect(parseSurfaceState(null)).toEqual({ on: false, objects: [] });
    expect(parseSurfaceState({ on: "yes", objects: [] })).toEqual({ on: false, objects: [] });
    const s = parseSurfaceState({
      on: true,
      objects: [
        { id: "obj_abcd12", text: "Plan", rev: 2, here: [{ scope: "w", item: "n_1", rev: 1 }, { scope: "w" }], elsewhere: [{ app: CANVAS, appName: "Canvas", where: "Launch canvas" }, { app: "x", appName: "X", where: "Y" }], pending: { app: CANVAS, appName: "" } },
        { id: "bad id", text: "x", rev: 1, here: [], elsewhere: [] },
      ],
    });
    expect(s).toEqual({ on: true, objects: [{ id: "obj_abcd12", text: "Plan", rev: 2, here: [{ scope: "w", item: "n_1", rev: 1 }], elsewhere: [{ app: CANVAS, appName: "Canvas", where: "Launch canvas" }] }] });
    const more = parseSurfaceState({ on: true, objects: [
      { id: "obj_abcd12", text: "Now", rev: 2, here: [{ scope: "w", item: "n_1", rev: 1, base: "Was" }], elsewhere: [{ app: NOTES, appName: "Notes", where: "Notes", long: true }], others: [{ where: "Notes", text: "Theirs", html: "x" }] },
      { id: "obj_abcd13", text: "Now", rev: 2, here: [{ scope: "w", item: "n_2", rev: 1, base: 4, long: "yes" }], elsewhere: [], others: [{ where: "Notes", text: "Theirs" }, { where: "Notes", text: 5 }] },
    ] });
    expect(more.objects[0]).toEqual({ id: "obj_abcd12", text: "Now", rev: 2, here: [{ scope: "w", item: "n_1", rev: 1, base: "Was" }], elsewhere: [{ app: NOTES, appName: "Notes", where: "Notes", long: true }], others: [{ where: "Notes", text: "Theirs" }] });
    expect(more.objects[1]).toEqual({ id: "obj_abcd13", text: "Now", rev: 2, here: [{ scope: "w", item: "n_2", rev: 1 }], elsewhere: [] });
    expect(longLine(need(more.objects[0], "object"))).toMatch(/^The text in Notes is now over 4,000 characters, too long to show here/);
    expect(alsoOnLine(need(s.objects[0], "object"))).toBe("Also on: Launch canvas");
    expect(surfaceOf(s, "w", "n_1")?.id).toBe("obj_abcd12");
    expect(surfaceOf(s, "other", "n_1")).toBeUndefined();
    expect(surfaceOf({ on: false, objects: s.objects }, "w", "n_1")).toBeUndefined();
  });
});

describe("following the object (surfaceSteps)", () => {
  const behind = (text: string, rev: number, base: string, hereRev = 1): SurfaceState => ({ on: true, objects: [{ id: "obj_abcd12", text, rev, here: [{ scope: "w", item: "n_1", rev: hereRev, base }], elsewhere: [] }] });
  const none = { base: new Map<string, string>(), applying: new Map<string, string>() };

  it("goes by what the shell last heard this item shows: words it has are followed, words it has not are sent", () => {
    // Joined: the object's text follows from this item's own words, whatever revision the app had counted to.
    let s = afterSteps(behind("Old", 1, "Old"), [{ kind: "push", id: "obj_abcd12", item: "n_1", text: "Mine" }]);
    expect(s.objects[0]?.here[0]).toEqual({ scope: "w", item: "n_1", rev: 2 });
    s = surfaceHeard(s, behind("Theirs", 2, "Old"));
    expect(surfaceSteps(s.objects, "w", () => "Mine", none)).toEqual([{ kind: "push", id: "obj_abcd12", item: "n_1", text: "Mine" }]);
    s = surfaceHeard(s, behind("Mine and theirs", 3, "Mine"));
    expect(surfaceSteps(s.objects, "w", () => "Mine", none)).toEqual([{ kind: "apply", id: "obj_abcd12", item: "n_1", text: "Mine and theirs", rev: 3 }]);
  });

  it("what the item has said it shows since stands over an older word of the shell's, until it sends something", () => {
    let s = afterSteps(behind("Two", 2, "One"), [{ kind: "apply", id: "obj_abcd12", item: "n_1", text: "Two", rev: 2 }]);
    s = surfaceHeard(s, behind("Three", 3, "One"));
    expect(surfaceSteps(s.objects, "w", () => "Two", none)).toEqual([{ kind: "apply", id: "obj_abcd12", item: "n_1", text: "Three", rev: 3 }]);
    s = surfaceHeard(afterSteps(s, [{ kind: "push", id: "obj_abcd12", item: "n_1", text: "Mine" }]), behind("Three", 3, "One"));
    expect(s.objects[0]?.here[0]).toEqual({ scope: "w", item: "n_1", rev: 4, base: "One" });
  });

  it("an app whose items tidy a text says how it reads there, so the tidying is not taken as a change", () => {
    const s = behind("New", 2, "\n Old ");
    expect(surfaceSteps(s.objects, "w", () => "Old", { ...none, reads: (t) => t.trim() })).toMatchObject([{ kind: "apply", text: "New" }]);
    expect(surfaceSteps(s.objects, "w", () => "Old", none)).toMatchObject([{ kind: "push", text: "Old" }]);
  });

  const view = (text: string, rev: number, hereRev: number): SurfaceView => ({ id: "obj_abcd12", text, rev, here: [{ scope: "w", item: "n_1", rev: hereRev }], elsewhere: [] });
  const sync = (base?: string, applying: [string, string][] = []) => ({ base: new Map(base === undefined ? [] : [["obj_abcd12", base]]), applying: new Map(applying) });

  it("takes a newer text from elsewhere when this item has not changed", () => {
    expect(surfaceSteps([view("New", 2, 1)], "w", () => "Old", sync("Old"))).toEqual([{ kind: "apply", id: "obj_abcd12", item: "n_1", text: "New", rev: 2 }]);
    // Nothing agreed yet (a fresh start): the object's newer text is taken.
    expect(surfaceSteps([view("New", 2, 1)], "w", () => "Old", sync())).toEqual([{ kind: "apply", id: "obj_abcd12", item: "n_1", text: "New", rev: 2 }]);
  });

  it("sends a change made here, and the change made here wins when both changed", () => {
    expect(surfaceSteps([view("Plan", 2, 2)], "w", () => "Plan, edited", sync("Plan"))).toEqual([{ kind: "push", id: "obj_abcd12", item: "n_1", text: "Plan, edited" }]);
    expect(surfaceSteps([view("Theirs", 3, 2)], "w", () => "Mine", sync("Base"))).toEqual([{ kind: "push", id: "obj_abcd12", item: "n_1", text: "Mine" }]);
  });

  it("after a reload, knows a change made here from one not followed yet by the text the shell says it last showed", () => {
    const v = view("Theirs", 3, 2);
    v.here = v.here.map((h) => ({ ...h, base: "Base" }));
    expect(surfaceSteps([v], "w", () => "Mine", sync())).toEqual([{ kind: "push", id: "obj_abcd12", item: "n_1", text: "Mine" }]);
    expect(surfaceSteps([v], "w", () => "Base", sync())).toMatchObject([{ kind: "apply", text: "Theirs" }]);
  });

  it("finds what grew too long or fits again, and what is not there any more", () => {
    const long = "x".repeat(SURFACE_TEXT_MAX + 1), v = view("Short", 2, 2);
    const told = surfaceLong([v], "w", () => long);
    expect(told).toEqual([{ id: "obj_abcd12", item: "n_1", long: true }]);
    const s = afterLong({ on: true, objects: [v] }, told);
    expect(surfaceLong(s.objects, "w", () => long)).toEqual([]);
    expect(surfaceLong(s.objects, "w", () => "Short")).toEqual([{ id: "obj_abcd12", item: "n_1", long: false }]);
    expect(surfaceLong([v], "w", () => undefined)).toEqual([]);
    expect(surfaceMissing([v], "w", () => false)).toEqual([v]);
    expect(surfaceMissing([v], "other", () => false)).toEqual([]);
  });

  it("says it is in step, and never sends what is too long", () => {
    expect(surfaceSteps([view("Same", 4, 2)], "w", () => "Same", sync())).toEqual([{ kind: "seen", id: "obj_abcd12", item: "n_1", rev: 4 }]);
    expect(surfaceSteps([view("Same", 4, 4)], "w", () => "Same", sync())).toEqual([]);
    expect(surfaceSteps([view("Short", 2, 2)], "w", () => "x".repeat(SURFACE_TEXT_MAX + 1), sync("Short"))).toEqual([]);
  });

  it("leaves alone what it cannot read, what is held, what is being written, and other scopes", () => {
    expect(surfaceSteps([view("New", 2, 1)], "w", () => undefined, sync())).toEqual([]);
    expect(surfaceSteps([view("New", 2, 1)], "other", () => "Old", sync())).toEqual([]);
    expect(surfaceSteps([view("New", 2, 1)], "w", () => "Old", { ...sync(), hold: () => true })).toEqual([]);
    expect(surfaceSteps([view("New", 2, 2)], "w", () => "Old", sync("New", [["n_1", "New"]]))).toEqual([]);
  });

  it("afterSteps moves the state on so a step is not done twice", () => {
    const s: SurfaceState = { on: true, objects: [view("Old", 2, 1)] };
    const pushed = afterSteps(s, [{ kind: "push", id: "obj_abcd12", item: "n_1", text: "Mine" }]);
    expect(pushed.objects[0]).toMatchObject({ text: "Mine", rev: 3, here: [{ item: "n_1", rev: 3 }] });
    expect(surfaceSteps(pushed.objects, "w", () => "Mine", sync("Mine"))).toEqual([]);
    const applied = afterSteps(s, [{ kind: "apply", id: "obj_abcd12", item: "n_1", text: "Old", rev: 2 }]);
    expect(applied.objects[0]?.here[0]?.rev).toBe(2);
    expect(afterSteps(s, [])).toBe(s);
  });
});

describe("where an item can be put (surfaceTargets)", () => {
  it("offers every other app that takes part, in the shell's order, and says where it already is or that it is on its way", async () => {
    const { surfaceTargets } = await import("@mini/types/oneSurface");
    expect(surfaceTargets(NOTES)).toEqual([{ app: CANVAS, put: "Put on a canvas" }, { app: "dev.mini.teamboard", put: "Put on a board" }]);
    expect(surfaceTargets(CANVAS, { elsewhere: [{ app: NOTES, appName: "Notes", where: "Notes" }] }, [NOTES])).toEqual([{ app: NOTES, put: "Put in Notes", where: "Notes" }]);
    expect(surfaceTargets("dev.mini.teamboard", { elsewhere: [], pending: { app: NOTES, appName: "Notes" } }, [NOTES])).toEqual([{ app: NOTES, put: "Put in Notes", pending: true }]);
    expect(surfaceTargets(NOTES, undefined, ["dev.mini.browser"])).toEqual([]);
  });
});
