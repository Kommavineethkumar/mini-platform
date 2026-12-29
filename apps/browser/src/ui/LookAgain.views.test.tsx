// @vitest-environment happy-dom
// Consolidated Browser Look Again UI suite (links, place, reload, seen, page) using lookAgainHarness.
import { altName } from "../core/keyNames";
import { DEFAULT_SETTINGS, type Settings, type Tab, type TabsState } from "../core/types";
import { signal } from "@preact/signals";
import { Fragment, h, render } from "preact";
import { act } from "preact/test-utils";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { useLookAgainEnv, memKv, must, DAY, lookParagraph as P, lookHtml as html, LOOK_FILLER as filler } from "./lookAgainHarness";

const settings = signal<Settings>({ ...DEFAULT_SETTINGS });
const tabs = signal<TabsState>({ tabs: [], groups: [], activeId: null, rev: 0 });
const ready = signal(true);
const mini = { kv: {}, context: { workspace: "first" } };
vi.mock("../state", () => ({ settings, tabs, ready }));
vi.mock("../mini", () => ({ mini }));

const { LOOK_AGAIN_LABEL, LookAgainChip, LookAgainPanel, ReloadControl } = await import("./LookAgain");
const { LookAgainLinksChip, LookAgainLinksPanel } = await import("./LookAgainLinks");
const { LINK_LOOKUPS, LINKS_SCRIPT } = await import("../core/lookAgainLinks");
const { LOOK_FETCH_SCRIPT } = await import("../core/lookAgainCompose");
const L = await import("../lookAgain");
const K = await import("../lookAgainLinks");
const P_ = await import("../lookAgainPlace");
const R = await import("../lookAgainReload");
const { LookAgainPage } = await import("./LookAgainPage");

