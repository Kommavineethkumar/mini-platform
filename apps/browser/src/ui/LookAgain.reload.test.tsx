// @vitest-environment happy-dom
// Look again (Labs) in place of Reload: on a page with a kept earlier reading the Reload control reads "Look again"; its press (and
// ⌘R, through reloadOrLookAgain) reloads and then shows what changed since the person last looked, or says nothing changed.
// Option-click only reloads. With the switch off, on a page with nothing kept or in a private tab it is plain Reload, as always.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { signal } from "@preact/signals";
import { DEFAULT_SETTINGS, type Settings, type Tab, type TabsState } from "../core/types";
import type { SnapshotKv } from "../core/lookAgain";

// A missing element should fail the test with a clear message.
function must<T>(value: T | null | undefined, what = "value"): T {
  if (value == null) throw new Error(`expected ${what} to be present`);
  return value;
}

const settings = signal<Settings>({ ...DEFAULT_SETTINGS });
const tabs = signal<TabsState>({ tabs: [], groups: [], activeId: null, rev: 0 });
const ready = signal(true);
vi.mock("../state", () => ({ settings, tabs, ready }));
const mini = { kv: {}, context: { workspace: "first" } };
vi.mock("../mini", () => ({ mini }));

const { LookAgainChip, LookAgainPanel, ReloadControl, LOOK_AGAIN_LABEL } = await import("./LookAgain");
const L = await import("../lookAgain");
const R = await import("../lookAgainReload");

function memKv() {
  const m = new Map<string, unknown>();
  const kv: SnapshotKv = {
    async get<T>(k: string) { return (m.has(k) ? JSON.parse(JSON.stringify(m.get(k))) : undefined) as T | undefined; },
    async set(k, v) { m.set(k, JSON.parse(JSON.stringify(v))); },
    async delete(k) { m.delete(k); },
    async list(prefix = "") { return [...m.keys()].filter((k) => k.startsWith(prefix)); },
  };
  return kv;
}

const URL_ = "https://news.example/story";
const tab: Tab = { id: "t1", url: URL_, title: "Story", private: false, agent: false } as Tab;
const filler = "lorem ipsum dolor sit amet ".repeat(4);
const P = (name: string) => `${name} ${filler}`;
const html = (...ps: string[]) => `<!doctype html><html><head><title>Story</title></head><body><article>${ps.map((p) => `<p>${p}</p>`).join("")}</article></body></html>`;
const DAY = 86_400_000;

let pageHtml = "";
/** The marks scripts the page was asked to run (passages, or null to clear). */
let marks: (string[] | null)[] = [];
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const page = async (script: string): Promise<any> => {
  if (!script.includes("mini-look-again")) return { url: tabs.value.tabs[0].url, html: pageHtml, shadow: false };
  const passages = JSON.parse(/var P=(.*?),I=(\d+);/.exec(script)![1]) as string[] | null;
  marks.push(passages);
  return passages ? { ok: true, found: passages.map(() => true), count: passages.length, index: 0, how: "highlight" } : { ok: true, found: [], count: 0, index: 0, how: "none" };
};

/** What the page holds after the next reload. */
let afterReload = "";
let reloadFails = false;
/** The Browser's Reload: the page comes back with `afterReload` and loads (pages.ts afterLoad → noteLoaded). */
const reload = vi.fn(async (_id: string) => {
  if (reloadFails) throw new Error("The page couldn't be reloaded.");
  pageHtml = afterReload;
  setTimeout(() => L.noteLoaded("t1", page, 0), 1);
});
const stop = vi.fn(async (_id: string) => {});
const errors: unknown[] = [];

let root: HTMLElement;
let t = 0;
const loading = signal(false);
const settle = async () => { for (let i = 0; i < 6; i++) await act(async () => { await new Promise((r) => setTimeout(r, 2)); }); };
const visit = async (...ps: string[]) => {
  pageHtml = html(...ps);
  L.noteLoaded("t1", page, 0);
  await settle();
};
const View = () => h("div", {},
  h(ReloadControl, { tab: tabs.value.tabs[0], loading: loading.value, reload, stop, onError: (e: unknown) => errors.push(e) }),
  h(LookAgainChip, { tab: tabs.value.tabs[0], now: () => t }),
  h(LookAgainPanel, { tab: tabs.value.tabs[0], now: () => t }));
