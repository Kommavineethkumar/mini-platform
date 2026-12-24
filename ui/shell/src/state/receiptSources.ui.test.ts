// @vitest-environment happy-dom
// The data receipt's lines read the real stores and forget through each store's own clear path.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { api } from "../api/client";
import { RECALL_KEY, captureRecall, emptyRecall, noteRecall } from "./layoutRecall";
import { __resetRecallForTests, keptLayouts } from "./layoutRecallStore";
import { journal, journalKey, __resetJournalForTests } from "./journalStore";
import { cairnState, cairnKey, resetCairnForTest } from "./cairnStore";
import { emptyCairn, type Stone } from "./cairn";
import { emptyJournal, type JournalEntry } from "./journal";
import { labCairn, labRecall, labTape } from "./labs";
import { activeWorkspaceId, apps, toasts } from "./store";
import {
  HOST_PAGE, RECEIPT_SOURCES, activitySource, agentMemorySource, cookiesSource, downloadsSource, historySource, journalSource, layoutsSource, lookAgainSource, pageWordsSource, readReceipt, stonesSource, tapeSource, usageSource,
} from "./receiptSources";
import { TAPE_KEY } from "./deskTape";
import { __resetTapeForTests } from "./deskTapeStore";
import type { ShellApp } from "../api/client";

const now = new Date(2026, 11, 3, 15, 0).getTime();
const midnight = new Date(2026, 11, 3).getTime();
const ctx = { now, device: "this Mac" };
const retention = { classes: { history: { days: 0, source: "default" }, audit: { days: 90, source: "default" }, transcripts: { days: 30, source: "default" } }, preview: { count: 0, answered: null }, lastSweep: null };

const seedLayouts = () => {
  const mk = (id: string, at: number) => captureRecall({ mode: 2, items: [{ id: "a" + id, appId: "browser", viewId: "main", slot: "pane" }, { id: "b" + id, appId: id, viewId: "main", slot: "pane" }] }, { maxCols: 3, now: at, where: { workspace: "" }, name: (i) => i.appId, id })!;
  let r = noteRecall(emptyRecall, mk("old", now - 3 * 86_400_000), now - 3 * 86_400_000);
  r = noteRecall(r, mk("new", now - 3_600_000), now - 3_600_000);
  localStorage.setItem(RECALL_KEY, JSON.stringify(r));
};
const entry = (id: string, at: number, extra: Partial<JournalEntry> = {}): JournalEntry => ({ id, at, until: at, kind: "open", panes: [], sig: id, sentence: "You opened Notes", state: "draft", ...extra });
const stone = (id: string, createdAt: number, extra: Partial<Stone> = {}): Stone => ({ id, paneId: "p", appId: "notes", viewId: "main", app: "Notes", title: "Plan", kind: "edit", where: {}, about: "Finish the plan", state: "draft", how: "left", createdAt, ...extra });
const app = (id: string, name: string): ShellApp => ({ id, enabled: true, manifest: { name } } as unknown as ShellApp);

beforeEach(() => {
  localStorage.clear();
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(now);
  __resetRecallForTests();
  __resetJournalForTests();
  resetCairnForTest();
  apps.value = [];
  toasts.value = [];
  vi.spyOn(api, "dpRetention").mockResolvedValue(retention as never);
});
afterEach(() => { vi.restoreAllMocks(); vi.useRealTimers(); labRecall.value = false; apps.value = []; });

describe("browsing history", () => {
  it("counts today's visits from the host and forgets them with Delete browsing data's own call", async () => {
    const list = vi.spyOn(api, "historyList").mockResolvedValue({ entries: [{ id: "1" }, { id: "2" }, { id: "3" }] });
    const clear = vi.spyOn(api, "clearBrowsingHistory").mockResolvedValue({ cleared: 3 });
    const l = (await historySource.read(ctx))!;
    expect(list).toHaveBeenCalledWith({ since: midnight, limit: HOST_PAGE });
    expect(l).toMatchObject({ label: "Browsing history today", count: 3, capped: false, keepsFor: "until you delete it", undoable: false, where: "On this Mac" });
    expect(await l.forget!()).toEqual({ forgot: true });
    expect(clear).toHaveBeenCalledWith({ since: midnight });
  });

  it("says a full page as a floor", async () => {
    vi.spyOn(api, "historyList").mockResolvedValue({ entries: Array.from({ length: HOST_PAGE }, (_, i) => ({ id: String(i) })) });
    expect(await historySource.read(ctx)).toMatchObject({ count: HOST_PAGE, capped: true });
  });
});