const env = useLookAgainEnv();
beforeEach(() => { mini.context.workspace = "first"; });
describe("LookAgain · links", () => {
  const FRONT = "https://front.example/today";
  const STORY = "https://news.example/harbour-story";
  const FERN = "https://shop.example/fern";
  const SAME = "https://calm.example/notes";
  const NEVER_SEEN = "https://new.example/never";
  const html = (...ps: string[]) => `<!doctype html><html><head><title>Page</title></head><body><article>${ps.map((p) => `<p>${p}</p>`).join("")}</article></body></html>`;

  function must<T>(v: T | null | undefined, what = "value"): T { if (v == null) throw new Error(`missing ${what}`); return v; }

  let pageHtml = "";
  let pageLinks: { href: string; text: string }[] = [];
  const scripts: string[] = [];
  const tabOf = (id: string) => must(tabs.value.tabs.find((x) => x.id === id), `tab ${id}`);
  const pageOf = (id: string) => (async (script: string): Promise<unknown> => {
    scripts.push(script);
    if (script === LINKS_SCRIPT) return { ok: true, url: tabOf(id).url, links: pageLinks };
    return { url: tabOf(id).url, html: pageHtml, shadow: false };
  }) as Parameters<typeof L.noteLoaded>[1];

  let t = 0;
  const settle = async () => { for (let i = 0; i < 10; i++) await act(async () => { await new Promise((r) => setTimeout(r, 2)); }); };
  const setTab = (id: string, patch: Partial<Tab>) => {
    const cur = tabs.value.tabs;
    const has = cur.some((x) => x.id === id);
    const next = has ? cur.map((x) => (x.id === id ? { ...x, ...patch } : x)) : [...cur, { id, url: "", title: "Tab", private: false, agent: false, ...patch } as Tab];
    tabs.value = { ...tabs.value, tabs: next, rev: tabs.value.rev + 1 };
  };
  const visit = async (id: string, url: string, ...ps: string[]) => {
    setTab(id, { url });
    pageHtml = html(...ps);
    L.noteLoaded(id, pageOf(id), 0);
    await settle();
  };
  /** Story and Fern read on Tuesday and again on Wednesday with changes not looked at yet; Calm read twice, unchanged. */
  const history = async () => {
    t = new Date(2026, 11, 8, 10, 0).getTime();
    await visit("t1", STORY, P("Alpha"), P("Bravo"), P("Charlie"));
    await visit("t1", FERN, P("Fern pot"), P("Price is €22"), P("Ships soon"));
    await visit("t1", SAME, P("Calm"), P("Notes"), P("Here"));
    t += DAY;
    await visit("t1", STORY, P("Alpha"), P("Delta"), P("Charlie"));
    await visit("t1", FERN, P("Fern pot"), P("Price is €24"), P("Ships soon"));
    await visit("t1", SAME, P("Calm"), P("Notes"), P("Here"));
  };
  const front = async (id = "t1", patch: Partial<Tab> = {}) => {
    setTab(id, patch);
    pageLinks = [
      { href: STORY, text: "Harbour story" },
      { href: `${FRONT}#top`, text: "Top" },
      { href: FERN, text: "" },
      { href: SAME, text: "Calm notes" },
      { href: NEVER_SEEN, text: "Something new" },
      { href: "https://mail.google.com/mail/u/0", text: "Mail" },
    ];
    await visit(id, FRONT, P("Front"), P("Page"), P("Today"));
  };

  const onOpen = vi.fn();
  const paint = (id: string) => render(h(Fragment, null, h(() => h(LookAgainLinksChip, { tab: tabs.value.tabs.find((x) => x.id === id) }), null),
    h(() => h(LookAgainLinksPanel, { tab: tabs.value.tabs.find((x) => x.id === id), onOpen, now: () => t }), null)), env.root);
  const show = async (id = "t1") => {
    await act(() => paint(id));
    await settle();
  };
  const chip = () => env.root.querySelector<HTMLButtonElement>(".lal-chip");
  const rows = () => [...env.root.querySelectorAll<HTMLButtonElement>(".lal-row")];
  const click = async (b: HTMLElement, init: MouseEventInit = {}) => { await act(async () => { b.dispatchEvent(new MouseEvent("click", { bubbles: true, ...init })); }); await settle(); };
  const key = async (b: HTMLElement, k: string, init: KeyboardEventInit = {}) => { await act(async () => { b.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, ...init })); }); await settle(); };

  beforeEach(() => {
    L.resetSnapshotsForTests(memKv(), () => t);
    K.resetLinksForTests();
    settings.value = { ...DEFAULT_SETTINGS, labsLookAgain: true };
    tabs.value = { tabs: [], groups: [], activeId: "t1", rev: 1 };
    pageHtml = ""; pageLinks = []; scripts.length = 0;
    onOpen.mockClear();
  });

  describe("linked pages that changed", () => {
    it("makes every counted linked page reachable, in page order, without another lookup", async () => {
      t = Date.now();
      setTab("t1", { url: FRONT });
      const counted = Array.from({ length: LINK_LOOKUPS }, (_, i) => ({
        url: `https://links.fixture.invalid/page-${i + 1}`,
        text: `Fixture page ${i + 1}`,
        change: { since: t - DAY, added: 1, removed: 0, changed: 0 },
      }));
      K.linkChanges.value = { t1: { tabId: "t1", url: FRONT, rows: counted } };
      const read = vi.spyOn(L.snapshots(), "read");
      await show();
      expect(must(chip()).textContent).toBe(`${LINK_LOOKUPS} linked pages changed`);
      await click(must(chip()));
      expect(rows().map(row => row.querySelector(".lal-name")?.textContent)).toEqual(counted.map(row => row.text));
      expect(document.activeElement).toBe(rows()[0]);
      await key(must(rows()[0]), "End");
      expect(document.activeElement).toBe(rows().at(-1));
      await key(must(rows().at(-1)), "Enter");
      expect(onOpen).toHaveBeenCalledExactlyOnceWith(must(counted.at(-1)).url, "change");
      expect(read).not.toHaveBeenCalled();
      expect(scripts).toEqual([]);
    });

    it("counts the linked pages with unseen changes, lists them in page order, and opens one at the change", async () => {
      await history();
      const read = vi.spyOn(L.snapshots(), "read");
      await front();
      await show();
      expect(must(chip()).textContent).toBe("2 linked pages changed");
      // Only pages in the index were read: never the unkept one, the page itself or the never-store one.
      const asked = read.mock.calls.map((c) => c[0]);
      expect(asked).not.toContain(NEVER_SEEN);
      expect(asked.some((u) => u.includes("mail.google"))).toBe(false);
      await click(must(chip()));
      expect(must(chip()).getAttribute("aria-expanded")).toBe("true");
      expect(rows().map((r) => r.textContent)).toEqual(["Harbour story2 changes since yesterday", "shop.example/fern1 change since yesterday"]);
      expect(document.activeElement).toBe(rows()[0]);
      expect((rows()[0] as HTMLElement).getAttribute("aria-label")).toBe("Harbour story, 2 changes since yesterday");
      await key(must(rows()[0]), "Enter", { isComposing: true });
      expect(onOpen).not.toHaveBeenCalled();
      await key(must(rows()[0]), "Escape", { isComposing: true });
      await key(must(rows()[0]), "Enter", { repeat: true });
      expect(onOpen).not.toHaveBeenCalled();
      await key((rows()[0] as HTMLElement), "ArrowDown");
      expect(document.activeElement).toBe(rows()[1]);
      await key((rows()[1] as HTMLElement), "Enter");
      expect(onOpen).toHaveBeenCalledWith(FERN, "change");
      expect(rows()).toEqual([]);
    });

    it("⌘-click opens it at the change in a new tab and takes it off the list; Option-click opens it as it is now", async () => {
      await history();
      await front();
      await show();
      await click(must(chip()));
      await click((rows()[0] as HTMLElement), { metaKey: true });
      expect(onOpen).toHaveBeenLastCalledWith(STORY, "newTab");
      expect(must(chip()).textContent).toBe("1 linked page changed");
      await click(must(chip()));
      await click((rows()[0] as HTMLElement), { altKey: true });
      expect(onOpen).toHaveBeenLastCalledWith(FERN, "plain");
    });

    it("does not navigate from an obsolete linked-page row after dismissal", async () => {
      await history();
      await front();
      await show();
      await click(must(chip()));
      const old = must(rows()[0]);
      await act(() => {
        old.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
        old.click();
      });
      expect(onOpen).not.toHaveBeenCalled();
      await click(must(chip()));
      await click(must(rows()[0]));
      expect(onOpen).toHaveBeenCalledExactlyOnceWith(STORY, "change");
    });

    it("Escape closes the list and hands focus back to the chip", async () => {
      await history();
      await front();
      await show();
      await click(must(chip()));
      await key((rows()[0] as HTMLElement), "Escape");
      expect(rows()).toEqual([]);
      expect(document.activeElement).toBe(chip());
    });

    it.each(["focus another control", "switch tabs"] as const)("does not restore previous linked-panel focus after you %s", async (next) => {
      await history();
      await front();
      if (next === "switch tabs") await front("t2");
      await show();
      await click(must(chip()));
      const oldRow = must(rows()[0], "focused linked page");
      expect(document.activeElement).toBe(oldRow);
      const elsewhere = document.createElement("button");
      document.body.append(elsewhere);
      try {
        await act(() => {
          oldRow.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
          if (next === "switch tabs") {
            tabs.value = { ...tabs.value, activeId: "t2" };
            paint("t2");
          } else {
            elsewhere.focus();
          }
        });
        await settle();
        expect(rows()).toEqual([]);
        expect(chip()).not.toBeNull();
        if (next === "focus another control") expect(document.activeElement).toBe(elsewhere);
        else expect(document.activeElement).not.toBe(chip());
        expect(onOpen).not.toHaveBeenCalled();
      } finally { elsewhere.remove(); }
    });

    it("nothing is drawn in the page: the only script is the read of its links", async () => {
      await history();
      scripts.length = 0;
      await front();
      expect(scripts.filter((s) => s !== LINKS_SCRIPT && s !== LOOK_FETCH_SCRIPT)).toEqual([]);
      expect(scripts.filter((s) => s === LINKS_SCRIPT)).toHaveLength(1);
      expect(LINKS_SCRIPT).not.toMatch(/appendChild|setAttribute|highlights|innerHTML\s*=|style\./);
    });

    it("reads nothing and shows nothing in a private tab, an Agent tab or with the switch off", async () => {
      await history();
      scripts.length = 0;
      await front("t2", { private: true });
      await front("t3", { agent: true });
      expect(scripts).not.toContain(LINKS_SCRIPT);
      await show("t2");
      expect(chip()).toBeNull();
      await front("t1");
      await show("t1");
      expect(chip()).not.toBeNull();
      settings.value = { ...DEFAULT_SETTINGS, labsLookAgain: false };
      await settle();
      expect(chip()).toBeNull();
    });

    it.each([false, true])("keeps the linked-pages list usable after a focused entry is forgotten (focus moved: %s)", async (moved) => {
      await history();
      await front();
      await show();
      await click(must(chip()));
      const [forgotten, survivor] = rows();
      expect(document.activeElement).toBe(forgotten);
      const elsewhere = document.createElement("button");
      document.body.append(elsewhere);
      scripts.length = 0;
      try {
        await act(async () => {
          await L.snapshots().forgetPage(STORY);
          if (moved) elsewhere.focus();
        });
        await settle();
        expect(forgotten?.isConnected).toBe(false);
        expect(rows()).toEqual([survivor]);
        expect(document.activeElement).toBe(moved ? elsewhere : survivor);
        expect(onOpen).not.toHaveBeenCalled();
        expect(scripts).toEqual([]);
        if (!moved) {
          await key(must(survivor), "Enter");
          expect(onOpen).toHaveBeenCalledExactlyOnceWith(FERN, "change");
        }
      } finally { elsewhere.remove(); }
    });

    it("a page whose changes were looked at, or whose site went on the never-store list, leaves the list", async () => {
      await history();
      await front();
      await show();
      expect(must(chip()).textContent).toBe("2 linked pages changed");
      L.neverHosts.value = ["news.example"];
      await settle();
      expect(must(chip()).textContent).toBe("1 linked page changed");
      // Looked at elsewhere: the next reading of this page lists only what is still unseen.
      L.neverHosts.value = [];
      await visit("t1", FERN, P("Fern pot"), P("Price is €24"), P("Ships soon"));
      L.acknowledgeChanges("t1");
      await settle();
      await front();
      expect(must(chip()).textContent).toBe("1 linked page changed");
    });

    it("forgetting what Mini saw and the next load take the list away", async () => {
      await history();
      await front();
      await show();
      expect(chip()).not.toBeNull();
      setTab("t1", { url: "https://elsewhere.example/x" });
      await settle();
      expect(chip()).toBeNull();
      await front();
      expect(chip()).not.toBeNull();
      await act(async () => { await L.snapshots().forgetPage(STORY); });
      await settle();
      expect(must(chip()).textContent).toBe("1 linked page changed");
      await act(async () => { await L.snapshots().forgetAll(); });
      await settle();
      expect(chip()).toBeNull();
      await front();
      expect(chip()).toBeNull();
    });
  });
});

