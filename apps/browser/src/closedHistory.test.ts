// Clear history takes recently closed tabs along: they name the same pages, on the new tab page, in History and in Reopen closed tab.
import { beforeEach, describe, expect, it, vi } from "vitest";
import * as browser from "./mini";
import { boot, clearHistory, clearHistorySince } from "./state";
import { changeRing, closedCount, closeTab, openTab, readRing, reopenClosedTab } from "./tabActions";
import { closedRows } from "./ui/StartClosed";
import { clearProfile } from "./profiles";
import { wv } from "./webview";

beforeEach(async () => {
  localStorage.clear();
  await browser.ready();
  await boot({ wipePrivate: false });
  await changeRing(() => []);
});
const closePage = async (name: string, profile?: string) => { await closeTab(await openTab(`https://${name}.example/`, profile ? { profile } : {})); };
const kept = async () => (await readRing()).map((r) => new URL(r.url).hostname.split(".")[0]).join(" ");

describe("recently closed tabs and Clear history", () => {
  it("go with all of history: nothing on the new tab page names them and nothing can be reopened", async () => {
    await openTab("https://stays.example/");
    await closePage("one"); await closePage("two");
    expect(closedRows()).toHaveLength(2);
    await clearHistory();
    expect(await kept()).toBe("");
    expect(closedRows()).toEqual([]);
    expect(closedCount.value).toBe(0);
    expect(await reopenClosedTab()).toBeNull();
  });

  it("go with the time that is cleared, and older ones stay", async () => {
    await openTab("https://stays.example/");
    await closePage("old");
    await changeRing((list) => list.map((r) => ({ ...r, closedAt: r.closedAt - 5 * 3_600_000 })));
    await closePage("new");
    await clearHistorySince(Date.now() - 3_600_000);
    expect(await kept()).toBe("old");
  });

  it("go with their project profile, and with no other", async () => {
    vi.spyOn(browser.mini, "cap").mockResolvedValue({} as never);
    vi.spyOn(wv, "clearStore").mockResolvedValue({ cleared: [] } as never);
    try {
      await openTab("https://stays.example/");
      await closePage("work", "project-birch"); await closePage("mine");
      await clearProfile("birch");
      expect(await kept()).toBe("mine");
    } finally { vi.restoreAllMocks(); }
  });
});
