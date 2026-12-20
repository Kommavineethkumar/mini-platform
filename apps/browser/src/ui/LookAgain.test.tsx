// Look again (Labs), second step: the change chip and its diff panel, through the Browser's wiring (a page read after it loads).
// Off = nothing; on, a page seen before that changed gets a chip named "Changed since …: …"; pressing it opens a region listing the
// added and removed paragraphs, which moves the baseline forward; Escape closes it and gives focus back to the chip.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { signal } from "@preact/signals";
import { DEFAULT_SETTINGS, type Settings, type Tab, type TabsState } from "../core/types";
import { LOOK_KV, NEVER_KV_KEY, readNeverList, type SnapshotKv } from "../core/lookAgain";

// A missing element should fail the test with a clear message.
function must<T>(value: T | null | undefined, what = "value"): T {
  if (value == null) throw new Error(`expected ${what} to be present`);
  return value;
}

const settings = signal<Settings>({ ...DEFAULT_SETTINGS });
const tabs = signal<TabsState>({ tabs: [], groups: [], activeId: null, rev: 0 });
const ready = signal(true);
vi.mock("../state", () => ({ settings, tabs, ready }));
vi.mock("../mini", () => ({ mini: { kv: {} } }));

const { LookAgainChip, LookAgainPanel } = await import("./LookAgain");
const L = await import("../lookAgain");