describe("LookAgain · place", () => {
  /** The value, or a clear failure when the test setup did not produce it. */

  const PLACE = "https://news.example/story";
  const AWAY = "https://news.example/elsewhere";
  const pinned = (url: string): Tab => ({ id: "t1", url, title: "Story", private: false, agent: false, pinned: true, home: { url: PLACE, title: "Story" } }) as Tab;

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
  const buttons = () => [...env.root.querySelectorAll<HTMLButtonElement>("button")];
  const button = (name: string) => buttons().find((b) => (b.getAttribute("aria-label") ?? b.textContent?.trim()) === name);
  const chip = () => env.root.querySelector<HTMLElement>(".la-chip");
  const status = () => env.root.querySelector<HTMLElement>(".la-return")?.textContent ?? "";
  const click = async (el: HTMLElement) => {
    await act(async () => { el.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true })); });
    await settle();
  };

  beforeEach(async () => {
    t = new Date(2026, 11, 6, 10, 0).getTime(); // a Sunday
    L.resetSnapshotsForTests(memKv(), () => t);
    settings.value = { ...DEFAULT_SETTINGS };
    tabs.value = { tabs: [pinned(PLACE)], groups: [], activeId: "t1", rev: 1 };
    pageHtml = ""; atPlace = ""; marks = []; markIndex = [];
    go.mockClear();
    await act(async () => { render(h(View, {}), env.root); });
  });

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
      expect(env.root.querySelector(".la-steps-n")?.textContent).toBe("1 of 3");
      expect(button("Show changes")).toBeUndefined();
      await click(must(button("Next change"), "Next change"));
      expect(env.root.querySelector(".la-steps-n")?.textContent).toBe("2 of 3");
      expect(env.root.querySelector(".la-steps .sr-only")?.textContent).toMatch(/^Change 2 of 3, changed: Day return €24/);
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
      expect(env.root.querySelector(".la-return")?.getAttribute("role")).toBe("status");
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
});