describe("layouts (Half-remembered)", () => {
  it("is listed with the lab off when a record is still kept, and forgetting removes the record", async () => {
    seedLayouts();
    const l = (await layoutsSource.read(ctx))!;
    expect(l).toMatchObject({ count: 2, today: 1, keepsFor: "for 90 days", undoable: false });
    await l.forget!();
    expect(localStorage.getItem(RECALL_KEY)).toBeNull();
    expect(keptLayouts(now)).toHaveLength(0);
    expect(await layoutsSource.read(ctx)).toBeNull();
  });

  it("reads the same record with the lab on", async () => {
    seedLayouts();
    labRecall.value = true;
    expect((await layoutsSource.read(ctx))!.count).toBe(2);
  });
});

describe("journal", () => {
  it("counts this workspace's entries without gaps, and forgets through the Journal with its own Undo", async () => {
    journal.value = { ...emptyJournal(), entries: [entry("a", now - 60_000), entry("g", now - 120_000, { kind: "gap" }), entry("k", midnight - 3_600_000, { state: "kept", keptAt: midnight - 3_600_000, keepFor: 7 })] };
    const l = (await journalSource.read(ctx))!;
    expect(l).toMatchObject({ count: 2, today: 1, undoable: true, keepsFor: "drafts until midnight, kept ones for 7 days" });
    expect(await l.forget!()).toEqual({ forgot: true, said: true });
    expect(journal.value.entries).toHaveLength(0);
    expect(localStorage.getItem(journalKey(activeWorkspaceId.peek()))).toContain('"entries":[]');
    const t = toasts.value.at(-1)!;
    expect(t.text).toBe("Forgot the journal.");
    t.onAction!();
    expect(journal.value.entries).toHaveLength(3);
  });

  it("is not listed when the journal is empty", async () => {
    expect(await journalSource.read(ctx)).toBeNull();
  });
});

describe("desk tape (labs.tape)", () => {
  const moment = (id: string, at: number) => ({ id, at, until: at, mode: 1, weights: [1], workspace: "", panes: [{ col: 0, appId: "notes", viewId: "main", app: "Notes", address: "https://example.com/a" }] });
  beforeEach(() => { __resetTapeForTests(); labTape.value = false; });
  afterEach(() => { __resetTapeForTests(); labTape.value = false; });

  it("lists what the device holds even with the lab off, counts only what has not aged out, and forgets all of it", async () => {
    localStorage.setItem(TAPE_KEY, JSON.stringify({ moments: [moment("old", now - 40 * 86_400_000), moment("a", now - 3_600_000), moment("b", midnight - 3_600_000)] }));
    const l = await tapeSource.read(ctx);
    expect(l).toMatchObject({ id: "tape", count: 2, today: 1, undoable: false, keepsFor: "for 30 days", forgetWhat: "the desk history" });
    expect(localStorage.getItem(TAPE_KEY)).toContain('"old"'); // reading counts, it does not rewrite
    expect(await l?.forget?.()).toEqual({ forgot: true });
    expect(localStorage.getItem(TAPE_KEY)).toBeNull();
    expect(await tapeSource.read(ctx)).toBeNull();
  });

  it("is not listed when nothing is kept", async () => {
    expect(await tapeSource.read(ctx)).toBeNull();
  });
});

describe("stones (Cairn)", () => {
  beforeEach(() => { labCairn.value = true; });
  afterEach(() => { labCairn.value = false; });
  it("shows no line while the lab is off, and the stored stones return when it is on again", async () => {
    resetCairnForTest({ ...emptyCairn(), stones: [stone("s1", now - 60_000)] });
    labCairn.value = false;
    expect(await stonesSource.read(ctx)).toBeNull();
    expect(cairnState.value.stones).toHaveLength(1);
    labCairn.value = true;
    expect(await stonesSource.read(ctx)).toMatchObject({ count: 1 });
  });
  it("counts live stones, forgets them all and puts them back on Undo", async () => {
    resetCairnForTest({ ...emptyCairn(), stones: [stone("s1", now - 60_000), stone("s2", now - 30_000, { state: "kept", keptAt: now - 30_000 })] });
    const l = (await stonesSource.read(ctx))!;
    expect(l).toMatchObject({ count: 2, today: 2, undoable: true });
    const r = await l.forget!();
    expect(r.forgot).toBe(true);
    expect(cairnState.value.stones).toHaveLength(0);
    expect(localStorage.getItem(cairnKey(activeWorkspaceId.peek()))).toContain('"stones":[]');
    r.undo!();
    expect(cairnState.value.stones.map((x) => x.id)).toEqual(["s1", "s2"]);
  });
});