const buttons = () => [...root.querySelectorAll<HTMLButtonElement>("button")];
const button = (name: string) => buttons().find((b) => (b.getAttribute("aria-label") ?? b.textContent?.trim()) === name);
const reloadButton = () => button("Reload") ?? button(LOOK_AGAIN_LABEL);
const status = () => root.querySelector<HTMLElement>(".la-looking")?.textContent ?? "";
const panel = () => root.querySelector<HTMLElement>("section.la-panel");
const click = async (el: HTMLElement, init: MouseEventInit = {}) => {
  await act(async () => { el.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, ...init })); });
  await settle();
};

beforeEach(async () => {
  root = document.createElement("div"); document.body.appendChild(root);
  t = new Date(2026, 11, 8, 10, 0).getTime(); // a Tuesday
  L.resetSnapshotsForTests(memKv(), () => t);
  settings.value = { ...DEFAULT_SETTINGS };
  tabs.value = { tabs: [tab], groups: [], activeId: "t1", rev: 1 };
  pageHtml = ""; afterReload = ""; reloadFails = false; marks = []; errors.length = 0; loading.value = false;
  mini.context.workspace = "first";
  reload.mockClear(); stop.mockClear();
  await act(async () => { render(h(View, {}), root); });
});
afterEach(() => { render(null, root); root.remove(); });

it("with the switch off the control is Reload and only reloads", async () => {
  await visit(P("Alpha"), P("Bravo"));
  expect(reloadButton()?.getAttribute("aria-label")).toBe("Reload");
  afterReload = html(P("Alpha"), P("Charlie"));
  await click(reloadButton() as HTMLButtonElement);
  expect(reload).toHaveBeenCalledTimes(1);
  expect(panel()).toBeNull();
  expect(status()).toBe("");
});

