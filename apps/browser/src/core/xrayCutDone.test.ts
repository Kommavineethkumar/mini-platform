// X-ray (Labs), widening a thread's or a layer's cut to every site: which sites each Undo touches, and the words.
import { describe, expect, it } from "vitest";
import { stepLine, stepUndoable, stepUndoTitle, WIDEN_BUTTON, widenTitle } from "./xrayCutDone";

describe("X-ray, widen a cut", () => {
  it("undoes only what the press cut and still holds as it left it", () => {
    expect(stepUndoable(null, ["a.test"])).toEqual([]);
    const here = { sites: ["a.test", "b.test"], everywhere: false };
    expect(stepUndoable(here, ["b.test", "c.test"], ["a.test"]), "a press here looks only at this site's cuts").toEqual(["b.test"]);
    const every = { sites: ["a.test", "b.test"], everywhere: true };
    expect(stepUndoable(every, ["a.test"], ["b.test"]), "a press everywhere looks only at the every-site cuts").toEqual(["b.test"]);
    expect(stepUndoable(every, ["a.test", "b.test"])).toEqual([]);
  });

  it("says what each press did and will do, in plain words", () => {
    expect(WIDEN_BUTTON).toBe("Cut everywhere");
    expect(stepLine({ sites: [], everywhere: false }, 2, "news.test", false)).toBe("Cut 2 sites on news.test. Reload to see this page without them.");
    expect(stepLine({ sites: [], everywhere: true }, 1, "news.test", false)).toBe("Cut 1 site on every site. Reload to see this page without it.");
    expect(stepLine({ sites: [], everywhere: true }, 2, "news.test", true)).toBe("Cut 2 sites on every site in private tabs. Reload to see this page without them.");
    expect(widenTitle(["doubleclick.net", "google-analytics.com"], "news.test", false)).toBe("Cut doubleclick.net and google-analytics.com on every site, not just news.test. Pages the same company runs still load them.");
    expect(widenTitle(["hotjar.com"], "news.test", true)).toBe("Cut hotjar.com on every site in private tabs, until the Browser closes. Pages the same company runs still load it.");
    expect(stepUndoTitle({ sites: [], everywhere: false }, ["a.test", "b.test"], "news.test")).toBe("Let pages of news.test load from them again");
    expect(stepUndoTitle({ sites: [], everywhere: true }, ["a.test"], "news.test")).toBe("Let every other site load from a.test again, and keep it cut on news.test");
  });

  it("writes no em dash", () => {
    const words = [widenTitle(["a.test"], "news.test", false), stepUndoTitle({ sites: [], everywhere: true }, ["a.test"], "news.test")];
    for (const w of words) expect(w).not.toContain("\u2014");
  });
});