describe("LookAgain · reload", () => {
  // The keys a tooltip names, as this platform calls them.

  // A missing element should fail the test with a clear message.

  const URL_ = "https://news.example/story";
  const tab: Tab = { id: "t1", url: URL_, title: "Story", private: false, agent: false } as Tab;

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
  const buttons = () => [...env.root.querySelectorAll<HTMLButtonElement>("button")];
  const button = (name: string) => buttons().find((b) => (b.getAttribute("aria-label") ?? b.textContent?.trim()) === name);
  const reloadButton = () => button("Reload") ?? button(LOOK_AGAIN_LABEL);
  const status = () => env.root.querySelector<HTMLElement>(".la-looking")?.textContent ?? "";
  const panel = () => env.root.querySelector<HTMLElement>("section.la-panel");
  const click = async (el: HTMLElement, init: MouseEventInit = {}) => {
    await act(async () => { el.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, ...init })); });
    await settle();
  };

  beforeEach(async () => {
    t = new Date(2026, 11, 8, 10, 0).getTime(); // a Tuesday
    L.resetSnapshotsForTests(memKv(), () => t);
    settings.value = { ...DEFAULT_SETTINGS };
    tabs.value = { tabs: [tab], groups: [], activeId: "t1", rev: 1 };
    pageHtml = ""; afterReload = ""; reloadFails = false; marks = []; errors.length = 0; loading.value = false;
    mini.context.workspace = "first";
    reload.mockClear(); stop.mockClear();
    await act(async () => { render(h(View, {}), env.root); });
  });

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
      expect(b.title).toContain(`${altName()}-click to only reload`);
      expect(env.root.querySelector(".la-rl-dot")?.getAttribute("aria-hidden")).toBe("true");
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

    it("an older pending Look again does not reload after a newer plain Reload", async () => {
      await visit(P("Alpha"), P("Bravo"));
      const snapshots = L.snapshots();
      const baseline = await snapshots.read(URL_);
      let complete!: (value: typeof baseline) => void;
      const delayed = new Promise<typeof baseline>(resolve => { complete = resolve; });
      const read = vi.spyOn(snapshots, "read").mockReturnValueOnce(delayed);
      const retired = vi.fn(async () => { throw new Error("unexpected retired reload"); });
      const fresh = vi.fn(async () => {});
      try {
        const done = R.reloadOrLookAgain("t1", retired).catch(() => {});
        await R.reloadOrLookAgain("t1", fresh, true);
        complete(baseline);
        await done;
        expect(retired).not.toHaveBeenCalled();
        expect(fresh).toHaveBeenCalledExactlyOnceWith("t1");
        expect(L.lookingAgain.value).toBeNull();
      } finally { read.mockRestore(); }
    });

    it("switching off during the baseline read reloads plainly without starting a comparison", async () => {
      await visit(P("Alpha"), P("Bravo"));
      const snapshots = L.snapshots();
      const baseline = await snapshots.read(URL_);
      let complete!: (value: typeof baseline) => void;
      const delayed = new Promise<typeof baseline>(resolve => { complete = resolve; });
      const read = vi.spyOn(snapshots, "read").mockReturnValueOnce(delayed);
      const started = vi.fn();
      const reloadNow = vi.fn(async () => {
        started(L.lookingAgain.peek());
        // Finish without starting or waiting for a page read in this fake-only test.
        throw new Error("fixture reload");
      });
      try {
        const done = R.reloadOrLookAgain("t1", reloadNow).catch(() => {});
        settings.value = { ...DEFAULT_SETTINGS, labsLookAgain: false };
        complete(baseline);
        await done;
        expect(reloadNow).toHaveBeenCalledExactlyOnceWith("t1");
        expect(started).toHaveBeenCalledExactlyOnceWith(null);
      } finally { read.mockRestore(); }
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
      expect(env.root.querySelector(".la-looking")?.getAttribute("role")).toBe("status");
      await act(async () => { await new Promise((r) => setTimeout(r, 260)); });
      await settle();
      expect(status()).toMatch(/^No text changes to show since 10:00/);
    });

    it("keeps the keyboard on the one button while it stops being Look again and is it again", async () => {
      await visit(P("Alpha"), P("Bravo"));
      const b = must(reloadButton(), "reload button") as HTMLButtonElement;
      expect(b.getAttribute("aria-label")).toBe(LOOK_AGAIN_LABEL);
      b.focus();
      await act(async () => { loading.value = true; });
      expect(document.activeElement?.getAttribute("aria-label")).toBe("Stop loading");
      await act(async () => { loading.value = false; });
      expect(document.activeElement).toBe(reloadButton());
    });

    it("with nothing changed it says so, and Dismiss puts it away", async () => {
      await visit(P("Alpha"), P("Bravo"));
      t += 3_600_000;
      afterReload = html(P("Alpha"), P("Bravo"));
      await click(reloadButton() as HTMLButtonElement);
      expect(reload).toHaveBeenCalledTimes(1);
      expect(panel()).toBeNull();
      expect(status()).toMatch(/^No text changes to show since 10:00/);
      const bar = document.createElement("div"); bar.className = "br-bar"; bar.innerHTML = '<button aria-label="More"></button>';
      document.body.append(bar);
      button("Dismiss")!.focus();
      await click(button("Dismiss")!);
      expect(status()).toBe("");
      // The button is gone: the keyboard is on the toolbar, not at the top of the page.
      expect(document.activeElement).toBe(bar.firstChild);
      bar.remove();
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
      expect(env.root.querySelector(".la-chip")?.textContent).toMatch(/^Changed since/);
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
});

