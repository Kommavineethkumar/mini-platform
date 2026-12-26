// The story so far in Where this session is (Trail, Labs; src/sessionWhere.ts `sessionStory`, docs/design/trail.md "The story so
// far"): how the session got here, from the same records as the rows (the path, this device's record of the app, Canvas's answer),
// newest first, each step tinted by its app, a time only where the path or a record holds one, and Canvas's words only when it
// answered the latest ask.
import { describe, expect, it } from "vitest";
import { TRAIL_BOARD_NOT_CONFIRMED, type TrailStop } from "@mini/kit";
import { sessionStory, type SessionStoryInput } from "../src/sessionWhere";

const BOARD: TrailStop = { from: "canvas", title: "Launch board", at: 100, back: { go: "f1:2" } };
const APP: TrailStop = { from: "builder", title: "Launch tracker", at: 200, back: { project: "p1" } };
const text = (i: SessionStoryInput) => sessionStory(i).map((s) => s.text);

describe("sessionStory", () => {
  it("tells each stop of the path as the hand-off it was, newest first, with the time the work left there", () => {
    const s = sessionStory({ trail: [BOARD, APP] });
    expect(s.map((x) => [x.app, x.text, x.at])).toEqual([
      ["builder", "Sent from Launch tracker to Creative", 200],
      ["canvas", "Sent from Launch board to Builder", 100],
    ]);
    expect(s.map((x) => x.open?.title)).toEqual(["Open Launch tracker in Builder", "Open Launch board in Canvas"]);
    expect(s[1]?.open?.params).toEqual({ go: "f1:2" });
  });

  it("says what came here: a sketch for review, or the differences to talk over", () => {
    expect(text({ trail: [BOARD], sketched: true })).toEqual(["Sketch sent from Launch board for review"]);
    expect(text({ trail: [BOARD], talk: true, sketched: true })).toEqual(["Differences sent from Launch board to talk over"]);
    // A name an app gave a place it knows no name for reads lower-case in the sentence.
    expect(text({ trail: [{ ...BOARD, title: "The board" }] })).toEqual(["Sent from the board to Creative"]);
  });

  it("adds the app the sketch's review followed into, after the path, with this device's time only where it has one", () => {
    const s = sessionStory({ trail: [BOARD], sketched: true, made: { project: "p9", name: "Signup" }, madeAt: 300 });
    expect(s.map((x) => [x.key, x.app, x.at])).toEqual([["made", "builder", 300], ["stop:0", "canvas", 100]]);
    expect(s[0]?.text).toBe("App made in Builder from the reviewed sketch · Signup");
    expect(s[0]?.open?.params).toEqual({ project: "p9" });
    // From the listing only (another device): no time, still after the path.
    const listed = sessionStory({ trail: [BOARD], made: { project: "p9", name: "" }, appName: "Tally" });
    expect(listed.map((x) => [x.key, "at" in x])).toEqual([["made", false], ["stop:0", true]]);
    expect(listed[0]?.text).toBe("App made in Builder from the reviewed sketch · Tally");
  });

  it("adds the boards Canvas says show the session, the oldest first in the story, in Canvas's words only when it answered", () => {
    const boards = [{ name: "Design team", back: { go: "a" } }, { name: "Copy of the board", back: { go: "b", board: "c1" } }];
    const s = sessionStory({ trail: [BOARD], boards });
    expect(s.map((x) => x.text)).toEqual(["Put on Design team", "Put on copy of the board", "Sent from Launch board to Creative"]);
    expect(s.every((x) => x.note === undefined)).toBe(true);
    const later = sessionStory({ trail: [BOARD], boards, boardsConfirmed: false });
    expect(later.filter((x) => x.key.startsWith("board")).map((x) => x.note)).toEqual([TRAIL_BOARD_NOT_CONFIRMED, TRAIL_BOARD_NOT_CONFIRMED]);
    // Open, never Update: the story opens the place; the row offers Update.
    expect(later.find((x) => x.key.startsWith("board"))?.open?.label).toBe("Open");
  });

  it("adds the talk's board Canvas named where the path does not know it, first in the story", () => {
    const s = sessionStory({ talk: true, talkBoard: { name: "Launch board", back: { go: "f9" }, confirmed: false }, made: { project: "p9", name: "Signup" } });
    expect(s.map((x) => [x.key, x.note ?? null])).toEqual([["made", null], ["talk", TRAIL_BOARD_NOT_CONFIRMED]]);
    expect(s[1]?.text).toBe("Differences sent from Launch board to talk over");
  });

  it("never invents a time, opens nothing for a Creative stop, and carries no people or ids", () => {
    const s = sessionStory({ trail: [{ from: "creative", title: "Kickoff", at: 50 }, BOARD], boards: [{ name: "Design team", back: { go: "a" } }] });
    expect(s.find((x) => x.app === "creative")?.open).toBeNull();
    expect(s.find((x) => x.key.startsWith("board"))).not.toHaveProperty("at");
    expect(JSON.stringify(s.map(({ open: _o, ...rest }) => rest))).not.toMatch(/p1|f1:2|Rico/);
  });

  it("is empty for a session this device knows nothing about", () => {
    expect(sessionStory({})).toEqual([]);
  });
});
