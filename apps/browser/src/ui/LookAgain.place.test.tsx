// @vitest-environment happy-dom
// Look again (Labs) on the way back to a place: going back to a pinned tab's place whose page Look again read before says, once the
// page is read again, whether it changed since the person was there ("Changed since you were here: 2 passages") and offers Show
// changes, which marks the changed passages in the page and steps through them. Nothing changed says so. With the switch off, with
// no earlier reading, or for a page on the never-store list, the return is the plain navigation and nothing extra shows.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { signal } from "@preact/signals";
import { DEFAULT_SETTINGS, type Settings, type Tab, type TabsState } from "../core/types";
import type { SnapshotKv } from "../core/lookAgain";

/** The value, or a clear failure when the test setup did not produce it. */
function must<T>(v: T | null | undefined, what: string): T {
  if (v === null || v === undefined) throw new Error(`Expected ${what}`);
  return v;
}

const settings = signal<Settings>({ ...DEFAULT_SETTINGS });
const tabs = signal<TabsState>({ tabs: [], groups: [], activeId: null, rev: 0 });
const ready = signal(true);
vi.mock("../state", () => ({ settings, tabs, ready }));
vi.mock("../mini", () => ({ mini: { kv: {} } }));

const { LookAgainChip, LookAgainPanel } = await import("./LookAgain");
const L = await import("../lookAgain");
const P_ = await import("../lookAgainPlace");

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

const PLACE = "https://news.example/story";
const AWAY = "https://news.example/elsewhere";
const pinned = (url: string): Tab => ({ id: "t1", url, title: "Story", private: false, agent: false, pinned: true, home: { url: PLACE, title: "Story" } }) as Tab;
const filler = "lorem ipsum dolor sit amet ".repeat(4);
const P = (name: string) => `${name} ${filler}`;
const html = (...ps: string[]) => `<!doctype html><html><head><title>Story</title></head><body><article>${ps.map((p) => `<p>${p}</p>`).join("")}</article></body></html>`;
const DAY = 86_400_000;

let pageHtml = "";
let marks: (string[] | null)[] = [];
let markIndex: number[] = [];
const page = async (script: string): Promise<{ url?: string; html?: string; shadow?: boolean; [k: string]: unknown }> => {
  if (!script.includes("mini-look-again")) return { url: tabs.value.tabs[0].url, html: pageHtml, shadow: false };
  const m = must(/var P=(.*?),I=(-?\d+);/.exec(script), "the marking script");
  const passages = JSON.parse(m[1]) as string[] | null;
  marks.push(passages);
  markIndex.push(Number(m[2]));
  return passages ? { ok: true, found: passages.map(() => true), count: passages.length, index: Number(m[2]), how: "highlight" } : { ok: true, found: [], count: 0, index: 0, how: "none" };
};

/** What the place's page holds when the person goes back to it. */
let atPlace = "";
/** The Browser's navigation back to the place: the tab shows the place, which loads (pages.ts afterLoad → noteLoaded). */
const go = vi.fn(async () => {
  tabs.value = { ...tabs.value, tabs: [pinned(PLACE)], rev: tabs.value.rev + 1 };
  pageHtml = atPlace;
  setTimeout(() => L.noteLoaded("t1", page, 0), 1);
});

let root: HTMLElement;
let t = 0;
const settle = async () => { for (let i = 0; i < 8; i++) await act(async () => { await new Promise((r) => setTimeout(r, 2)); }); };
/** A visit to the place itself, read and kept as any visit is. */
const visitPlace = async (...ps: string[]) => {
  tabs.value = { ...tabs.value, tabs: [pinned(PLACE)], rev: tabs.value.rev + 1 };
  pageHtml = html(...ps);
  L.noteLoaded("t1", page, 0);
  await settle();
};
/** Follow a link away from the place. */
const leave = async () => {
  tabs.value = { ...tabs.value, tabs: [pinned(AWAY)], rev: tabs.value.rev + 1 };
  pageHtml = html(P("Other page"), P("More of it"));
  L.noteLoaded("t1", page, 0);
  await settle();
};
const goBack = async () => {
  let said: Promise<unknown> = Promise.resolve(null);
  await act(async () => { const r = P_.returnToPlace("t1", PLACE, go); said = r.said; await r.went; });
  await settle();
  return said;
};
const View = () => h("div", {},
  h(LookAgainChip, { tab: tabs.value.tabs[0], now: () => t }),
  h(LookAgainPanel, { tab: tabs.value.tabs[0], now: () => t }));