describe("app use counts", () => {
  it("lists the host's counters and clears them with the host's own call", async () => {
    vi.spyOn(api, "usage").mockResolvedValue({ enabled: true, proactive: true, windowDays: 30, apps: [{ app: "a", opens: 3, actions: [] }, { app: "b", opens: 1, actions: [] }] });
    const clear = vi.spyOn(api, "usageClear").mockResolvedValue({ cleared: true });
    const l = (await usageSource.read(ctx))!;
    expect(l).toMatchObject({ count: 2, keepsFor: "for 30 days", unit: ["app", "apps"] });
    await l.forget!();
    expect(clear).toHaveBeenCalledOnce();
  });

  it("is not listed with counting off and nothing kept", async () => {
    vi.spyOn(api, "usage").mockResolvedValue({ enabled: false, proactive: true, windowDays: 30, apps: [] });
    expect(await usageSource.read(ctx)).toBeNull();
  });
});

describe("activity log", () => {
  it("counts today's entries and cannot be forgotten here", async () => {
    const act = vi.spyOn(api, "activity").mockResolvedValue([{}, {}] as never);
    const l = (await activitySource.read(ctx))!;
    expect(act).toHaveBeenCalledWith({ since: midnight, limit: HOST_PAGE });
    expect(l).toMatchObject({ count: 2, keepsFor: "for 90 days" });
    expect(l.forget).toBeUndefined();
    expect(l.note).toContain("can't be forgotten here");
  });

  it("says when the organization holds it", async () => {
    vi.spyOn(api, "activity").mockResolvedValue([] as never);
    vi.spyOn(api, "dpRetention").mockResolvedValue({ ...retention, classes: { ...retention.classes, audit: { days: 365, source: "org_hold" } } } as never);
    expect((await activitySource.read(ctx))!.note).toContain("Your organization sets how long this stays");
  });
});

describe("lines kept inside apps", () => {
  it("are listed only for installed apps, as kept by the app, with no Forget of their own", async () => {
    expect(await downloadsSource.read(ctx)).toBeNull();
    expect(await agentMemorySource.read(ctx)).toBeNull();
    apps.value = [app("dev.mini.browser", "Browser"), app("dev.mini.agent", "Agent")];
    expect(await downloadsSource.read(ctx)).toMatchObject({ keptBy: { appId: "dev.mini.browser", name: "Browser" } });
    expect(await agentMemorySource.read(ctx)).toMatchObject({ keptBy: { appId: "dev.mini.agent", name: "Agent" } });
    const c = (await cookiesSource.read(ctx))!;
    expect(c.forget).toBeUndefined();
    expect(c.keptBy).toBeUndefined();
    expect(c.note).toContain("can't count or clear");
  });

  it("lists Look again's page text only while its Browser switch is on", async () => {
    apps.value = [app("dev.mini.browser", "Browser")];
    const settings = vi.spyOn(api, "settings").mockResolvedValue({ labsLookAgain: false } as never);
    expect(await lookAgainSource.read(ctx)).toBeNull();
    settings.mockResolvedValue({ labsLookAgain: true } as never);
    expect(await lookAgainSource.read(ctx)).toMatchObject({ label: "Page text kept to show what changed", keptBy: { name: "Browser" } });
  });

  it("lists the words of pages read only while that Browser switch is on", async () => {
    apps.value = [app("dev.mini.browser", "Browser")];
    const settings = vi.spyOn(api, "settings").mockResolvedValue({ labsPageWords: false } as never);
    expect(await pageWordsSource.read(ctx)).toBeNull();
    settings.mockResolvedValue({ labsPageWords: true } as never);
    expect(await pageWordsSource.read(ctx)).toMatchObject({ label: "Words of pages you read", keptBy: { name: "Browser" } });
  });
});

describe("the whole receipt", () => {
  it("reads every built-in source and reports one that fails instead of hiding it", async () => {
    vi.spyOn(api, "historyList").mockRejectedValue(new Error("locked"));
    vi.spyOn(api, "usage").mockResolvedValue({ enabled: true, proactive: true, windowDays: 30, apps: [] });
    vi.spyOn(api, "activity").mockResolvedValue([] as never);
    seedLayouts();
    const r = await readReceipt(now);
    expect(r.failed).toEqual(["history"]);
    expect(r.lines.map((l) => l.id)).toEqual(["layouts", "usage", "activity"]);
    expect(RECEIPT_SOURCES.map((s) => s.id)).toEqual(["history", "layouts", "opened", "removed-workspaces", "journal", "tape", "stones", "usage", "activity", "lookagain", "pagewords", "downloads", "cookies", "agent-memory"]);
  });
});
