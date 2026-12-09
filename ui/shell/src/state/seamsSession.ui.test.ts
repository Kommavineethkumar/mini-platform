// @vitest-environment happy-dom
import { afterEach, describe, expect, it } from "vitest";
import { labSeams, resetLabsForTest } from "./labs";
import { clearSeams, recordIntentSeam, recordSeam, seamLog, seamPairsNow, tabDropSeam } from "./seamsSession";
import { SEAM_CAP } from "./seams";

const browser = { app: "dev.mini.browser", item: "b1" };
const notes = { app: "dev.mini.notes", item: "n1" };

afterEach(() => { clearSeams(); resetLabsForTest(); });

describe("seam log for the session", () => {
  it("records nothing while the lab is off", () => {
    expect(labSeams.value).toBe(false);
    expect(recordSeam({ from: browser, to: notes, kind: "paste", content: "text" })).toBe(false);
    expect(recordIntentSeam(browser, "dev.mini.notes", "share.url", { url: "https://a.invalid" })).toBe(false);
    expect(seamLog.value).toEqual([]);
  });

  it("records crossings with the lab on, and aggregates them by pair", () => {
    labSeams.value = true;
    expect(recordSeam({ from: browser, to: notes, kind: "drop", content: "file" }, 10)).toBe(true);
    expect(recordIntentSeam(browser, "dev.mini.notes", "share.url", { url: "https://a.invalid", title: "Fares" }, 20)).toBe(true);
    expect(recordSeam({ from: browser, to: browser, kind: "drop", content: "link" }, 30)).toBe(false); // nothing crossed
    expect(seamLog.value).toEqual([
      { from: browser, to: notes, kind: "drop", content: "file", at: 10 },
      { from: browser, to: { app: "dev.mini.notes" }, kind: "share", content: "link", at: 20 },
    ]);
    expect(JSON.stringify(seamLog.value)).not.toContain("a.invalid"); // never the content
    expect(seamPairsNow.value.map((p) => p.count)).toEqual([1, 1]); // the app-only end is its own pair until a pane is known
  });

  it("keeps at most the cap", () => {
    labSeams.value = true;
    for (let i = 0; i < SEAM_CAP + 3; i++) recordSeam({ from: browser, to: notes, kind: "paste", content: "text" }, i);
    expect(seamLog.value).toHaveLength(SEAM_CAP);
    expect(seamPairsNow.value[0]).toMatchObject({ count: SEAM_CAP, lastAt: SEAM_CAP + 2 });
  });

  it("forgets the log when the lab is turned off", () => {
    labSeams.value = true;
    recordSeam({ from: browser, to: notes, kind: "paste", content: "text" }, 1);
    expect(seamLog.value).toHaveLength(1);
    labSeams.value = false;
    expect(seamLog.value).toEqual([]);
  });

  it("names the crossing a Browser tab dropped on another pane makes", () => {
    const tab = { appId: "dev.mini.browser", tabId: "t1", url: "https://a.invalid", title: "A", sourceInstance: "b1" };
    expect(tabDropSeam(tab, "b2")).toEqual({ from: { app: "dev.mini.browser", item: "b1" }, to: { app: "dev.mini.browser", item: "b2" }, kind: "drop", content: "link" });
    expect(tabDropSeam(tab, "b1")).toBeNull();
    expect(tabDropSeam(tab, undefined)).toBeNull();
  });
});