describe("LookAgain · seen", () => {
  const URL_ = "https://news.example/story";
  const tab: Tab = { id: "t1", url: URL_, title: "Story", private: false, agent: false } as Tab;
  let pageHtml = "";
  const page = async (script: string): Promise<{ url?: string; html?: string; shadow?: boolean; [k: string]: unknown }> => {
    if (!script.includes("mini-look-again")) return { url: tabs.value.tabs[0].url, html: pageHtml };
    return { ok: true, found: [], count: 0, index: 0, how: "none" };
  };

  // A laid-out panel: 100 pixels tall, its rows 60 each, scrolled by `scroll`.
  let scroll = 0;
  const rect = (top: number, bottom: number) => ({ top, bottom, left: 0, right: 300, width: 300, height: bottom - top, x: 0, y: top, toJSON() { return this; } }) as DOMRect;

  let t = 0;
  const settle = async () => { for (let i = 0; i < 4; i++) await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); };
  const visit = async (...ps: string[]) => {
    pageHtml = html(...ps);
    L.noteLoaded("t1", page, 0);
    await new Promise((r) => setTimeout(r, 5));
    await settle();
  };
  const View = () => h("div", {}, h(LookAgainChip, { tab: tabs.value.tabs[0], now: () => t }), h(LookAgainPanel, { tab: tabs.value.tabs[0], now: () => t }));
  const chip = () => env.root.querySelector<HTMLButtonElement>("button.la-chip");
  const panel = () => env.root.querySelector<HTMLElement>("section.la-panel");
  const button = (name: string, within: ParentNode = env.root) =>
    [...within.querySelectorAll<HTMLButtonElement>("button")].find((b) => (b.getAttribute("aria-label") ?? b.textContent?.trim()) === name);
  const click = async (el: HTMLElement) => { await act(async () => { el.click(); }); await settle(); };
  const seenTags = () => [...must(panel()).querySelectorAll("li")].map((li) => li.querySelector(".la-seen-t")?.textContent ?? "");
  const SAME = [P("Alpha"), P("Charlie"), `Day return €24, ${filler}`, P("Delta")];

  /** A page seen on Tuesday whose Bravo paragraph went, with Charlie and Delta added and a fare that went up: four changes. */
  const changed = async () => {
    await visit(P("Alpha"), P("Bravo"), `Day return €22, ${filler}`);
    t += DAY * 2;
    await visit(...SAME);
  };

  beforeEach(async () => {
    t = new Date(2026, 11, 8, 10, 0).getTime(); // a Tuesday
    L.resetSnapshotsForTests(memKv(), () => t);
    settings.value = { ...DEFAULT_SETTINGS, labsLookAgain: true };
    tabs.value = { tabs: [tab], groups: [], activeId: "t1", rev: 1 };
    scroll = 0;
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
      if (this.classList.contains("la-panel")) return rect(0, 100);
      const i = this.dataset.change;
      if (i !== undefined) { const top = Number(i) * 60 - scroll; return rect(top, top + 60); }
      return rect(0, 0);
    });
    await act(async () => { render(h(View, {}), env.root); });
  });

  describe("seen change by change", () => {
    it("offers to have Mini check the page from now on, where it can, and only then", async () => {
      await changed();
      await click(must(chip()));
      expect(button("Watch this page…", must(panel()))).toBeUndefined();
      const open = vi.fn();
      await act(async () => { render(h(LookAgainPanel, { tab: tabs.value.tabs[0], now: () => t, watch: { label: "Watch this page…", open } }), env.root); });
      await click(must(button("Watch this page…", must(panel()))));
      expect(open).toHaveBeenCalledTimes(1);
    });
    it("a row counts as seen once it has been on screen, and the baseline moves only when every row has been", async () => {
      await changed();
      expect(chip()?.textContent).toBe("Changed since Tue: 1 paragraph changed, 2 added, 1 removed");
      await click(must(chip()));
      // The first row and most of the second are in view.
      expect(L.changeNotes.value.t1.seenIds).toHaveLength(2);
      expect(L.changeNotes.value.t1.seen).toBe(false);
      expect(chip()?.textContent).toMatch(/\(2 not seen yet\)$/);
      expect(button("Mark all as seen", must(panel()))).toBeDefined();

      scroll = 130;
      await act(async () => { must(panel()).dispatchEvent(new Event("scroll")); });
      await settle();
      expect(L.changeNotes.value.t1.seen).toBe(true);
      expect(chip()?.textContent).toBe("Changed since Tue: 1 paragraph changed, 2 added, 1 removed");
      expect(button("Mark all as seen", must(panel()))).toBeUndefined();

      t += 60_000;
      await visit(...SAME);
      expect(chip()).toBeNull();
    });

    it("what was seen stays seen on the next visit: the chip counts the rest and those rows say Seen", async () => {
      await changed();
      await click(must(chip()));
      // Nothing is marked "Seen" while it is being seen for the first time.
      expect(seenTags()).toEqual(["", "", "", ""]);
      await click(must(button("Close changes", must(panel()))));

      t += 60_000;
      await visit(...SAME);
      expect(chip()?.textContent).toBe("Changed since Tue: 1 paragraph changed, 2 added, 1 removed (2 not seen yet)");
      await click(must(chip()));
      expect(seenTags()).toEqual(["Seen", "Seen", "", ""]);
      expect(must(panel()).querySelectorAll("li.la-seen")).toHaveLength(2);
      // The last two are still unseen; the baseline has not moved.
      expect(L.changeNotes.value.t1.seen).toBe(false);
      t += 60_000;
      await visit(...SAME);
      expect(chip()?.textContent).toMatch(/\(2 not seen yet\)$/);
    });

    it("Mark all as seen settles the rest: the baseline moves and the next visit has no chip", async () => {
      await changed();
      await click(must(chip()));
      await click(must(button("Mark all as seen", must(panel()))));
      expect(L.changeNotes.value.t1.seen).toBe(true);
      expect(button("Mark all as seen", must(panel()))).toBeUndefined();
      expect(document.activeElement).toBe(panel());
      t += 60_000;
      await visit(...SAME);
      expect(chip()).toBeNull();
    });

    it.each([0, 1])("Mark all refuses a replaced rendered diff (timestamp delta %i)", async (delta) => {
      await changed();
      await click(must(chip()));
      const stale = must(button("Mark all as seen", must(panel())));
      const acknowledge = vi.spyOn(L.snapshots(), "acknowledge");
      const old = L.changeNotes.peek().t1;
      const replacement = { ...old, at: old.at + delta, seenIds: [], unseen: old.entries.length,
        entries: [...old.entries.slice(0, -1), { kind: "added" as const, text: P("New closing paragraph") }] };

      await act(async () => {
        L.changeNotes.value = { ...L.changeNotes.peek(), t1: replacement };
        stale.click(); // The previous button is still rendered in this turn.
      });
      await settle();
      expect(L.changeNotes.peek().t1.seen).toBe(false);
      expect(acknowledge).not.toHaveBeenCalled();
      expect(must(panel()).textContent).toContain("New closing paragraph");

      await click(must(button("Mark all as seen", must(panel()))));
      expect(L.changeNotes.peek().t1.seen).toBe(true);
      expect(acknowledge).toHaveBeenCalledExactlyOnceWith(replacement.url, replacement.profile, replacement.at);
    });

    it.each(["tab", "profile", "panel"])("Mark all ignores an old button after the current %s changes", async (changedSurface) => {
      await changed();
      await click(must(chip()));
      const stale = must(button("Mark all as seen", must(panel())));
      const acknowledge = vi.spyOn(L.snapshots(), "acknowledge");
      await act(async () => {
        if (changedSurface === "tab") tabs.value = { ...tabs.peek(), tabs: [tab, { ...tab, id: "t2" }], activeId: "t2" };
        if (changedSurface === "profile") tabs.value = { ...tabs.peek(), tabs: [{ ...tab, profile: "project" }] };
        if (changedSurface === "panel") L.closeChanges();
        stale.click();
      });
      expect(L.changeNotes.peek().t1.seen).toBe(false);
      expect(acknowledge).not.toHaveBeenCalled();
    });

    it("a change the page drops while unseen is not waited for", async () => {
      await changed();
      await click(must(chip()));
      await click(must(button("Close changes", must(panel()))));
      // The two rows not seen (the fare and Delta) went back to what the person saw before; only seen changes are left.
      t += 60_000;
      await visit(P("Alpha"), P("Charlie"), `Day return €22, ${filler}`);
      expect(chip()).toBeNull();
      t += 60_000;
      await visit(P("Alpha"), P("Charlie"), `Day return €22, ${filler}`);
      expect(chip()).toBeNull();
    });

    it("with the switch off there is nothing to see or mark", async () => {
      await changed();
      settings.value = { ...DEFAULT_SETTINGS, labsLookAgain: false };
      await settle();
      expect(chip()).toBeNull();
      expect(L.markChangesSeen("t1", ["0123456789abcdef"])).toBe(false);
      expect(panel()).toBeNull();
    });
  });
});

