// First look, the pure part: nothing while the lab is off, notes filtered by the open view, what was seen kept per app and version
// (a new version shows again), plain text clamped to the host's limits, damaged storage read as nothing seen, and where the card sits.
import { describe, expect, it } from "vitest";
import {
  ARROW_GAP, CARD_INSET, CARD_W, SEEN_KEY, clampText, cleanIntro, headHeight, introFor, markSeen, parseSeen, placeCard, readSeen, stepLabel, writeSeen,
  type IntroApp, type SeenMap, type StorageLike,
} from "./firstLook";

const app = (intro: unknown, version = "1.0.0", name: unknown = "Notes"): IntroApp => ({ id: "dev.acme.notes", version, manifest: { name: name as never, intro: intro as never } });
const THREE = {
  badge: "New",
  notes: [
    { title: "Notes has a pane", body: "Open it beside your mail." },
    { title: "Tags", body: "Tag a note from the list.", view: "list" },
    { title: "Share", body: "Send a note to a teammate." },
  ],
};

describe("introFor", () => {
  it("shows nothing while the lab is off, for a missing app, or for an app without an intro", () => {
    expect(introFor(app(THREE), "main", {}, false)).toBeNull();
    expect(introFor(undefined, "main", {}, true)).toBeNull();
    expect(introFor(app(undefined), "main", {}, true)).toBeNull();
  });

  it("keeps notes for any view and those for the open view, in order, with the badge", () => {
    const main = introFor(app(THREE), "main", {}, true)!;
    expect(main.badge).toBe("New");
    expect(main.steps.map((s) => s.index)).toEqual([0, 2]);
    expect(introFor(app(THREE), "list", {}, true)!.steps.map((s) => s.title)).toEqual(["Notes has a pane", "Tags", "Share"]);
  });

  it("skips what was seen in this version, so a view-only note still shows later; a new version shows everything again", () => {
    const seen = markSeen({}, "dev.acme.notes", "1.0.0", [0, 2]);
    expect(introFor(app(THREE), "main", seen, true)).toBeNull();
    expect(introFor(app(THREE), "list", seen, true)!.steps.map((s) => s.index)).toEqual([1]);
    expect(introFor(app(THREE, "1.1.0"), "main", seen, true)!.steps.map((s) => s.index)).toEqual([0, 2]);
  });
});

describe("the app's name", () => {
  it("comes from the manifest as plain text, clamped to 40 characters, and is empty without one", () => {
    expect(introFor(app(THREE), "main", {}, true)!.appName).toBe("Notes");
    expect(introFor(app(THREE, "1.0.0", " Acme\nNotes  <b>Pro</b> "), "main", {}, true)!.appName).toBe("Acme Notes <b>Pro</b>");
    const long = introFor(app(THREE, "1.0.0", "N".repeat(80)), "main", {}, true)!.appName;
    expect([...long].length).toBe(40);
    expect(long.endsWith("…")).toBe(true);
    expect(introFor(app(THREE, "1.0.0", null), "main", {}, true)!.appName).toBe("");
    expect(introFor(app(THREE, "1.0.0", 7), "main", {}, true)!.appName).toBe("");
  });
});

describe("markSeen", () => {
  it("adds to what this version saw and replaces another version's entry", () => {
    let seen: SeenMap = markSeen({}, "a", "1", [2]);
    seen = markSeen(seen, "a", "1", [0, 2]);
    expect(seen).toEqual({ a: { version: "1", notes: [0, 2] } });
    expect(markSeen(seen, "a", "2", [1])).toEqual({ a: { version: "2", notes: [1] } });
    expect(markSeen(seen, "b", "1", [0]).a).toEqual({ version: "1", notes: [0, 2] });
  });
});

