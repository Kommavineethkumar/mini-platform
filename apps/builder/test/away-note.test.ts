// While Builder works and the person is elsewhere: what it tells Mini, and that the manifest has the card for each.
import { topbarActivities as ta } from "@mini/types";
import { describe, expect, it } from "vitest";
import manifest from "../manifest.json";
import { AWAY_MIN_MS, type AwayWhat, awayNote, awayWhat } from "../src/core/awayNote";

describe("telling someone who went elsewhere", () => {
  it("says a new app is ready, a change is made, an answer is needed or it could not finish, and nothing for their own Stop or Not now", () => {
    const turn = (outcome: string | null, o: { asked?: boolean; first?: boolean } = {}) => awayWhat({ outcome, asked: false, first: true, ...o });
    expect(turn("ok")).toBe("ready");
    expect(turn("ok", { first: false })).toBe("changed");
    expect(turn("unsent", { asked: true })).toBe("asks");
    expect([turn("failed"), turn("unsent")]).toEqual(["stopped", "stopped"]);
    expect([turn("declined"), turn("stopped"), turn(null)]).toEqual([null, null, null]);
  });

  it("is quiet while Builder is on screen and for a quick change, but not about an answer it waits for", () => {
    expect(awayNote("ready", false, AWAY_MIN_MS * 10)).toBeNull();
    expect(awayNote("changed", true, AWAY_MIN_MS - 1)).toBeNull();
    expect(awayNote(null, true, AWAY_MIN_MS)).toBeNull();
    expect(awayNote("ready", true, AWAY_MIN_MS)).toEqual({ name: "build.ready", fallback: { title: "Your app is ready", priority: "normal" } });
    expect(awayNote("asks", true, 1)).toMatchObject({ name: "build.asks", fallback: { priority: "high" } });
  });

  it("each has one valid card, whose words are safe on a shared screen", () => {
    expect(ta.validateActivities(manifest)).toBeUndefined();
    const acts = ta.activitiesOf(manifest);
    for (const what of ["ready", "changed", "asks", "stopped"] as AwayWhat[]) {
      const name = awayNote(what, true, AWAY_MIN_MS)?.name ?? "";
      const event = { source: "app" as const, name, data: {} };
      const hit = acts.filter((a) => a.triggers.some((t) => ta.matches(t, event)));
      expect(hit.map((a) => a.title)).toEqual([awayNote(what, true, AWAY_MIN_MS)?.fallback?.title]);
      expect(JSON.stringify(hit)).not.toMatch(/\{[a-z]+\}/i);
    }
  });
});