describe("with the switch on", () => {
  beforeEach(() => { settings.value = { ...DEFAULT_SETTINGS, labsLookAgain: true }; });

  it("a page with nothing kept yet gets plain Reload; once a reading is kept it offers Look again", async () => {
    expect(reloadButton()?.getAttribute("aria-label")).toBe("Reload");
    await visit(P("Alpha"), P("Bravo"));
    const b = must(reloadButton(), "reload button");
    expect(b.getAttribute("aria-label")).toBe(LOOK_AGAIN_LABEL);
    expect(b.title).toContain("Option-click to only reload");
    expect(root.querySelector(".la-rl-dot")?.getAttribute("aria-hidden")).toBe("true");
  });

  it("a page seen before offers Look again as soon as it loads, before it is read again", async () => {
    await visit(P("Alpha"), P("Bravo"));
    tabs.value = { ...tabs.value, tabs: [{ ...tab, url: "https://news.example/other" }], rev: 2 };
    await settle();
    expect(reloadButton()?.getAttribute("aria-label")).toBe("Reload");
    tabs.value = { ...tabs.value, tabs: [tab], rev: 3 };
    pageHtml = html(P("Alpha"), P("Bravo"));
    L.noteLoaded("t1", page, 60_000); // read much later; the kept reading is found at once
    await settle();
    expect(reloadButton()?.getAttribute("aria-label")).toBe(LOOK_AGAIN_LABEL);
  });

  it("does not reload a different page after the earlier reading was delayed", async () => {
    await visit(P("Alpha"), P("Bravo"));
    const snapshots = L.snapshots();
    const baseline = await snapshots.read(URL_);
    let complete!: (value: typeof baseline) => void;
    const delayed = new Promise<typeof baseline>(resolve => { complete = resolve; });
    const read = vi.spyOn(snapshots, "read").mockReturnValueOnce(delayed);
    const reloadNow = vi.fn(async () => { throw new Error("unexpected reload"); });
    try {
      const done = R.reloadOrLookAgain("t1", reloadNow).catch(() => {});
      expect(read).toHaveBeenCalled();
      tabs.value = { ...tabs.value, tabs: [{ ...tab, url: "https://news.example/other" }], rev: 2 };
      complete(baseline);
      await done;
      expect(reloadNow).not.toHaveBeenCalled();
      expect(L.lookingAgain.value).toBeNull();
    } finally { read.mockRestore(); }
  });

  it.each(["replacement", "progress"] as const)("does not reload a replacement document at the same address (%s)", async (change) => {
    await visit(P("Alpha"), P("Bravo"));
    const snapshots = L.snapshots();
    const baseline = await snapshots.read(URL_);
    let finish: (value: typeof baseline) => void = () => {};
    const pending = new Promise<typeof baseline>(resolve => { finish = resolve; });
    const read = vi.spyOn(snapshots, "read").mockReturnValueOnce(pending);
    let receipt = { wvId: "view-a", loading: false, loadStart: 30, loadCompletion: 4, progress: 1 };
    const reloadMock = vi.fn(async () => { L.noteLoaded("t1", page, 0); });
    try {
      const done = R.reloadOrLookAgain("t1", reloadMock, false, () => receipt);
      expect(read).toHaveBeenCalledTimes(1);
      expect(reloadMock).not.toHaveBeenCalled();
      receipt = change === "replacement" ? { ...receipt, loadCompletion: 5 } : { ...receipt, progress: 0.9 };
      finish(baseline);
      await done;
      if (change === "replacement") {
        expect(reloadMock).not.toHaveBeenCalled();
        expect(L.lookingAgain.value).toBeNull();
      } else {
        expect(reloadMock).toHaveBeenCalledExactlyOnceWith("t1");
      }
    } finally {
      finish(baseline);
      read.mockRestore();
    }
  });

  it("does not reload after switching workspaces during the earlier-reading lookup", async () => {
    await visit(P("Alpha"), P("Bravo"));
    const snapshots = L.snapshots();
    const baseline = await snapshots.read(URL_);
    let complete: (value: typeof baseline) => void = () => {};
    const delayed = new Promise<typeof baseline>(resolve => { complete = resolve; });
    const read = vi.spyOn(snapshots, "read").mockReturnValueOnce(delayed);
    const reloadNow = vi.fn(async () => { throw new Error("unexpected reload"); });
    try {
      const done = R.reloadOrLookAgain("t1", reloadNow).catch(() => {});
      expect(read).toHaveBeenCalled();
      mini.context.workspace = "second";
      complete(baseline);
      await done;
      expect(reloadNow).not.toHaveBeenCalled();
      expect(L.lookingAgain.value).toBeNull();
    } finally { read.mockRestore(); }
  });

  it("does not bring a held Look again back after the lab is turned off and on", async () => {
    const stopLookAgain = L.startLookAgain();
    let finishOldRead: (() => void) | undefined;
    let restoreRead: (() => void) | undefined;
    try {
      await visit(P("Alpha"), P("Obsolete"));
      const store = L.snapshots();
      const baseline = must(await store.read(URL_), "original baseline");
      expect(baseline.latest.text).toContain("Obsolete");
      const older = new Promise<typeof baseline>(resolve => { finishOldRead = () => resolve(baseline); });
      const read = vi.spyOn(store, "read").mockReturnValueOnce(older);
      restoreRead = () => { read.mockRestore(); };
      await click(must(button(LOOK_AGAIN_LABEL)));
      expect(read).toHaveBeenCalledWith(URL_, undefined);
      expect(reload).not.toHaveBeenCalled();

      await act(() => { settings.value = { ...settings.value, labsLookAgain: false }; });
      await settle();
      expect(reloadButton()?.getAttribute("aria-label")).toBe("Reload");
      expect(await store.read(URL_)).toBeUndefined();
      await act(() => { settings.value = { ...settings.value, labsLookAgain: true }; });
      await settle();
      t += DAY;
      await visit(P("Alpha"), P("Bravo"));
      const current = must(await store.read(URL_), "fresh baseline");
      expect(current.latest.text).toContain("Bravo");
      expect(current.latest.text).not.toContain("Obsolete");

      let atReload: unknown;
      afterReload = html(P("Alpha"), P("Bravo"));
      reload.mockImplementationOnce(async () => {
        atReload = L.lookingAgain.peek();
        pageHtml = afterReload;
        setTimeout(() => L.noteLoaded("t1", page, 0), 1);
      });
      await act(() => { finishOldRead?.(); });
      await settle();
      expect(reload).toHaveBeenCalledTimes(1);
      expect(atReload).toBeNull();
      expect(status()).toBe("");
      expect(panel()).toBeNull();
      expect(marks).toEqual([]);

      t += DAY;
      afterReload = html(P("Alpha"), P("Charlie"));
      await click(must(button(LOOK_AGAIN_LABEL)));
      await vi.waitFor(() => expect(panel()?.textContent).toContain("Charlie"));
      expect(panel()?.textContent).toContain("Bravo");
      expect(panel()?.textContent).not.toContain("Obsolete");
      expect(reload).toHaveBeenCalledTimes(2);
      expect(marks).toHaveLength(1);
      expect(errors).toEqual([]);
    } finally {
      finishOldRead?.();
      await settle();
      restoreRead?.();
      stopLookAgain();
    }
  });

  it("a page whose response now says no-store: Look again says Mini forgot it, and the control goes back to Reload", async () => {
    await visit(P("Alpha"), P("Bravo"));
    expect(reloadButton()?.getAttribute("aria-label")).toBe(LOOK_AGAIN_LABEL);
    afterReload = html(P("Alpha"), P("Charlie"));
    const sealed = vi.fn(async () => ({ noStore: true, private: false }));
    reload.mockImplementationOnce(async () => { pageHtml = afterReload; setTimeout(() => L.noteLoaded("t1", page, 0, sealed), 1); });
    await click(reloadButton() as HTMLButtonElement);
    await settle();
    expect(reload).toHaveBeenCalledTimes(1);
    expect(status()).toContain("This page now asks not to be kept, so Mini forgot what it said before.");
    expect(panel()).toBeNull();
    expect(marks).toEqual([]);
    expect(await L.snapshots().read(URL_)).toBeUndefined();
    expect(reloadButton()?.getAttribute("aria-label")).toBe("Reload");
  });

  it("Look again reloads, then opens the changes and marks them in the page, once", async () => {
    await visit(P("Alpha"), P("Bravo"), `Day return €22, ${filler}`);
    t += DAY * 2;
    afterReload = html(P("Alpha"), P("Charlie"), `Day return €24, ${filler}`, P("Delta"));
    const press = act(async () => { must(reloadButton(), "reload button").click(); });
    await press;
    await act(async () => { await new Promise((r) => setTimeout(r, 0)); });
    await settle();
    expect(reload).toHaveBeenCalledTimes(1);
    expect(panel()).not.toBeNull();
    expect(panel()!.textContent).toContain("Charlie");
    expect(panel()!.textContent).toContain("Bravo");
    // Only text on the page now went to it.
    expect(marks).toHaveLength(1);
    expect(JSON.stringify(marks)).not.toContain("Bravo");
    expect(status()).toBe("");
    // Seeing them moved the baseline forward: the same page again has nothing new.
    L.closeChanges();
    afterReload = html(P("Alpha"), P("Charlie"), `Day return €24, ${filler}`, P("Delta"));
    t += 60_000;
    await click(reloadButton() as HTMLButtonElement);
    expect(panel()).toBeNull();
    expect(status()).toMatch(/^No text changes to show since /);
  });

  it("Look again on a page whose only change is a removal goes to where it was removed, sending the page no removed text", async () => {
    await visit(P("Alpha"), P("Bravo"), P("Charlie"));
    t += DAY * 2;
    afterReload = html(P("Alpha"), P("Charlie"));
    await click(reloadButton() as HTMLButtonElement);
    expect(panel()).not.toBeNull();
    expect(marks).toEqual([[]]);
    expect(panel()?.querySelector(".la-before-gap")?.textContent).toContain("Removed here:");
    // The only change has been seen by stepping to it.
    expect(L.changeNotes.value.t1?.seen).toBe(true);
  });

  it("says 'Looking again…' while the page is read again", async () => {
    await visit(P("Alpha"), P("Bravo"));
    afterReload = html(P("Alpha"), P("Bravo"));
    reload.mockImplementationOnce(async () => { pageHtml = afterReload; setTimeout(() => L.noteLoaded("t1", page, 200), 1); });
    await act(async () => { reloadButton()!.click(); });
    await settle();
    expect(status()).toBe("Looking again…");
    expect(root.querySelector(".la-looking")?.getAttribute("role")).toBe("status");
    await act(async () => { await new Promise((r) => setTimeout(r, 260)); });
    await settle();
    expect(status()).toMatch(/^No text changes to show since 10:00/);
  });

  it("with nothing changed it says so, and Dismiss puts it away", async () => {
    await visit(P("Alpha"), P("Bravo"));
    t += 3_600_000;
    afterReload = html(P("Alpha"), P("Bravo"));
    await click(reloadButton() as HTMLButtonElement);
    expect(reload).toHaveBeenCalledTimes(1);
    expect(panel()).toBeNull();
    expect(status()).toMatch(/^No text changes to show since 10:00/);
    await click(button("Dismiss")!);
    expect(status()).toBe("");
  });

  it("limits the Look again status to reportable text when only an ignored update stamp changed", async () => {
    await visit(P("Alpha"), `Updated 5 minutes ago on 8 Dec 2026, ${filler}`);
    t += 3_600_000;
    afterReload = html(P("Alpha"), `Updated 3 hours ago on 9 Dec 2026, ${filler}`);
    await click(reloadButton() as HTMLButtonElement);
    expect(reload).toHaveBeenCalledTimes(1);
    expect(panel()).toBeNull();
    expect(marks).toEqual([]);
    expect(status()).toMatch(/^No text changes to show since 10:00/);
    await click(button("Dismiss")!);
    expect(status()).toBe("");
  });

  it("a page that would not read again says it can't tell", async () => {
    await visit(P("Alpha"), P("Bravo"));
    afterReload = html("Too short now.");
    await click(reloadButton() as HTMLButtonElement);
    expect(status()).toBe("Mini couldn’t read this page again, so it can’t say what changed.");
  });

  it("Option-click only reloads", async () => {
    await visit(P("Alpha"), P("Bravo"));
    t += DAY;
    afterReload = html(P("Alpha"), P("Charlie"));
    await click(reloadButton()!, { altKey: true });
    expect(reload).toHaveBeenCalledTimes(1);
    expect(panel()).toBeNull();
    expect(status()).toBe("");
    // The change is still waiting on the chip, as after any reload.
    expect(root.querySelector(".la-chip")?.textContent).toMatch(/^Changed since/);
  });

  it("a reload that fails says why and leaves nothing behind", async () => {
    await visit(P("Alpha"), P("Bravo"));
    reloadFails = true;
    await click(reloadButton() as HTMLButtonElement);
    expect(errors).toHaveLength(1);
    expect(status()).toBe("");
    expect(L.lookingAgain.value).toBeNull();
  });

  it("while loading the control is Stop loading", async () => {
    await visit(P("Alpha"), P("Bravo"));
    loading.value = true;
    await settle();
    await click(button("Stop loading")!);
    expect(stop).toHaveBeenCalledTimes(1);
    expect(reload).not.toHaveBeenCalled();
  });

  it("a private tab is never offered Look again", async () => {
    tabs.value = { ...tabs.value, tabs: [{ ...tab, private: true }], rev: 2 };
    await visit(P("Alpha"), P("Bravo"));
    expect(reloadButton()?.getAttribute("aria-label")).toBe("Reload");
  });

  it("forgetting what Mini saw, or turning the switch off, brings plain Reload back", async () => {
    await visit(P("Alpha"), P("Bravo"));
    expect(reloadButton()?.getAttribute("aria-label")).toBe(LOOK_AGAIN_LABEL);
    await act(async () => { await L.snapshots().forgetAll(); });
    expect(reloadButton()?.getAttribute("aria-label")).toBe("Reload");
    await visit(P("Alpha"), P("Bravo"));
    expect(reloadButton()?.getAttribute("aria-label")).toBe(LOOK_AGAIN_LABEL);
    const stopIt = L.startLookAgain();
    settings.value = { ...DEFAULT_SETTINGS, labsLookAgain: false };
    await settle();
    expect(reloadButton()?.getAttribute("aria-label")).toBe("Reload");
    stopIt();
  });

  it("⌘R (reloadOrLookAgain): plain reload with nothing kept, Look again with a kept reading", async () => {
    afterReload = html(P("Alpha"), P("Bravo"));
    await act(async () => { await R.reloadOrLookAgain("t1", reload); });
    expect(reload).toHaveBeenCalledTimes(1);
    expect(L.lookingAgain.value).toBeNull();
    await settle();
    t += DAY;
    afterReload = html(P("Alpha"), P("Charlie"));
    await act(async () => { await R.reloadOrLookAgain("t1", reload); });
    await settle();
    expect(reload).toHaveBeenCalledTimes(2);
    expect(panel()).not.toBeNull();
  });

  it("a Look again whose reload lands on another page shows nothing", async () => {
    await visit(P("Alpha"), P("Bravo"));
    reload.mockImplementationOnce(async () => {
      tabs.value = { ...tabs.value, tabs: [{ ...tab, url: "https://news.example/moved" }], rev: 9 };
      pageHtml = html(P("Elsewhere"), P("Entirely"));
      setTimeout(() => L.noteLoaded("t1", page, 0), 1);
    });
    await click(reloadButton() as HTMLButtonElement);
    expect(status()).toBe("");
    expect(panel()).toBeNull();
    expect(L.lookingAgain.value).toBeNull();
  });
});