describe("plain text", () => {
  it("folds control characters and space, and cuts at the limit in characters", () => {
    expect(clampText("two\nlines\t here ", 60)).toBe("two lines here");
    expect(clampText(42, 60)).toBe("");
    expect(clampText("é".repeat(60), 60)).toBe("é".repeat(60));
    const cut = clampText("x".repeat(80), 60);
    expect([...cut].length).toBe(60);
    expect(cut.endsWith("…")).toBe(true);
  });

  it("drops notes without a title or body, keeps at most three, and leaves markup as text", () => {
    const c = cleanIntro({ notes: [{ title: "", body: "b" }, { title: "<b>Hi</b>", body: "<a href=x>link</a>" }, { title: "t", body: "b" }, { title: "4th", body: "b" }] })!;
    expect(c.notes.map((n) => n.index)).toEqual([1, 2]);
    expect(c.notes[0]!.title).toBe("<b>Hi</b>");
    expect(c.badge).toBeUndefined();
    expect(cleanIntro({ notes: [] })).toBeNull();
    expect(cleanIntro({ notes: "x" })).toBeNull();
    expect(cleanIntro("x")).toBeNull();
  });

  it("numbers steps only when there is more than one", () => {
    expect(stepLabel(0, 3)).toBe("1 of 3");
    expect(stepLabel(0, 1)).toBe("");
  });
});

describe("storage", () => {
  it("reads damaged or foreign values as nothing seen, and a bare version as every note seen", () => {
    expect(parseSeen(null)).toEqual({});
    expect(parseSeen("{")).toEqual({});
    expect(parseSeen("[1]")).toEqual({});
    expect(parseSeen(JSON.stringify({ a: "1.0.0", b: { version: 2 }, c: { version: "3", notes: [0, -1, 7, 1.5, "2", 2] } }))).toEqual({
      a: { version: "1.0.0", notes: [0, 1, 2] },
      c: { version: "3", notes: [0, 2] },
    });
  });

  it("writes under its key, and storage that throws is never fatal", () => {
    const kept = new Map<string, string>();
    const ok: StorageLike = { getItem: (k) => kept.get(k) ?? null, setItem: (k, v) => { kept.set(k, v); } };
    writeSeen(ok, { a: { version: "1", notes: [0] } });
    expect(JSON.parse(kept.get(SEEN_KEY)!)).toEqual({ a: { version: "1", notes: [0] } });
    expect(readSeen(ok)).toEqual({ a: { version: "1", notes: [0] } });
    const bad: StorageLike = { getItem: () => { throw new Error("denied"); }, setItem: () => { throw new Error("full"); } };
    expect(readSeen(bad)).toEqual({});
    expect(() => writeSeen(bad, {})).not.toThrow();
    expect(readSeen(null)).toEqual({});
  });
});

describe("headHeight", () => {
  it("is the room above the pane's body, whatever head the frame drew", () => {
    expect(headHeight(40, 700, 92, null)).toBe(52);
    expect(headHeight(40, 700, 92, 36)).toBe(52);
    expect(headHeight(40, 700, 40, 36)).toBe(0); // a frame with no head: the body starts at the pane's top
  });
  it("falls back to the classic header, then to nothing, when the body is missing or not inside the pane", () => {
    expect(headHeight(40, 700, null, 36)).toBe(36);
    expect(headHeight(40, 700, 0, 36)).toBe(36);
    expect(headHeight(40, 700, 900, null)).toBe(0);
    expect(headHeight(40, 700, Number.NaN, Number.NaN)).toBe(0);
  });
});

describe("placeCard", () => {
  const vp = { w: 1600, h: 900 };
  it("sits inside the pane under its header", () => {
    expect(placeCard({ left: 400, top: 40, width: 800, height: 700 }, 36, vp)).toEqual({ left: 400 + CARD_INSET, top: 40 + 36 + ARROW_GAP, width: CARD_W });
  });
  it("narrows for a narrow pane and stays on screen", () => {
    const p = placeCard({ left: 1500, top: 40, width: 100, height: 700 }, 36, vp)!;
    expect(p.width).toBe(200);
    expect(p.left + p.width).toBeLessThanOrEqual(vp.w - CARD_INSET);
  });
  it("is null for a pane with no area", () => {
    expect(placeCard({ left: 0, top: 0, width: 0, height: 700 }, 36, vp)).toBeNull();
  });
});