function memKv() {
  const m = new Map<string, unknown>();
  const kv: SnapshotKv & { m: Map<string, unknown> } = {
    m,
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

let root: HTMLElement;
let t = 0;
const settle = async () => { for (let i = 0; i < 4; i++) await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); };
/** A visit: the page loads and its text is read (no delay in tests). */
const visit = async (...ps: string[]) => {
  L.noteLoaded("t1", async () => ({ url: URL_, html: html(...ps) }), 0);
  await new Promise((r) => setTimeout(r, 5));
  await settle();
};
const View = () => h("div", {}, h(LookAgainChip, { tab: tabs.value.tabs[0], now: () => t }), h(LookAgainPanel, { tab: tabs.value.tabs[0], now: () => t }));
const chip = () => root.querySelector<HTMLButtonElement>("button.la-chip");
const panel = () => root.querySelector<HTMLElement>("[role=region]");

beforeEach(async () => {
  root = document.createElement("div"); document.body.appendChild(root);
  t = new Date(2026, 11, 8, 10, 0).getTime(); // a Tuesday
  L.resetSnapshotsForTests(memKv(), () => t);
  settings.value = { ...DEFAULT_SETTINGS };
  tabs.value = { tabs: [tab], groups: [], activeId: "t1", rev: 1 };
  await act(async () => { render(h(View, {}), root); });
});
afterEach(() => { render(null, root); root.remove(); });

it("shows nothing and keeps nothing with the switch off", async () => {
  await visit(P("Alpha"), P("Bravo"));
  t += DAY * 2;
  await visit(P("Alpha"), P("Charlie"), P("Delta"));
  expect(root.textContent).toBe("");
  expect(await L.snapshots().count()).toBe(0);
});

describe("with the switch on", () => {
  beforeEach(() => { settings.value = { ...DEFAULT_SETTINGS, labsLookAgain: true }; });

  it("no chip on a first visit, or when the page did not change", async () => {
    await visit(P("Alpha"), P("Bravo"));
    expect(chip()).toBeNull();
    t += DAY;
    await visit(P("Alpha"), P("Bravo"));
    expect(chip()).toBeNull();
  });

  it("a changed page gets a chip named with what changed and since when", async () => {
    await visit(P("Alpha"), P("Bravo"));
    t += DAY * 2;
    await visit(P("Alpha"), P("Charlie"), P("Delta"));
    const c = chip();
    expect(c?.tagName).toBe("BUTTON");
    expect(c?.getAttribute("aria-label")).toBe("Changed since Tue: 2 paragraphs added, 1 removed");
    expect(c?.getAttribute("aria-expanded")).toBe("false");
  });

  it("no chip when only numbers and dates changed", async () => {
    await visit(P("Alpha"), `Updated 5 minutes ago on 8 Dec 2026, ${filler}`);
    t += DAY;
    await visit(P("Alpha"), `Updated 3 hours ago on 9 Dec 2026, ${filler}`);
    expect(chip()).toBeNull();
  });

  it("the panel lists added paragraphs marked and removed ones struck, and opening it moves the baseline forward", async () => {
    await visit(P("Alpha"), P("Bravo"));
    t += DAY * 2;
    await visit(P("Alpha"), P("Charlie"));
    // A reload before looking keeps the chip.
    await visit(P("Alpha"), P("Charlie"));
    expect(chip()).not.toBeNull();
    await act(async () => { must(chip(), "change chip").click(); });
    await settle();
    const region = panel();
    expect(region?.getAttribute("aria-label")).toBe("Changes since Tue");
    expect(document.activeElement).toBe(region);
    expect(chip()?.getAttribute("aria-expanded")).toBe("true");
    expect(region?.querySelector("ins")?.textContent).toBe(`Added: ${P("Charlie").trim()}`);
    expect(region?.querySelector("del")?.textContent).toBe(`Removed: ${P("Bravo").trim()}`);
    expect([...region!.querySelectorAll("li")].map((li) => li.className)).toEqual(["la-item la-removed", "la-item la-added"]);

    await act(async () => { region!.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })); });
    await settle();
    expect(panel()).toBeNull();
    expect(document.activeElement).toBe(chip());

    // Seen: the next reload shows no chip.
    t += 60_000;
    await visit(P("Alpha"), P("Charlie"));
    expect(chip()).toBeNull();
  });

  it("the close button closes the panel too", async () => {
    await visit(P("Alpha"), P("Bravo"));
    t += DAY;
    await visit(P("Alpha"), P("Bravo"), P("Charlie"));
    await act(async () => { must(chip(), "change chip").click(); });
    await settle();
    const close = [...root.querySelectorAll("button")].find((b) => b.getAttribute("aria-label") === "Close changes")!;
    await act(async () => { close.click(); });
    await settle();
    expect(panel()).toBeNull();
    expect(chip()).not.toBeNull(); // the note stays for the rest of the visit
  });

  it("does not steal focus from another control after the changes panel closes", async () => {
    await visit(P("Alpha"), P("Bravo"));
    t += DAY;
    await visit(P("Alpha"), P("Bravo"), P("Charlie"));
    const changes = chip();
    if (!changes) throw new Error("Expected a changes button after revisiting the page");
    await act(async () => { changes.click(); });
    await settle();
    const outside = document.createElement("input");
    document.body.append(outside);
    try {
      const close = root.querySelector<HTMLButtonElement>('[aria-label="Close changes"]');
      if (!close) throw new Error("Expected the changes panel close button");
      await act(() => { close.click(); outside.focus(); });
      await settle();
      expect(panel()).toBeNull();
      expect(document.activeElement).toBe(outside);
    } finally { outside.remove(); }
  });

  it("a price change shows as one changed paragraph with the old and new amount inline", async () => {
    await visit(P("Alpha"), `Day return €22, ${filler}`);
    t += DAY * 2;
    await visit(P("Alpha"), `Day return €24, ${filler}`);
    expect(chip()?.getAttribute("aria-label")).toBe("Changed since Tue: 1 paragraph changed");
    await act(async () => { must(chip(), "change chip").click(); });
    await settle();
    const items = [...panel()!.querySelectorAll("li")];
    expect(items.map((li) => li.className)).toEqual(["la-item la-changed"]);
    const swap = items[0].querySelector(".la-swap")!;
    expect(swap.querySelector("del")?.textContent).toBe("€22");
    expect(swap.querySelector("ins")?.textContent).toBe("€24");
    expect(swap.querySelector("[aria-hidden=true]")?.textContent).toBe(" → ");
    expect(items[0].textContent).toContain("Changed: Day return €22 →  to €24,");
  });

  it("'Never keep this site' forgets the site, keeps nothing from it after, and Undo takes it off the list", async () => {
    await visit(P("Alpha"), P("Bravo"));
    t += DAY;
    await visit(P("Alpha"), P("Charlie"));
    await act(async () => { must(chip(), "change chip").click(); });
    await settle();
    const never = [...panel()!.querySelectorAll("button")].find((b) => b.textContent?.trim() === "Never keep this site")!;
    await act(async () => { never.focus(); never.click(); });
    await settle();
    expect(panel()).toBeNull();
    expect(chip()).toBeNull();
    const status = root.querySelector("[role=status]");
    expect(status?.textContent).toContain("Mini won’t keep pages from news.example.");
    expect(document.activeElement?.textContent?.trim()).toBe("Undo");
    expect(L.neverHosts.value).toEqual(["news.example"]);
    expect(await L.snapshots().count()).toBe(0);
    // Further visits keep nothing.
    t += DAY;
    await visit(P("Alpha"), P("Delta"));
    expect(await L.snapshots().count()).toBe(0);
    expect(chip()).toBeNull();
    // Undo (shown again here, as the tab is still on the site) takes it off the list; the next visit is kept.
    L.neverNotice.value = { tabId: "t1", host: "news.example" };
    await settle();
    const undo = [...root.querySelectorAll("button")].find((b) => b.textContent?.trim() === "Undo")!;
    expect(undo.getAttribute("aria-label")).toBe("Undo: keep pages from news.example again");
    await act(async () => { undo.click(); });
    await settle();
    expect(L.neverHosts.value).toEqual([]);
    await visit(P("Alpha"), P("Delta"));
    expect(await L.snapshots().count()).toBe(1);
  });

  it.each(["preference", "cleanup", "none"] as const)("reports the separate site preference and cleanup outcomes (%s)", async (failure) => {
    const kv = memKv();
    L.resetSnapshotsForTests(kv, () => t);
    await visit(P("Alpha"), P("Bravo"));
    t += DAY;
    await visit(P("Alpha"), P("Charlie"));
    await act(async () => { must(chip(), "change chip").click(); });
    await settle();

    const oldPages = await kv.list(LOOK_KV.page(""));
    expect(oldPages).toHaveLength(1);
    const set = kv.set.bind(kv);
    vi.spyOn(kv, "set").mockImplementation(async (key, value) => {
      if (key === NEVER_KV_KEY && failure === "preference") throw new Error("Fake preference refusal");
      await set(key, value);
    });
    const remove = kv.delete.bind(kv);
    const deletion = vi.spyOn(kv, "delete").mockImplementation(async (key) => {
      if (oldPages.includes(key) && failure === "cleanup") throw new Error("Fake retained snapshot removal refusal");
      await remove(key);
    });
    const never = must(panel()?.querySelector<HTMLButtonElement>(".la-never"), "site preference button");
    await act(async () => { never.focus(); never.click(); });
    await settle();

    const status = root.querySelector(".la-done");
    const stored = readNeverList(kv.m.get(NEVER_KV_KEY));
    if (failure === "preference") {
      expect(stored).toEqual([]);
      expect(L.neverHosts.value).toEqual([]);
      expect(deletion).not.toHaveBeenCalled();
      expect(status).toBeNull();
      expect(panel()?.querySelector('[role="alert"]')?.textContent).toContain("Try again.");
    } else {
      expect(stored).toEqual(["news.example"]);
      expect(L.neverHosts.value).toEqual(["news.example"]);
      expect(panel()).toBeNull();
      expect(status?.textContent).toContain("Mini won’t keep pages from news.example.");
      expect(deletion).toHaveBeenCalledExactlyOnceWith(oldPages[0], undefined);
    }
    const unconfirmed = "Removal unconfirmed for pages Mini already kept.";
    if (failure === "cleanup") expect(status?.textContent).toContain(unconfirmed);
    else expect(root.textContent).not.toContain(unconfirmed);
    if (failure !== "preference") expect(document.activeElement?.textContent?.trim()).toBe("Undo");
    expect(await kv.list(LOOK_KV.page(""))).toEqual(failure === "none" ? [] : oldPages);
  });

  it("does not steal newer keyboard focus when Never keep finishes its local cleanup", async () => {
    await visit(P("Alpha"), P("Bravo"));
    t += DAY;
    await visit(P("Alpha"), P("Charlie"));
    await act(async () => { must(chip(), "change chip").click(); });
    await settle();
    const never = [...panel()!.querySelectorAll("button")].find(b => b.textContent?.trim() === "Never keep this site");
    if (!never) throw new Error("Missing Never keep action");

    const fallback = document.body.appendChild(document.createElement("input"));
    const storage = L.snapshots();
    const original = storage.forgetSite.bind(storage);
    let finish!: () => void;
    const pending = new Promise<void>(resolve => { finish = resolve; });
    const cleanup = vi.spyOn(storage, "forgetSite").mockImplementation(async host => { await pending; return original(host); });
    try {
      never.focus();
      await act(() => never.click());
      await vi.waitFor(() => expect(cleanup).toHaveBeenCalledExactlyOnceWith("news.example"));
      fallback.focus();
      expect(document.activeElement === fallback).toBe(true);

      await act(async () => { finish(); await pending; });
      await settle();
      expect(root.querySelector('button[aria-label="Undo: keep pages from news.example again"]')).not.toBeNull();
      expect(L.neverHosts.value).toEqual(["news.example"]);
      expect(await storage.count()).toBe(0);
      expect(document.activeElement === fallback).toBe(true);
    } finally {
      finish();
      cleanup.mockRestore();
      fallback.remove();
    }
  });

  it("keeps Undo available after the site preference could not be saved", async () => {
    const kv = memKv();
    L.resetSnapshotsForTests(kv, () => t);
    await act(async () => { await L.neverKeepSite(tab.id, URL_); });
    const undo = () => root.querySelector<HTMLButtonElement>('button[aria-label="Undo: keep pages from news.example again"]');
    const write = vi.spyOn(kv, "set").mockRejectedValueOnce(new Error("Fixture write failed"));
    await act(async () => { undo()?.click(); });
    await settle();
    expect(L.neverHosts.value).toEqual(["news.example"]);
    expect(undo()?.disabled).toBe(false);
    expect(root.querySelector('[role="alert"]')?.textContent).toContain("couldn’t undo");
    await act(async () => { const retry = undo() as HTMLButtonElement; retry.click(); retry.click(); });
    await settle();
    expect(write).toHaveBeenCalledTimes(2);
    expect(L.neverHosts.value).toEqual([]);
    expect(undo()).toBeNull();
  });

  it("turning the switch off takes the chip away", async () => {
    await visit(P("Alpha"), P("Bravo"));
    t += DAY;
    await visit(P("Alpha"), P("Charlie"));
    expect(chip()).not.toBeNull();
    const stop = L.startLookAgain();
    await act(async () => { settings.value = { ...DEFAULT_SETTINGS }; });
    await settle();
    expect(root.textContent).toBe("");
    stop();
  });
});
