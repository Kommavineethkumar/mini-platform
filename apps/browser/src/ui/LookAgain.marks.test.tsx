// @vitest-environment happy-dom
// Look again (Labs), marks in the page: "Show in page" in the diff, or the pin beside the chip, marks the added and changed
// passages in the page through the tab's page-script path, never removed text; Previous / Next (and [ ]) step with each step said
// to screen readers; Escape clears; a load or an address change drops the marks; with the switch off there is nothing.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { signal } from "@preact/signals";
import { DEFAULT_SETTINGS, type Settings, type Tab, type TabsState } from "../core/types";
import type { SnapshotKv } from "../core/lookAgain";
import { MARK_NAME } from "../core/lookAgainMarks";

const settings = signal<Settings>({ ...DEFAULT_SETTINGS });
const tabs = signal<TabsState>({ tabs: [], groups: [], activeId: null, rev: 0 });
const ready = signal(true);
vi.mock("../state", () => ({ settings, tabs, ready }));
vi.mock("../mini", () => ({ mini: { kv: {} } }));

const { LookAgainChip, LookAgainPanel } = await import("./LookAgain");
const L = await import("../lookAgain");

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

/** What the page answers to the marks script: which of the sent passages are on it. */
let onPage: (text: string) => boolean = () => true;
let pageThrows = false;
let waitForMark: Promise<void> | undefined;
/** Every marks script the page was asked to run: the passages (null = clear) and the index. */
let runs: { passages: string[] | null; index: number }[] = [];
let pageHtml = "";

/** The tab's page: gives up its HTML to the reader, and answers the marks script as a page would. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const page = async (script: string): Promise<any> => {
  if (!script.includes("mini-look-again")) return { url: tabs.value.tabs[0].url, html: pageHtml };
  const m = /var P=(.*?),I=(\d+);/.exec(script)!;
  const passages = JSON.parse(m[1]) as string[] | null;
  const index = Number(m[2]);
  runs.push({ passages, index });
  if (waitForMark) await waitForMark;
  if (pageThrows) throw Object.assign(new Error("no"), { code: "unsupported" });
  if (!passages) return { ok: true, found: [], count: 0, index: 0, how: "none" };
  const found = passages.map(onPage);
  const count = found.filter(Boolean).length;
  return { ok: true, found, count, index: index < count ? index : 0, how: "highlight" };
};

let root: HTMLElement;
let t = 0;
const settle = async () => { for (let i = 0; i < 4; i++) await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); };
const visit = async (...ps: string[]) => {
  pageHtml = html(...ps);
  L.noteLoaded("t1", page, 0);
  await new Promise((r) => setTimeout(r, 5));
  await settle();
};
const View = () => h("div", {}, h(LookAgainChip, { tab: tabs.value.tabs[0], now: () => t }), h(LookAgainPanel, { tab: tabs.value.tabs[0], now: () => t }));
const chip = () => root.querySelector<HTMLButtonElement>("button.la-chip");
const panel = () => root.querySelector<HTMLElement>("section.la-panel");
const button = (name: string, within: ParentNode = root) =>
  [...within.querySelectorAll<HTMLButtonElement>("button")].find((b) => (b.getAttribute("aria-label") ?? b.textContent?.trim()) === name);
const steps = () => root.querySelector<HTMLElement>(".la-steps[role=group]");
const live = () => steps()?.querySelector("[aria-live]")?.textContent ?? "";
const press = async (el: Element, key: string) => { await act(async () => { el.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true })); }); await settle(); };
const click = async (el: HTMLElement) => { await act(async () => { el.click(); }); await settle(); };
function must<T>(x: T | null | undefined): T {
  if (x == null) throw new Error("expected a value");
  return x;
}

/** A page seen on Tuesday whose Bravo paragraph went, with Charlie and Delta added and a fare that went up. */
const changed = async () => {
  await visit(P("Alpha"), P("Bravo"), `Day return €22, ${filler}`);
  t += DAY * 2;
  await visit(P("Alpha"), P("Charlie"), `Day return €24, ${filler}`, P("Delta"));
};
const openPanel = async () => { await click(chip()!); };