const buttons = () => [...root.querySelectorAll<HTMLButtonElement>("button")];
const button = (name: string) => buttons().find((b) => (b.getAttribute("aria-label") ?? b.textContent?.trim()) === name);
const chip = () => root.querySelector<HTMLElement>(".la-chip");
const status = () => root.querySelector<HTMLElement>(".la-return")?.textContent ?? "";
const click = async (el: HTMLElement) => {
  await act(async () => { el.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true })); });
  await settle();
};

beforeEach(async () => {
  root = document.createElement("div"); document.body.appendChild(root);
  t = new Date(2026, 11, 6, 10, 0).getTime(); // a Sunday
  L.resetSnapshotsForTests(memKv(), () => t);
  settings.value = { ...DEFAULT_SETTINGS };
  tabs.value = { tabs: [pinned(PLACE)], groups: [], activeId: "t1", rev: 1 };
  pageHtml = ""; atPlace = ""; marks = []; markIndex = [];
  go.mockClear();
  await act(async () => { render(h(View, {}), root); });
});
afterEach(() => { render(null, root); root.remove(); });

it("with the switch off the return only goes back, and nothing extra shows", async () => {
  await visitPlace(P("Alpha"), P("Bravo"));
  await leave();
  atPlace = html(P("Alpha"), P("Charlie"), P("Delta"));
  const said = await goBack();
  expect(go).toHaveBeenCalledTimes(1);
  expect(await said).toBeNull();
  expect(chip()).toBeNull();
  expect(status()).toBe("");
  expect(L.placeReturn.value).toBeNull();
});

