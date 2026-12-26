// @vitest-environment happy-dom
// Comments feel anchored (commentMotion.ts): the board glides to a comment's frame keeping the zoom when the frame is
// in view, new markers drop in (but not every marker on opening a board), the count pops only for someone else's
// comment, and every motion is instant with less motion, in the stylesheet's two places and in the code.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { COMMENT_GLIDE_MS, freshSince, markerOf, newFromOthers, replay, viewToShow } from "../src/commentMotion";
import type { ThreadView } from "../src/feedback";
import type { ShapeId } from "../src/model";

const css = readFileSync(join(__dirname, "..", "src", "styles.css"), "utf8");

const thread = (id: string, author: string, pending = false): ThreadView => ({
  id: id as ThreadView["id"], replies: [], orphan: false, ...(pending ? { pending: true as const } : {}),
  value: { kind: "thread", frame: "f1" as ShapeId, author: { id: author, name: author }, text: "Hi", created: 1, resolved: null },
});

describe("gliding to a comment's frame", () => {
  it("glides for about a third of a second", () => expect(COMMENT_GLIDE_MS).toBe(320));

  it("keeps the zoom and centres the frame when it is already in view", () => {
    const v = { x: 0, y: 0, zoom: 2 }, to = viewToShow({ x: 100, y: 100, w: 200, h: 150 }, 800, 600, v);
    expect(to.zoom).toBe(2);
    expect(to.x + 400 / to.zoom).toBe(200);
    expect(to.y + 300 / to.zoom).toBe(175);
  });

  it("keeps the zoom for a frame out of view that fits, and zooms out only as far as needed for one that does not", () => {
    expect(viewToShow({ x: 5000, y: 5000, w: 100, h: 100 }, 800, 600, { x: 0, y: 0, zoom: 1 }).zoom).toBe(1);
    expect(viewToShow({ x: 5000, y: 5000, w: 1440, h: 100 }, 800, 600, { x: 0, y: 0, zoom: 1 }).zoom).toBeCloseTo(0.5);
  });
});

describe("what is new", () => {
  it("takes in what is there when comments open, then names only what arrives", () => {
    const seen = { ids: null as Set<string> | null };
    expect([...freshSince(seen, false, ["a"])]).toEqual([]);
    expect(seen.ids).toBeNull();
    expect([...freshSince(seen, true, ["a", "b"])]).toEqual([]);
    expect([...freshSince(seen, true, ["a", "b", "c"])]).toEqual(["c"]);
    expect([...freshSince(seen, true, ["a", "b", "c"])]).toEqual([]);
  });

  it("pops the count for someone else's new comment, never for mine or one still being sent", () => {
    const seen = { ids: null as Set<string> | null };
    expect(newFromOthers(seen, true, [thread("t1", "ada")], "me")).toBe(0);
    expect(newFromOthers(seen, true, [thread("t1", "ada"), thread("t2", "me")], "me")).toBe(0);
    expect(newFromOthers(seen, true, [thread("t1", "ada"), thread("t2", "me"), thread("t3", "ada", true)], "me")).toBe(0);
    expect(newFromOthers(seen, true, [thread("t1", "ada"), thread("t2", "me"), thread("t3", "ada")], "me")).toBe(1);
  });
});

describe("one-shot motions", () => {
  afterEach(() => document.documentElement.removeAttribute("data-motion"));

  it("sets the motion afresh and takes it off when that motion ends", () => {
    const box = document.createElement("div"), pin = document.createElement("button");
    pin.dataset.frame = "f1";
    box.append(pin);
    expect(markerOf(box, "f1" as ShapeId)).toBe(pin);
    expect(markerOf(box, "f2" as ShapeId)).toBeNull();
    // On the board each marker sits in the plain wrapper that places it: the marker is the button inside.
    const at = document.createElement("div"), inside = document.createElement("button");
    at.dataset.frame = "f2"; inside.dataset.frame = "f2";
    at.append(inside); box.append(at);
    expect(markerOf(box, "f2" as ShapeId)).toBe(inside);
    replay(pin, "data-pulse", "canvas-pin-pulse");
    expect(pin.hasAttribute("data-pulse")).toBe(true);
    const other = new Event("animationend") as AnimationEvent;
    Object.defineProperty(other, "animationName", { value: "canvas-pin-in" });
    pin.dispatchEvent(other);
    expect(pin.hasAttribute("data-pulse")).toBe(true);
    const done = new Event("animationend") as AnimationEvent;
    Object.defineProperty(done, "animationName", { value: "canvas-pin-pulse" });
    pin.dispatchEvent(done);
    expect(pin.hasAttribute("data-pulse")).toBe(false);
  });

  it("does nothing with less motion", () => {
    document.documentElement.setAttribute("data-motion", "reduced");
    const pin = document.createElement("button");
    replay(pin, "data-pulse", "canvas-pin-pulse");
    expect(pin.hasAttribute("data-pulse")).toBe(false);
  });
});

describe("the comment markers' stylesheet", () => {
  const reducedBlock = css.slice(css.indexOf("@media (prefers-reduced-motion: reduce) {\n  .mini-dialog.canvas-keys"));

  it("steps a resolved marker back without fading its number: no fill, no lift, a dashed edge; colours change with the fast duration", () => {
    const resolved = /\.fb-pin\[data-resolved\] \{([^}]*)\}/.exec(css)?.[1] ?? "";
    expect(resolved).toMatch(/border: 2px dashed var\(--ok\); box-shadow: none;/);
    expect(resolved).not.toMatch(/opacity/);
    expect(css).toMatch(/\.fb-pin \{ transition: opacity var\(--dur-layout\) var\(--ease\), background-color var\(--dur-fast\) var\(--ease\)/);
  });

  it("is instant with less motion, by the kit's setting and by the system's", () => {
    for (const sel of [".fb-pin[data-arrive]", ".fb-pin[data-pulse]::after", ".fb-count[data-pop]"]) {
      expect(css).toContain(`:root[data-motion="reduced"] .canvas-app ${sel}`);
      expect(reducedBlock).toContain(`.canvas-app ${sel}`);
    }
    expect(css).toContain(':root[data-motion="reduced"] .canvas-app .fb-pin { transition: none; }');
    expect(reducedBlock).toContain(".canvas-app .fb-pin { transition: none; }");
  });

  it("keeps markers out of print", () => {
    expect(css).toMatch(/@media print \{ \.canvas-app \.fb-pins, \.canvas-app \.annot-pins \{ display: none; \} \}/);
  });
});
