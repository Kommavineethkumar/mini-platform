// @vitest-environment happy-dom
// Flow UPD-06: the restored-session strip counts tabs, and after Mini comes back on a new version a "What's new" note says
// which version it is, which it was and which apps changed with it. Only what the shell already reads is used, and the last
// versions seen stay in this device's storage.
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { signal } from "@preact/signals";
import { restoredTabCount, resumeSummary } from "./resumeModel";
import { APP_LINES, SEEN_KEY, changeLine, dismissWhatsNew, openWhatsNew, parseSnapshot, resetWhatsNewForTests, snapshotOf, whatsNew, whatsNewFrom, whatsNewOpen, wireWhatsNew } from "./whatsNew";
/** The value, or a failed test naming what was missing. */
function must<T>(v: T | null | undefined, what = "value"): T { if (v == null) throw new Error(`missing ${what}`); return v; }

const BR = "dev.mini.browser", NOTES = "dev.mini.notes";

describe("the strip counts the restored tabs", () => {
  const rows = [
    { appId: BR, kind: "tab" }, { appId: BR, kind: "tab" }, { appId: BR, kind: "tab", state: { agent: true } },
    { appId: BR, kind: "tab", snoozedUntil: 5_000 }, { appId: BR, kind: "tab", snoozedUntil: 500 }, { appId: NOTES, kind: "item" }, { appId: "dev.mini.other", kind: "tab" },
  ];
  it("counts the tab rows of the restored apps, not the agent's or snoozed ones", () => {
    expect(restoredTabCount(rows, [BR, NOTES], 1_000)).toBe(3);
    expect(restoredTabCount(rows, [NOTES], 1_000)).toBe(0);
    expect(restoredTabCount(rows, undefined, 1_000)).toBe(0);
  });
  it("says the count only when there are tabs", () => {
    const info = { paneNames: ["Browser", "Notes"], pendingRequests: 0 };
    expect(resumeSummary(info)?.text).toBe("Restored 2 panes: Browser, Notes");
    expect(resumeSummary(info, 1)?.text).toBe("Restored 2 panes: Browser, Notes · 1 tab");
    expect(resumeSummary({ ...info, pendingRequests: 2 }, 12)?.text).toBe("Restored 2 panes: Browser, Notes · 12 tabs · 2 requests are waiting for review");
  });
});

describe("what changed with the update", () => {
  const before = { version: "1.4.1", apps: { [NOTES]: "2.6.0", [BR]: "1.9.3" } };
  it("says nothing on a first start or when Mini's version is the same", () => {
    expect(whatsNewFrom(null, before)).toBeNull();
    expect(whatsNewFrom(before, { ...before, apps: { [NOTES]: "2.7.0" } })).toBeNull();
  });
  it("lists the apps that are new or on another version, by name", () => {
    const now = { version: "1.4.2", apps: { [NOTES]: "2.7.0", [BR]: "1.9.3", "dev.mini.pomodoro": "0.1.0" } };
    const note = must(whatsNewFrom(before, now, { [NOTES]: "Notes" }), "note");
    expect(note).toEqual({ from: "1.4.1", to: "1.4.2", apps: [{ name: "Notes", from: "2.6.0", to: "2.7.0" }, { name: "pomodoro", to: "0.1.0" }], more: 0 });
    expect(note.apps.map(changeLine)).toEqual(["Notes 2.6.0 → 2.7.0", "pomodoro 0.1.0 (new)"]);
  });
  it("cuts a long list and counts the rest", () => {
    const apps = Object.fromEntries(Array.from({ length: APP_LINES + 3 }, (_, i) => [`dev.x.a${i}`, "1.0.0"]));
    expect(whatsNewFrom({ version: "1", apps: {} }, { version: "2", apps })?.more).toBe(3);
  });
  it("reads only a well-formed snapshot", () => {
    expect(parseSnapshot({ version: "1.4.2", apps: { a: "1.0", b: 3, c: "x y" } })).toEqual({ version: "1.4.2", apps: { a: "1.0" } });
    for (const junk of [null, "1.4", {}, { version: 3 }, { version: "a b" }]) expect(parseSnapshot(junk)).toBeNull();
    expect(snapshotOf("1.4.2", [{ id: NOTES, version: "2.7.0" }, { id: BR }])).toEqual({ version: "1.4.2", apps: { [NOTES]: "2.7.0" } });
  });
});

describe("raising the note at start", () => {
  const ready = signal(false);
  const version = signal<string | undefined>(undefined);
  const apps = signal<{ id: string; version?: string; manifest?: { name?: string } }[]>([]);
  const wire = () => wireWhatsNew({ ready: () => ready.value, version: () => version.value, apps: () => apps.value });
  beforeEach(() => { resetWhatsNewForTests(); localStorage.removeItem(SEEN_KEY); ready.value = false; version.value = undefined; apps.value = []; });
  afterEach(() => resetWhatsNewForTests());

  it("records the first start quietly, then raises the note once Mini's version changed", () => {
    wire();
    ready.value = true; version.value = "1.4.1"; apps.value = [{ id: NOTES, version: "2.6.0", manifest: { name: "Notes" } }];
    expect(whatsNew.value).toBeNull();
    expect(JSON.parse(must(localStorage.getItem(SEEN_KEY), "snapshot"))).toEqual({ version: "1.4.1", apps: { [NOTES]: "2.6.0" } });
    resetWhatsNewForTests();
    ready.value = false; version.value = undefined; apps.value = [];
    wire();
    expect(whatsNew.value).toBeNull();
    ready.value = true; version.value = "1.4.2"; apps.value = [{ id: NOTES, version: "2.7.0", manifest: { name: "Notes" } }];
    expect(whatsNew.value).toEqual({ from: "1.4.1", to: "1.4.2", apps: [{ name: "Notes", from: "2.6.0", to: "2.7.0" }], more: 0 });
    openWhatsNew();
    expect(whatsNewOpen.value).toBe(true);
    dismissWhatsNew();
    expect(whatsNew.value).toBeNull();
    expect(whatsNewOpen.value).toBe(false);
  });
  it("keeps following the apps, so an update during a session is not reported later", () => {
    localStorage.setItem(SEEN_KEY, JSON.stringify({ version: "1.4.2", apps: { [NOTES]: "2.6.0" } }));
    wire();
    ready.value = true; version.value = "1.4.2"; apps.value = [{ id: NOTES, version: "2.6.0" }];
    apps.value = [{ id: NOTES, version: "2.7.0" }];
    expect(whatsNew.value).toBeNull();
    expect(JSON.parse(must(localStorage.getItem(SEEN_KEY), "snapshot")).apps[NOTES]).toBe("2.7.0");
  });
});
