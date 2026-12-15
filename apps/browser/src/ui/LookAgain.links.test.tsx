// @vitest-environment happy-dom
// Look again (Labs), the links on a page: once a page has been read, the pages it links to that hold changes the person has not
// looked at are counted by the address bar ("2 linked pages changed") and listed; a press opens one at the change here, ⌘ in a new
// tab, Option as it is now. Nothing is read in a private tab or with the switch off, nothing is drawn in the page, links to
// never-store or unkept pages are never read, and forgetting or the next load takes the list away.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render, Fragment } from "preact";
import { act } from "preact/test-utils";
import { signal } from "@preact/signals";
import { DEFAULT_SETTINGS, type Settings, type Tab, type TabsState } from "../core/types";
import type { SnapshotKv } from "../core/lookAgain";

const settings = signal<Settings>({ ...DEFAULT_SETTINGS });
const tabs = signal<TabsState>({ tabs: [], groups: [], activeId: null, rev: 0 });
const ready = signal(true);
vi.mock("../state", () => ({ settings, tabs, ready }));
vi.mock("../mini", () => ({ mini: { kv: {} } }));

const { LookAgainLinksChip, LookAgainLinksPanel } = await import("./LookAgainLinks");
const { LINK_LOOKUPS, LINKS_SCRIPT } = await import("../core/lookAgainLinks");
const { LOOK_FETCH_SCRIPT } = await import("../core/lookAgainCompose");
const L = await import("../lookAgain");
const K = await import("../lookAgainLinks");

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

const FRONT = "https://front.example/today";
const STORY = "https://news.example/harbour-story";
const FERN = "https://shop.example/fern";
const SAME = "https://calm.example/notes";
const NEVER_SEEN = "https://new.example/never";
const filler = "lorem ipsum dolor sit amet ".repeat(4);
const P = (name: string) => `${name} ${filler}`;
const html = (...ps: string[]) => `<!doctype html><html><head><title>Page</title></head><body><article>${ps.map((p) => `<p>${p}</p>`).join("")}</article></body></html>`;
const DAY = 86_400_000;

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

let root: HTMLDivElement;
const onOpen = vi.fn();
const paint = (id: string) => render(h(Fragment, null, h(() => h(LookAgainLinksChip, { tab: tabs.value.tabs.find((x) => x.id === id) }), null),
  h(() => h(LookAgainLinksPanel, { tab: tabs.value.tabs.find((x) => x.id === id), onOpen, now: () => t }), null)), root);
const show = async (id = "t1") => {
  await act(() => paint(id));
  await settle();
};
const chip = () => root.querySelector<HTMLButtonElement>(".lal-chip");
const rows = () => [...root.querySelectorAll<HTMLButtonElement>(".lal-row")];
const click = async (b: HTMLElement, init: MouseEventInit = {}) => { await act(async () => { b.dispatchEvent(new MouseEvent("click", { bubbles: true, ...init })); }); await settle(); };
const key = async (b: HTMLElement, k: string, init: KeyboardEventInit = {}) => { await act(async () => { b.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, ...init })); }); await settle(); };