beforeEach(async () => {
  root = document.createElement("div"); document.body.appendChild(root);
  t = new Date(2026, 11, 8, 10, 0).getTime(); // a Tuesday
  L.resetSnapshotsForTests(memKv(), () => t);
  settings.value = { ...DEFAULT_SETTINGS };
  tabs.value = { tabs: [tab], groups: [], activeId: "t1", rev: 1 };
  onPage = () => true; pageThrows = false; waitForMark = undefined; runs = [];
  await act(async () => { render(h(View, {}), root); });
});
afterEach(() => { render(null, root); root.remove(); });

it("with the switch off there is nothing to mark", async () => {
  await changed();
  expect(root.textContent).toBe("");
  expect(button("Show changes in the page")).toBeUndefined();
  expect(runs).toEqual([]);
});

describe("with the switch on", () => {
  beforeEach(() => { settings.value = { ...DEFAULT_SETTINGS, labsLookAgain: true }; });

  it("marks only text that is on the page now, steps through it, and says each step", async () => {
    await changed();
    await openPanel();
    const show = button("Show in page", panel()!)!;
    expect(show).toBeDefined();
    await click(show);

    // Only added and changed text went to the page; the removed paragraph never did.
    expect(runs).toHaveLength(1);
    expect(runs[0].passages).toEqual([P("Charlie").trim(), `Day return €24, ${filler}`.trim(), P("Delta").trim()]);
    expect(JSON.stringify(runs)).not.toContain("Bravo");
    expect(runs[0].index).toBe(0);

    expect(steps()?.getAttribute("aria-label")).toBe("Changes marked in the page");
    expect(steps()?.textContent).toContain("1 of 3");
    expect(live()).toMatch(/^Change 1 of 3, added: Charlie lorem/);
    expect(document.activeElement).toBe(button("Next change", steps()!));
    expect(button("Show in page", panel()!)).toBeUndefined();
    // The current change is marked in the list too.
    const items = [...panel()!.querySelectorAll("li")];
    expect(items.map((li) => li.getAttribute("aria-current"))).toEqual([null, "true", null, null]);

    await click(button("Next change", steps()!)!);
    expect(runs.at(-1)).toEqual({ passages: runs[0].passages, index: 1 });
    expect(steps()?.textContent).toContain("2 of 3");
    expect(live()).toMatch(/^Change 2 of 3, changed: Day return €24/);
    expect([...panel()!.querySelectorAll("li")][2].getAttribute("aria-current")).toBe("true");

    // ] and [ step too, wrapping round.
    await press(steps()!, "]");
    expect(steps()?.textContent).toContain("3 of 3");
    await press(steps()!, "]");
    expect(steps()?.textContent).toContain("1 of 3");
    await press(steps()!, "[");
    expect(steps()?.textContent).toContain("3 of 3");
    await click(button("Previous change", steps()!)!);
    expect(steps()?.textContent).toContain("2 of 3");
  });

  it.each(["panel", "chip"] as const)("keeps newer keyboard focus when marks appear from the %s", async where => {
    await changed();
    if (where === "panel") await openPanel();
    const show = where === "panel" ? must(button("Show in page", must(panel())))
      : must(button("Show changes in the page"));
    const address = root.appendChild(document.createElement("input"));
    show.focus();
    await act(() => { show.click(); address.focus(); });
    await settle();

    expect(runs).toHaveLength(1);
    expect(button("Next change", must(steps()))).toBeDefined();
    expect(document.activeElement).toBe(address);
  });

  it("each mark counts as seen once stepped to; the removed text waits for the panel, then the next visit has no chip", async () => {
    await changed();
    await click(root.querySelector<HTMLButtonElement>(".la-show button")!);
    expect(L.changeNotes.value.t1.seenIds).toHaveLength(1);
    await click(must(button("Next change", must(steps()))));
    await click(must(button("Next change", must(steps()))));
    expect(L.changeNotes.value.t1.seenIds).toHaveLength(3);
    // Bravo went from the page, so no mark can show it: the baseline stays and the chip says what is left.
    expect(L.changeNotes.value.t1.seen).toBe(false);
    expect(chip()?.textContent).toMatch(/\(1 not seen yet\)$/);
    expect(panel()).toBeNull();
    t += 60_000;
    await visit(P("Alpha"), P("Charlie"), `Day return €24, ${filler}`, P("Delta"));
    expect(chip()?.textContent).toMatch(/^Changed since Tue: .*\(1 not seen yet\)$/);
    // The panel shows the removed paragraph; the three seen on the last visit say so.
    await openPanel();
    expect([...must(panel()).querySelectorAll("li")].map((li) => li.querySelector(".la-seen-t")?.textContent ?? "")).toEqual(["", "Seen", "Seen", "Seen"]);
    expect(L.changeNotes.value.t1.seen).toBe(true);
    t += 60_000;
    await visit(P("Alpha"), P("Charlie"), `Day return €24, ${filler}`, P("Delta"));
    expect(chip()).toBeNull();
  });

  it("Escape clears the marks from the page, then a second Escape closes the panel", async () => {
    await changed();
    await openPanel();
    await click(button("Show in page", panel()!)!);
    await press(button("Next change", steps()!)!, "Escape");
    expect(runs.at(-1)).toEqual({ passages: null, index: 0 });
    expect(steps()).toBeNull();
    expect(L.pageMarks.value).toBeNull();
    expect(panel()).not.toBeNull();
    expect(document.activeElement).toBe(button("Show in page", panel()!));
    await press(panel()!, "Escape");
    expect(panel()).toBeNull();
    expect(document.activeElement).toBe(chip());
  });

  it("Clear marks takes them off the page", async () => {
    await changed();
    await openPanel();
    await click(button("Show in page", panel()!)!);
    await click(button("Clear marks", steps()!)!);
    expect(runs.at(-1)?.passages).toBeNull();
    expect(steps()).toBeNull();
  });

  it.each(["panel", "chip"] as const)("keeps newer keyboard focus after clearing marks from the %s", async where => {
    await changed();
    if (where === "panel") await openPanel();
    await click(where === "panel" ? must(button("Show in page", must(panel()))) : must(button("Show changes in the page")));
    const clear = must(button("Clear marks", must(steps())));
    const address = root.appendChild(document.createElement("input"));
    clear.focus();
    await act(() => { clear.click(); address.focus(); });
    await settle();
    expect(steps()).toBeNull();
    expect(runs.at(-1)?.passages).toBeNull();
    expect(document.activeElement).toBe(address);
  });

  it("from the chip, with the panel closed: the controls sit beside the chip and Escape clears", async () => {
    await changed();
    const pin = button("Show changes in the page")!;
    expect(pin).toBeDefined();
    await click(pin);
    expect(panel()).toBeNull();
    expect(root.querySelector(".la-chip-wrap .la-steps")).not.toBeNull();
    expect(document.activeElement).toBe(button("Next change", steps()!));
    // Opening the panel moves the controls into it.
    await openPanel();
    expect(root.querySelector(".la-chip-wrap .la-steps")).toBeNull();
    expect(panel()!.querySelector(".la-steps")).not.toBeNull();
    await click(button("Close changes")!);
    expect(root.querySelector(".la-chip-wrap .la-steps")).not.toBeNull();
    await press(chip()!, "Escape");
    expect(steps()).toBeNull();
    expect(runs.at(-1)?.passages).toBeNull();
    expect(document.activeElement).toBe(chip());
  });

  it("passages no longer on the page are left out and counted", async () => {
    await changed();
    onPage = (text) => !text.startsWith("Delta");
    await openPanel();
    await click(button("Show in page", panel()!)!);
    expect(steps()?.textContent).toContain("1 of 2");
    expect(steps()?.textContent).toContain("1 change isn’t on the page any more.");
    await click(button("Next change", steps()!)!);
    expect(runs.at(-1)?.passages).toHaveLength(2);
  });

  it("nothing found on the page: says so, and the button stays to try again", async () => {
    await changed();
    onPage = () => false;
    await openPanel();
    await click(button("Show in page", panel()!)!);
    expect(steps()).toBeNull();
    expect(panel()!.querySelector("[role=status]")?.textContent).toBe("These changes aren’t on the page any more.");
    expect(document.activeElement).toBe(button("Show in page", panel()!));
  });

  it("does not take keyboard focus when delayed marking fails after the reader moved on", async () => {
    await changed();
    let finish = () => {};
    waitForMark = new Promise<void>(resolve => { finish = resolve; });
    pageThrows = true;
    const outside = document.body.appendChild(document.createElement("input"));
    try {
      await click(must(button("Show changes in the page")));
      expect(runs.at(-1)?.passages).toBeTruthy();
      outside.focus();
      await act(async () => finish());
      await settle();
      expect(root.querySelector(".la-chip-wrap [role=status]")?.textContent).toContain("Mini couldn’t mark changes on this page.");
      expect(document.activeElement).toBe(outside);
    } finally { finish(); outside.remove(); }
  });

  it("a page that won't run the script: says Mini couldn't mark it", async () => {
    await changed();
    pageThrows = true;
    await click(button("Show changes in the page")!);
    expect(root.querySelector(".la-chip-wrap [role=status]")?.textContent).toContain("Mini couldn’t mark changes on this page.");
    await click(button("Dismiss")!);
    expect(root.querySelector("[role=status]")).toBeNull();
  });

  it("only removed paragraphs: nothing to mark, but Show in page steps to where it was removed", async () => {
    await visit(P("Alpha"), P("Bravo"), P("Echo"));
    t += DAY;
    await visit(P("Alpha"), P("Echo"));
    expect(chip()).not.toBeNull();
    expect(button("Show changes in the page")).toBeUndefined();
    expect(button("Show where text was removed")).not.toBeUndefined();
    await openPanel();
    expect(button("Show in page", must(panel()))).not.toBeUndefined();
  });

  it("a load drops the marks; so does the address changing without a load, which also clears the page", async () => {
    const stop = L.startLookAgain();
    await changed();
    await click(button("Show changes in the page")!);
    expect(steps()).not.toBeNull();
    // A reload: a new document, so no clearing script is needed, and the marks are gone.
    const before = runs.length;
    await visit(P("Alpha"), P("Charlie"), `Day return €24, ${filler}`, P("Delta"));
    expect(L.pageMarks.value).toBeNull();
    expect(steps()).toBeNull();
    expect(runs.length).toBe(before);

    // Marks again (the note is seen, so open the panel from the chip's note)… then the page changes its own address.
    L.changeNotes.value = { t1: { url: "https://news.example/story", since: t - DAY, at: t, added: 1, removed: 0, changed: 0, entries: [{ kind: "added", text: P("Charlie") }], seen: true } };
    await settle();
    await click(button("Show changes in the page")!);
    expect(L.pageMarks.value).not.toBeNull();
    await act(async () => { tabs.value = { ...tabs.value, tabs: [{ ...tab, url: "https://news.example/other" }], rev: 2 }; });
    await settle();
    expect(L.pageMarks.value).toBeNull();
    expect(runs.at(-1)?.passages).toBeNull();
    stop();
  });

  it("turning the switch off drops the marks and clears the page", async () => {
    const stop = L.startLookAgain();
    await changed();
    await click(button("Show changes in the page")!);
    await act(async () => { settings.value = { ...DEFAULT_SETTINGS }; });
    await settle();
    expect(L.pageMarks.value).toBeNull();
    expect(runs.at(-1)?.passages).toBeNull();
    expect(root.textContent).toBe("");
    stop();
  });

  it("the marks script uses Mini's own highlight names", async () => {
    await changed();
    let seen = "";
    expect(L.evaluatorFor("t1")).toBeDefined();
    L.noteLoaded("t1", async (s) => { seen = s; return page(s); }, 60_000);
    // A fresh load dropped the note; put it back to mark.
    L.changeNotes.value = { t1: { url: URL_, since: t - DAY, at: t, added: 1, removed: 0, changed: 0, entries: [{ kind: "added", text: P("Charlie") }], seen: true } };
    await settle();
    await click(button("Show changes in the page")!);
    expect(seen).toContain(MARK_NAME);
    L.forgetTabRead("t1");
  });
});