describe("with the switch on", () => {
  beforeEach(() => { settings.value = { ...DEFAULT_SETTINGS, labsLookAgain: true }; });

  it("a place whose page changed says so, and Show changes marks them and steps through", async () => {
    await visitPlace(P("Alpha"), P("Bravo"), `Day return €22, ${filler}`);
    await leave();
    t += DAY * 2;
    atPlace = html(P("Alpha"), P("Charlie"), `Day return €24, ${filler}`, P("Delta"));
    const said = await goBack();
    expect(go).toHaveBeenCalledTimes(1);
    expect(await said).toBe("changed");
    // Charlie and Delta added, Bravo removed, the fare changed.
    expect(chip()?.textContent).toBe("Changed since you were here: 4 passages");
    expect(chip()?.title).toBe("Changed since you were here on Sun: 4 passages");
    expect(button("Show changes")).toBeTruthy();
    // Nothing has been marked or looked at yet.
    expect(marks).toHaveLength(0);
    await click(must(button("Show changes"), "Show changes"));
    // Only text that is on the page now went to it; the removed paragraph never did.
    expect(marks).toHaveLength(1);
    expect(marks[0]).toHaveLength(3);
    expect(JSON.stringify(marks)).not.toContain("Bravo");
    expect(root.querySelector(".la-steps-n")?.textContent).toBe("1 of 3");
    expect(button("Show changes")).toBeUndefined();
    await click(must(button("Next change"), "Next change"));
    expect(root.querySelector(".la-steps-n")?.textContent).toBe("2 of 3");
    expect(root.querySelector(".la-steps .sr-only")?.textContent).toMatch(/^Change 2 of 3, changed: Day return €24/);
  });

  it("marking the changes and seeing the removed text in the panel counts as seeing them: the next return says nothing changed", async () => {
    await visitPlace(P("Alpha"), P("Bravo"));
    await leave();
    t += DAY;
    atPlace = html(P("Alpha"), P("Charlie"));
    await goBack();
    await click(must(button("Show changes"), "Show changes"));
    // The mark saw the added text; the removed paragraph is only in the panel.
    expect(L.changeNotes.value.t1?.seen).toBe(false);
    await click(must(chip(), "chip"));
    expect(L.changeNotes.value.t1?.seen).toBe(true);
    await leave();
    t += 3_600_000;
    atPlace = html(P("Alpha"), P("Charlie"));
    expect(await goBack()).toBe("same");
    expect(chip()).toBeNull();
    // The person was last there when they marked the changes, at 10:00.
    expect(status()).toMatch(/^Nothing changed since you were here at 10:00/);
  });

  it("the same page says nothing changed since you were here, and Dismiss puts it away", async () => {
    await visitPlace(P("Alpha"), P("Bravo"));
    await leave();
    t += DAY;
    atPlace = html(P("Alpha"), P("Bravo"));
    expect(await goBack()).toBe("same");
    expect(status()).toBe("Nothing changed since you were here yesterday.");
    expect(root.querySelector(".la-return")?.getAttribute("role")).toBe("status");
    await click(must(button("Dismiss"), "Dismiss"));
    expect(status()).toBe("");
  });

  it("only noise changed: nothing changed", async () => {
    await visitPlace(P("Alpha"), `Updated 3 minutes ago, ${filler}`);
    await leave();
    t += DAY * 3;
    atPlace = html(P("Alpha"), `Updated 9 minutes ago, ${filler}`);
    expect(await goBack()).toBe("same");
    expect(chip()).toBeNull();
  });

  it("a place Look again never read gets the plain navigation and nothing extra", async () => {
    tabs.value = { ...tabs.value, tabs: [pinned(AWAY)], rev: 2 };
    atPlace = html(P("Alpha"), P("Bravo"));
    const said = await goBack();
    expect(go).toHaveBeenCalledTimes(1);
    expect(await said).toBeNull();
    expect(status()).toBe("");
    expect(chip()).toBeNull();
  });

  it("a place on the never-store list is never read for the return", async () => {
    const MAIL = "https://mail.google.com/mail/u/0/";
    tabs.value = { ...tabs.value, tabs: [{ ...pinned(AWAY), home: { url: MAIL, title: "Mail" } }], rev: 2 };
    const read = vi.spyOn(L.snapshots(), "read");
    const r = P_.returnToPlace("t1", MAIL, async () => {});
    await r.went;
    expect(await r.said).toBeNull();
    expect(read).not.toHaveBeenCalled();
  });

  it("a page that couldn't be read again says nothing", async () => {
    await visitPlace(P("Alpha"), P("Bravo"));
    await leave();
    atPlace = html("Too short now.");
    expect(await goBack()).toBeNull();
    expect(status()).toBe("");
    expect(chip()).toBeNull();
  });

  it("what the return said goes with the next load and with the switch", async () => {
    await visitPlace(P("Alpha"), P("Bravo"));
    await leave();
    t += DAY;
    atPlace = html(P("Alpha"), P("Bravo"));
    await goBack();
    expect(status()).not.toBe("");
    L.noteLoaded("t1", page, 60_000);
    await settle();
    expect(status()).toBe("");
    await leave();
    await goBack();
    expect(status()).not.toBe("");
    settings.value = { ...DEFAULT_SETTINGS, labsLookAgain: false };
    await settle();
    expect(status()).toBe("");
    expect(L.placeReturnFor(tabs.value.tabs[0])).toBeUndefined();
  });

  it("a navigation that fails rejects as it would and says nothing", async () => {
    await visitPlace(P("Alpha"), P("Bravo"));
    await leave();
    const r = P_.returnToPlace("t1", PLACE, async () => { throw new Error("The page couldn't be opened."); });
    await expect(r.went).rejects.toThrow("couldn't be opened");
    expect(await r.said).toBeNull();
  });

  it("Back to where you were on the open place says changes not looked at yet", async () => {
    await visitPlace(P("Alpha"), P("Bravo"));
    t += DAY;
    await visitPlace(P("Alpha"), P("Charlie"));
    expect(chip()?.textContent).toMatch(/^Changed since yesterday/);
    expect(P_.noteAtPlace("t1")).toBe(true);
    await settle();
    expect(chip()?.textContent).toBe("Changed since you were here: 2 passages");
    // Once every change is seen, there is nothing new to say.
    L.acknowledgeChanges("t1");
    expect(P_.noteAtPlace("t1")).toBe(false);
  });
});

it("does not navigate back to the old pin when the reader follows a new link while its baseline loads", async () => {
  settings.value = { ...DEFAULT_SETTINGS, labsLookAgain: true };
  await visitPlace(P("Alpha"), P("Bravo"));
  await leave();
  const store = L.snapshots();
  const original = store.read.bind(store);
  let release!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  const read = vi.spyOn(store, "read").mockImplementationOnce(async (...args) => {
    await gate;
    return original(...args);
  });
  const newer = "https://news.example/newer-link";
  try {
    const result = P_.returnToPlace("t1", PLACE, go);
    await vi.waitFor(() => expect(read).toHaveBeenCalledTimes(1));
    tabs.value = { ...tabs.value, tabs: [pinned(newer)] };
    release();
    await result.went;
    expect(go).not.toHaveBeenCalled();
    expect(tabs.value.tabs[0]?.url).toBe(newer);
    expect(await result.said).toBeNull();
  } finally { release(); read.mockRestore(); }
});