beforeEach(() => {
  root = document.createElement("div"); document.body.append(root);
  L.resetSnapshotsForTests(memKv(), () => t);
  K.resetLinksForTests();
  settings.value = { ...DEFAULT_SETTINGS, labsLookAgain: true };
  tabs.value = { tabs: [], groups: [], activeId: "t1", rev: 1 };
  pageHtml = ""; pageLinks = []; scripts.length = 0;
  onOpen.mockReset();
});
afterEach(() => { render(null, root); root.remove(); vi.restoreAllMocks(); });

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
    onOpen.mockImplementationOnce(async () => { setTab("new-story-tab", { url: STORY }); return "new-story-tab"; });
    await click(must(chip()));
    await click((rows()[0] as HTMLElement), { metaKey: true });
    expect(onOpen).toHaveBeenLastCalledWith(STORY, "newTab");
    expect(must(chip()).textContent).toBe("1 linked page changed");
    await click(must(chip()));
    await click((rows()[0] as HTMLElement), { altKey: true });
    expect(onOpen).toHaveBeenLastCalledWith(FERN, "plain");
  });

  const seedLinkedRows = () => {
    t = Date.now();
    const entries = [
      { url: STORY, text: "Story", change: { since: t - DAY, added: 1, removed: 0, changed: 0 } },
      { url: FERN, text: "Fern", change: { since: t - DAY, added: 1, removed: 0, changed: 0 } },
    ];
    setTab("t1", { url: FRONT, openedAt: 1 });
    K.linkChanges.value = { t1: { tabId: "t1", url: FRONT, rows: entries } };
    return entries;
  };

  it("does not consume a changed-link row while a new tab is pending, and accepts only the exact resulting tab", async () => {
    seedLinkedRows();
    await show();
    let accept!: (id: string) => void;
    onOpen.mockReturnValueOnce(new Promise<string>(resolve => { accept = resolve; }));
    try {
      const primary = must(chip());
      await click(primary);
      await key(must(rows()[0]), "Enter", { ctrlKey: true });
      expect(onOpen).toHaveBeenCalledExactlyOnceWith(STORY, "newTab");
      expect(rows()).toEqual([]);
      expect(primary.textContent).toBe("2 linked pages changed");
      await click(primary);
      await click(must(rows()[0]), { ctrlKey: true });
      expect(onOpen).toHaveBeenCalledTimes(1);
      await act(async () => { setTab("receipt-story", { url: STORY }); accept("receipt-story"); });
      expect(must(chip()).textContent).toBe("1 linked page changed");
      expect(rows().map(row => row.querySelector(".lal-name")?.textContent)).toEqual(["Fern"]);
    } finally { accept("unconfirmed"); }
  });

  it.each(["no id", "closed destination", "different address", "different profile", "private", "Agent", "already open", "open rejected"] as const)(
    "does not consume a changed-link row with an unconfirmed destination (%s)", async verdict => {
      const original = seedLinkedRows();
      if (verdict === "already open") setTab("receipt-story", { url: STORY });
      await show();
      if (verdict === "open rejected") {
        const refused = Promise.reject(new Error("synthetic open refusal"));
        void refused.catch(() => {});
        onOpen.mockReturnValueOnce(refused);
      } else onOpen.mockImplementationOnce(async () => {
        if (verdict === "no id") return undefined;
        if (verdict !== "closed destination" && verdict !== "already open") setTab("receipt-story", {
          url: verdict === "different address" ? FERN : STORY,
          profile: verdict === "different profile" ? "project-mismatch" : undefined,
          private: verdict === "private", agent: verdict === "Agent",
        });
        return "receipt-story";
      });
      await click(must(chip()));
      await click(must(rows()[0]), { metaKey: true });
      expect(onOpen).toHaveBeenCalledExactlyOnceWith(STORY, "newTab");
      expect(K.linkChanges.peek().t1?.rows).toEqual(original);
      expect(must(chip()).textContent).toBe("2 linked pages changed");
    },
  );

  it("keeps the newer change at the same address when an older open later confirms", async () => {
    const [older, other] = seedLinkedRows();
    await show();
    let accept!: (id: string) => void;
    onOpen.mockReturnValueOnce(new Promise<string>(resolve => { accept = resolve; }));
    try {
      await click(must(chip()));
      await click(must(rows()[0]), { metaKey: true });
      const latest = { ...older, text: "New Story change", change: { ...older.change, added: 2 } };
      await act(() => { K.linkChanges.value = { t1: { tabId: "t1", url: FRONT, rows: [latest, other] } }; });
      await act(async () => { setTab("old-result-story", { url: STORY }); accept("old-result-story"); });
      await click(must(chip()));
      expect(rows().map(row => row.querySelector(".lal-name")?.textContent)).toEqual(["New Story change", "Fern"]);
      expect(onOpen).toHaveBeenCalledTimes(1);
    } finally { accept("unconfirmed"); }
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