describe("LookAgain · page", () => {
  const URL1 = "https://news.example/story";
  const tab = (over: Partial<Tab> = {}): Tab => ({ id: "t1", url: URL1, title: "Story", private: false, agent: false, ...over } as Tab);

  let kv: ReturnType<typeof memKv>;
  const settle = async () => { for (let i = 0; i < 4; i++) await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); };
  const show = async (t: Tab = tabs.value.tabs[0], onDone?: () => void) => {
    await act(async () => { render(h(LookAgainPage, { tab: t, ...(onDone ? { onDone } : {}) }), env.root); });
    await settle();
  };
  const button = (name: string) => [...env.root.querySelectorAll("button")].find((b) => b.textContent?.trim() === name);
  const press = async (name: string) => {
    const b = button(name);
    if (!b) throw new Error(`no button ${name}`);
    await act(async () => { b.click(); });
    await settle();
  };

  beforeEach(() => {
    kv = memKv();
    L.resetSnapshotsForTests(kv);
    settings.value = { ...DEFAULT_SETTINGS, labsLookAgain: true };
    tabs.value = { tabs: [tab()], groups: [], activeId: "t1", rev: 1 };
  });

  describe("hidden", () => {
    it("with the switch off, in a private or Agent tab, or with no copy kept", async () => {
      await L.snapshots().record({ url: URL1, text: "kept" });
      await show(tab({ private: true }));
      expect(env.root.innerHTML).toBe("");
      await show(tab({ agent: true }));
      expect(env.root.innerHTML).toBe("");
      await show(tab({ profile: "project-work" }));
      expect(env.root.innerHTML).toBe("");
      settings.value = { ...DEFAULT_SETTINGS };
      await show();
      expect(env.root.innerHTML).toBe("");
    });
  });

  describe("a kept page", () => {
    beforeEach(async () => { await L.snapshots().record({ url: URL1, text: "kept" }); });

    it("lets the reader retry a failed local lookup without reloading or forgetting the page", async () => {
      const snapshot = L.snapshots();
      const read = vi.spyOn(snapshot, "read").mockRejectedValueOnce(new Error("Fixture storage unavailable"));
      const forget = vi.spyOn(snapshot, "forgetPage");
      try {
        await show();
        expect(env.root.querySelector('[role="alert"]')?.textContent).toContain("Couldn’t check what Mini kept of this page");
        expect(button("Forget this page")).toBeUndefined();
        const retry = button("Retry kept text check");
        if (!retry) throw new Error("Missing local retry");
        await act(() => { retry.click(); retry.click(); });
        await settle();
        expect(read.mock.calls).toEqual([[URL1, undefined], [URL1, undefined]]);
        expect(forget).not.toHaveBeenCalled();
        expect(button("Retry kept text check")).toBeUndefined();
        expect(env.root.querySelector('[role="alert"]')).toBeNull();
        expect(env.root.textContent).toContain("Mini kept this page's text on this device");
      } finally { read.mockRestore(); forget.mockRestore(); }
    });

    it("keeps keyboard focus on the same local retry while checking and after another failed read", async () => {
      const snapshot = L.snapshots();
      let failRetry!: (reason: Error) => void;
      const read = vi.spyOn(snapshot, "read")
        .mockRejectedValueOnce(new Error("Fixture storage unavailable"))
        .mockImplementationOnce(() => new Promise((_resolve, reject) => { failRetry = reject; }));
      try {
        await show();
        const retry = button("Retry kept text check");
        if (!retry) throw new Error("Missing local retry");
        retry.focus();
        expect(document.activeElement === retry).toBe(true);
        await act(() => { retry.click(); });
        expect(env.root.querySelector('[role="status"]')?.textContent).toContain("Checking kept text");
        expect(document.activeElement === retry).toBe(true);
        expect(retry.getAttribute("aria-busy")).toBe("true");
        await act(() => { retry.click(); });
        expect(read).toHaveBeenCalledTimes(2);

        await act(async () => { failRetry(new Error("Still unavailable")); });
        await settle();
        expect(env.root.querySelector('[role="alert"]')?.textContent).toContain("Couldn’t check");
        expect(button("Retry kept text check") === retry && document.activeElement === retry).toBe(true);
        expect(retry.hasAttribute("aria-busy")).toBe(false);
        await press("Retry kept text check");
        expect(read).toHaveBeenCalledTimes(3);
        expect(env.root.textContent).toContain("Mini kept this page's text on this device");
      } finally { read.mockRestore(); }
    });

    it.each([false, true])("hands a successful focused Retry to the recovered summary unless focus moved (%s)", async (movesFocus) => {
      const snapshot = L.snapshots();
      const saved = await snapshot.read(URL1);
      let recover!: (value: typeof saved) => void;
      const held = new Promise<typeof saved>(resolve => { recover = resolve; });
      const read = vi.spyOn(snapshot, "read").mockRejectedValueOnce(new Error("Fixture unavailable")).mockReturnValueOnce(held);
      const forget = vi.spyOn(snapshot, "forgetPage");
      const other = document.body.appendChild(document.createElement("button"));
      try {
        await show();
        const retry = button("Retry kept text check");
        if (!retry) throw new Error("Missing local retry");
        retry.focus();
        await act(() => { retry.click(); });
        expect(document.activeElement).toBe(retry);
        if (movesFocus) other.focus();
        await act(async () => { recover(saved); await held; });
        await settle();

        const summary = env.root.querySelector<HTMLElement>(".la-page-t");
        expect(summary?.textContent).toContain("Mini kept this page's text on this device");
        expect(document.activeElement).toBe(movesFocus ? other : summary);
        expect(summary?.tabIndex).toBe(-1);
        expect(button("Retry kept text check")).toBeUndefined();
        expect(read.mock.calls).toEqual([[URL1, undefined], [URL1, undefined]]);
        expect(forget).not.toHaveBeenCalled();
      } finally { recover(saved); read.mockRestore(); forget.mockRestore(); other.remove(); }
    });

    it("focuses the safe Cancel choice when the focused page opener is replaced", async () => {
      const forget = vi.spyOn(L.snapshots(), "forgetPage");
      try {
        await show();
        const opener = button("Forget this page");
        if (!opener) throw new Error("Missing review opener");
        opener.focus();
        expect(document.activeElement === opener).toBe(true);
        await press("Forget this page");
        const cancel = button("Cancel");
        if (!cancel) throw new Error("Missing Cancel");
        expect(document.activeElement === cancel).toBe(true);
        const describedBy = cancel.getAttribute("aria-describedby");
        expect(describedBy && document.getElementById(describedBy)?.textContent).toContain("Forget what Mini kept of this page?");
        expect(forget).not.toHaveBeenCalled();
      } finally { forget.mockRestore(); }
    });

    it.each(["opener", "another control"] as const)("sends focus to the exact %s when cancelling the page review", async target => {
      const forget = vi.spyOn(L.snapshots(), "forgetPage");
      const original = await L.snapshots().read(URL1);
      const elsewhere = document.body.appendChild(document.createElement("button"));
      try {
        await show();
        const opener = button("Forget this page");
        if (!opener) throw new Error("Missing review opener");
        opener.focus();
        await press("Forget this page");
        const cancel = button("Cancel");
        if (!cancel) throw new Error("Missing Cancel");
        cancel.focus();
        await act(() => {
          cancel.click();
          if (target === "another control") elsewhere.focus();
        });
        await settle();
        const restored = button("Forget this page");
        if (!restored) throw new Error("Missing restored review opener");
        expect(document.activeElement === (target === "opener" ? restored : elsewhere)).toBe(true);
        expect(forget).not.toHaveBeenCalled();
        expect(await L.snapshots().read(URL1)).toEqual(original);
      } finally { elsewhere.remove(); forget.mockRestore(); }
    });

    it("says what Mini kept and forgets it only after a second press", async () => {
      await show();
      expect(env.root.textContent).toContain("Mini kept this page's text on this device, last read at");
      await press("Forget this page");
      expect(env.root.textContent).toContain("Forget what Mini kept of this page? This can't be undone.");
      expect(await L.snapshots().read(URL1)).toBeDefined();
      await press("Cancel");
      expect(button("Forget this page")).toBeDefined();
      expect(await L.snapshots().read(URL1)).toBeDefined();

      await press("Forget this page");
      await press("Forget");
      expect(await L.snapshots().read(URL1)).toBeUndefined();
      expect(env.root.querySelector("[role=status]")?.textContent).toContain("Mini forgot this page's text.");
      expect(button("Forget this page")).toBeUndefined();
    });

    it.each(["cancelled", "switched tabs"] as const)("leaves retained text alone when the current review was %s before repaint", async (retired) => {
      const other = tab({ id: "other", url: "https://other.fixture.invalid/article" });
      const storage = L.snapshots();
      await storage.record({ url: other.url, text: "unrelated fixture text" });
      const forget = vi.spyOn(storage, "forgetPage");
      const original = await storage.read(URL1);
      expect(original).toBeDefined();
      try {
        await show();
        await press("Forget this page");
        const cancel = button("Cancel");
        const obsolete = button("Forget");
        if (!cancel || !obsolete) throw new Error("Missing page review");
        await act(() => {
          if (retired === "cancelled") cancel.click();
          else tabs.value = { ...tabs.peek(), tabs: [tab(), other], activeId: "other" };
          obsolete.click();
        });
        await settle();
        expect(forget).not.toHaveBeenCalled();
        expect(await storage.read(URL1)).toEqual(original);
        expect(await storage.read(other.url)).toBeDefined();
        if (retired !== "cancelled") return;
        await press("Forget this page");
        const fresh = button("Forget");
        if (!fresh) throw new Error("Missing fresh page review");
        await act(() => { fresh.click(); fresh.click(); });
        await settle();
        expect(forget).toHaveBeenCalledExactlyOnceWith(URL1, undefined);
        expect(await storage.read(URL1)).toBeUndefined();
        expect(await storage.read(other.url)).toBeDefined();
      } finally { forget.mockRestore(); }
    });

    it("forgets nothing when the tab moved to another page before the press", async () => {
      await show();
      await press("Forget this page");
      tabs.value = { tabs: [tab({ url: "https://news.example/next" })], groups: [], activeId: "t1", rev: 2 };
      await press("Forget");
      expect(await L.snapshots().read(URL1)).toBeDefined();
    });

    it.each([{ private: true }, { agent: true }])("does not claim Forget succeeded after the tab becomes ineligible (%j)", async (changed) => {
      await show();
      await press("Forget this page");
      tabs.value = { tabs: [tab(changed)], groups: [], activeId: "t1", rev: 2 };
      await press("Forget");
      expect(await L.snapshots().read(URL1)).toBeDefined();
      expect(env.root.textContent).not.toContain("Mini forgot this page's text.");
    });

    it("keeps the current page panel after forgetting a different page", async () => {
      const next = tab({ url: "https://other.example/story" });
      await L.snapshots().record({ url: next.url, text: "other kept page" });
      const originalForget = L.snapshots().forgetPage;
      let resume = () => {};
      const hold = new Promise<void>((resolve) => { resume = resolve; });
      const forget = vi.spyOn(L.snapshots(), "forgetPage").mockImplementation(async (url, profile) => {
        await hold;
        return originalForget(url, profile);
      });
      try {
        await show();
        await press("Forget this page");
        await press("Forget");
        expect(forget).toHaveBeenCalledWith(URL1, undefined);
        tabs.value = { tabs: [next], groups: [], activeId: "t1", rev: 2 };
        await show(next);
        await act(async () => { resume(); await hold; });
        await settle();
        expect(await L.snapshots().read(URL1)).toBeUndefined();
        expect(await L.snapshots().read(next.url)).toBeDefined();
        expect(env.root.textContent).not.toContain("Mini forgot this page's text.");
        expect(button("Forget this page")?.disabled).toBe(false);
      } finally { resume(); forget.mockRestore(); }
    });

    it("names the changes not looked at yet in the question", async () => {
      const words = (s: string) => `${s} ${"lorem ipsum dolor sit amet ".repeat(3)}`.trim();
      await L.snapshots().record({ url: URL1, text: [words("One"), words("Two")].join("\n\n") });
      await L.snapshots().record({ url: URL1, text: [words("One"), words("Two"), words("Three is new")].join("\n\n") });
      await show();
      await press("Forget this page");
      // Against the one-line copy kept first, all three paragraphs are new.
      expect(env.root.textContent).toContain("The 3 changes you haven't looked at yet will go too.");
    });

    it("Never keep this site lists the site, forgets it and closes the panel", async () => {
      const onDone = vi.fn();
      await show(tabs.value.tabs[0], onDone);
      await press("Never keep this site");
      expect(L.ownNeverHosts.value).toContain("news.example");
      expect(await L.snapshots().read(URL1)).toBeUndefined();
      expect(L.neverNotice.value).toEqual({ tabId: "t1", host: "news.example" });
      expect(onDone).toHaveBeenCalledTimes(1);
    });
  });
});
