// Quit while work is running (flow SRC-13): what counts as running (the island's list and the sidebar's runs, as the Pointer
// tail merges them, without approvals, timers or voice), the question's words, and that nothing running quits at once.
import { describe, expect, it, vi } from "vitest";
import type { PresentedActivity } from "@mini/sdk/island";
import { AGENT_APP, runsFrom, type TailItem } from "./pointerTail";
import { QUIT_LIST_MAX, quitOrAsk, quitQuestion, runningWork, runningWorkFrom, workLine } from "./quitAsk";
import type { SbEntry } from "./sidebarModel";
import { must } from "../testSupport";

const act = (o: Partial<PresentedActivity> & { key: string; appId: string }): PresentedActivity =>
  ({ id: o.key, kind: "progress", title: "", appName: o.appId, stale: false, ...o }) as PresentedActivity;
const run = (id: string, o: Partial<SbEntry> = {}): SbEntry => ({
  appId: AGENT_APP, id: `run:${id}`, kind: "run", title: "Working…", subtitle: `Release bot ${id}`, parentId: "c1",
  state: { agent: true, loading: true }, actions: [{ id: "stop", label: "Stop run", destructive: true }], ...o,
});
const item = (kind: TailItem["kind"], label: string, line: string): TailItem => ({ key: `${kind}:${line}`, kind, label, line, appId: "x" });

describe("what is running when Quit is chosen", () => {
  it("is the island's downloads and tracked jobs and the sidebar's Agent runs, in the island's order", () => {
    const presented = [
      act({ key: "browser/d1", appId: "dev.mini.browser", appName: "Browser", kind: "download", title: "harbour-2.4.dmg" }),
      act({ key: "recipes/r1", appId: "dev.mini.recipes", appName: "Recipes", kind: "progress", title: "Morning tidy, step 2 of 5" }),
      act({ key: "agent/a", appId: AGENT_APP, appName: "Agent", kind: "agent", title: "Agent" }),
    ];
    const work = runningWorkFrom(presented, runsFrom([run("r1"), run("r2", { state: { agent: true, loading: false } })]), 0);
    expect(work.map((w) => [w.kind, workLine(w)])).toEqual([
      ["download", "Download: harbour-2.4.dmg"],
      ["work", "Recipes: Morning tidy, step 2 of 5"],
      ["agent", "Agent run: Release bot r1 · working"],
      ["agent", "Agent run: Release bot r2 · waiting for you"],
    ]);
  });

  it("leaves out approvals, timers, voice, and anything that has ended or gone stale", () => {
    const presented = [
      act({ key: "core.requests/@island", appId: "core.requests", title: "Send mail?", legacy: { state: "needs", requestId: "q1" } }),
      act({ key: "clock/t", appId: "dev.mini.clock", kind: "timer", title: "Tea" }),
      act({ key: "voice/v", appId: "dev.mini.voice", kind: "recording", title: "Listening" }),
      act({ key: "voice/l", appId: "dev.mini.voice", legacy: { state: "listening" } }),
      act({ key: "browser/d1", appId: "dev.mini.browser", kind: "download", title: "done.zip", endedAt: 5 }),
      act({ key: "browser/d2", appId: "dev.mini.browser", kind: "download", title: "old.zip", stale: true }),
      act({ key: "media/m", appId: "dev.mini.music", kind: "media", title: "Song" }),
      act({ key: "x/n", appId: "dev.mini.x", kind: "generic", title: "Saved" }),
      act({ key: "x/@island", appId: "dev.mini.x", legacy: { state: "done" } }),
    ];
    expect(runningWorkFrom(presented, [], 0)).toEqual([]);
  });

  it("counts an old-style entry only while it says it is working", () => {
    const work = runningWorkFrom([act({ key: "x/@island", appId: "dev.mini.x", appName: "Builder", title: "Building", legacy: { state: "working" } })], [], 0);
    expect(work.map(workLine)).toEqual(["Builder: Building"]);
  });

  it("keeps only the kinds quitting would stop", () => {
    const all = (["agent", "approval", "download", "timer", "voice", "work"] as const).map((k) => item(k, k, "x"));
    expect(runningWork(all).map((i) => i.kind)).toEqual(["agent", "download", "work"]);
  });
});

describe("the question", () => {
  it("is none with nothing running", () => {
    expect(quitQuestion([])).toBeNull();
  });

  it("names one thing and says quitting stops it", () => {
    expect(quitQuestion([item("download", "Download", "harbour-2.4.dmg · 71%")])).toEqual({
      title: "Quit Mini?", body: "One thing is still running. Quitting stops it.", list: ["Download: harbour-2.4.dmg · 71%"],
    });
  });

  it("counts several and lists each, as the mock does", () => {
    const q = quitQuestion([item("agent", "Agent run", "Release bot: tests · working"), item("download", "Download", "harbour-2.4.dmg · 71%")]);
    expect(q?.body).toBe("Two things are still running. Quitting stops them. An Agent job goes on when you open the Agent again.");
    expect(q?.list).toEqual(["Agent run: Release bot: tests · working", "Download: harbour-2.4.dmg · 71%"]);
  });

  it("lists at most a few by name and counts the rest", () => {
    const many = Array.from({ length: QUIT_LIST_MAX + 3 }, (_, i) => item("work", "Recipes", `step ${i + 1}`));
    const q = must(quitQuestion(many), "the question");
    expect(q.body).toBe("Eight things are still running. Quitting stops them.");
    expect(q.list).toHaveLength(QUIT_LIST_MAX + 1);
    expect(q.list.at(-1)).toBe("and 3 more");
  });

  it("says a large count in figures", () => {
    expect(quitQuestion(Array.from({ length: 12 }, (_, i) => item("work", "W", `${i}`)))?.body).toBe("12 things are still running. Quitting stops them.");
  });

  it("does not repeat a label that is the whole line", () => {
    expect(workLine(item("work", "Recipes", "Recipes"))).toBe("Recipes");
    expect(workLine(item("work", "Recipes", ""))).toBe("Recipes");
  });
});

describe("choosing Quit", () => {
  it("quits at once with nothing running, and asks nothing", () => {
    const quit = vi.fn(), ask = vi.fn();
    expect(quitOrAsk([], quit, ask)).toBe("quit");
    expect(quit).toHaveBeenCalledTimes(1);
    expect(ask).not.toHaveBeenCalled();
  });

  it("only asks while something runs: Quit anyway (a danger button) is the person's own press, never this call", () => {
    const quit = vi.fn(), ask = vi.fn();
    expect(quitOrAsk([item("download", "Download", "a.zip")], quit, ask)).toBe("asked");
    expect(quit).not.toHaveBeenCalled();
    expect(ask).toHaveBeenCalledWith({ title: "Quit Mini?", body: "One thing is still running. Quitting stops it.", list: ["Download: a.zip"], confirm: "Quit anyway", danger: true });
  });
});
