// Clear history takes recently closed tabs along: they name the same pages, on the new tab page, in History and in Reopen closed tab.
import { beforeEach, describe, expect, it, vi } from "vitest";
import * as browser from "./mini";
import { boot, clearHistory, clearHistorySince, restoreHistory } from "./state";
import { changeRing, closedCount, closeTab, openTab, readRing, reopenClosedTab } from "./tabActions";
import { closedRows } from "./ui/StartClosed";
import { clearProfile } from "./profiles";
import { wv } from "./webview";
import { KV } from "./core/types";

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

  it("come back with Undo after a time of history, in their order, once", async () => {
    await openTab("https://stays.example/");
    await closePage("first"); await closePage("one"); await closePage("two");
    await changeRing((list) => list.map((r, i) => ({ ...r, closedAt: Date.now() - 1000 * (i + 1) })));
    vi.spyOn(browser.mini, "request").mockResolvedValue({ host: 0 } as never);
    try {
      const res = await clearHistorySince(Date.now() - 3_600_000);
      expect(await kept()).toBe("");
      await closePage("later");
      await restoreHistory(res.removed, browser.mini.context?.workspace, res.trail, res.closed);
      expect(await kept()).toBe("later two one first");
      expect(closedCount.value).toBe(4);
      await restoreHistory(res.removed, browser.mini.context?.workspace, res.trail, res.closed);
      expect(await kept()).toBe("later two one first");
    } finally { vi.restoreAllMocks(); }
  });

  it("go with the last visit to their page that is removed, and stay while there is another", async () => {
    await openTab("https://stays.example/");
    await closePage("one"); await closePage("twice"); await closePage("other");
    const at = Date.now(), visit = (name: string, ago: number) => ({ url: `https://${name}.example/`, title: name, visitedAt: at - ago, by: "you" as const });
    await browser.mini.kv.set(KV.history, [visit("twice", 9e6), visit("one", 3000), visit("twice", 2000), visit("other", 1000)]);
    await clearHistory((h) => h.visitedAt === at - 3000 || h.visitedAt === at - 2000);
    expect(await kept()).toBe("other twice");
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
