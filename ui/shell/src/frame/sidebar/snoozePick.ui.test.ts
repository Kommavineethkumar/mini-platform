// @vitest-environment happy-dom
// Flow TAB-08, "Pick a time…": a row's snooze menu offers it beside the four choices; it opens a date and time picker in
// the menu's place, says the chosen moment back in the person's clock and zone, refuses a time that has passed with a
// plain line, and snoozes through the same `sidebar.snooze {until}` command the four choices use. The row then waits in
// Later and says when it comes back.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { apps, focusedId, layout } from "../../state/store";
import { chosenPile, folded, now, sidebarEntries, sidebarLayout } from "../../state/sidebar";
import type { SbEntry } from "../../state/sidebarModel";
import { Sidebar } from "../Sidebar";
import { sidebarCommand } from "./commands";
import { laterMeta, SnoozeMenu } from "./rows";
import { SnoozePicker } from "./SnoozePicker";

vi.mock("./commands", () => ({ sidebarCommand: vi.fn() }));

// Thursday, December 10 2026, 3:42 PM local time.
const NOW = new Date(2026, 11, 10, 15, 42).getTime();
const entry = (id: string, extra: Partial<SbEntry> = {}): SbEntry => ({ appId: "browser", id, kind: "tab", title: id, url: `https://example.org/${id}`, ...extra });
const must = <T>(v: T | null | undefined, what: string): T => { if (v == null) throw new Error(`${what} is not there`); return v; };
const items = () => [...document.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')];
const item = (text: string) => must(items().find((b) => b.textContent?.includes(text)), `menu item ${text}`);
/** The time picker: a dialog of its own, not the sidebar sheet (itself a modal dialog over the dimmed page). */
const dialog = () => document.querySelector<HTMLElement>('[role="dialog"]:not(.sidebar)');
const field = (label: string) => {
  const d = must(dialog(), "picker");
  const l = must([...d.querySelectorAll("label")].find((x) => x.textContent === label), `${label} label`);
  return must(d.querySelector<HTMLInputElement>(`#${CSS.escape(l.htmlFor)}`), `${label} field`);
};
const type = (input: HTMLInputElement, v: string) => act(() => { input.value = v; input.dispatchEvent(new Event("input", { bubbles: true })); });
const button = (text: string) => must([...must(dialog(), "picker").querySelectorAll("button")].find((b) => b.textContent === text), `${text} button`);
const submit = () => act(() => { must(dialog()?.querySelector("form"), "picker form").dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })); });

let root: HTMLElement;
beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(NOW);
  vi.stubGlobal("fetch", vi.fn(() => new Promise(() => {})));
  root = document.createElement("div"); document.body.appendChild(root);
  apps.value = [{ id: "browser", enabled: true, scope: { kind: "local" }, manifest: { name: "Browser", capabilities: [] } } as never];
  layout.value = { mode: 1, items: [{ id: "browser-view", appId: "browser", viewId: "main", slot: "pane" }] }; focusedId.value = "browser-view";
  sidebarEntries.value = []; chosenPile.value = null; folded.value = new Set();
  now.value = NOW;
});
afterEach(() => {
  act(() => render(null, root)); root.remove();
  document.getElementById("mini-overlay-root")?.remove();
  sidebarLayout.value = "browser";
  vi.useRealTimers(); vi.unstubAllGlobals(); vi.resetAllMocks();
});

describe("Pick a time…", () => {
  it("opens from a row's snooze button beside the four choices and snoozes the row until the picked time", () => {
    sidebarEntries.value = [entry("Arc help", { lastActiveAt: NOW - 60_000 })];
    sidebarLayout.value = "day";
    act(() => render(h(Sidebar, { sheet: true }), root));
    act(() => must(root.querySelector<HTMLButtonElement>('button[aria-label="Snooze Arc help"]'), "row's snooze button").click());
    expect(items().map((b) => b.textContent?.trim().replace(/\s+/g, " "))).toHaveLength(5);
    expect(items()[4]?.textContent).toContain("Pick a time…");
    act(() => item("Pick a time…").click());

    // The menu gives way to the picker; its first field has focus, and it starts at tomorrow 9:00.
    expect(items()).toHaveLength(0);
    const d = must(dialog(), "picker");
    expect(d.getAttribute("aria-label")).toBe("Snooze Arc help until");
    expect(field("Date").value).toBe("2026-12-11");
    expect(field("Time").value).toBe("09:00");
    expect(field("Time").type).toBe("time");
    expect(document.activeElement).toBe(field("Date"));
    // Said back once, with what the fields don't show: which day it is.
    expect(d.textContent).toMatch(/Tomorrow at 9:00/);

    type(field("Date"), "2026-12-12");
    type(field("Time"), "14:30");
    const until = new Date(2026, 11, 12, 14, 30).getTime();
    expect(d.textContent).toMatch(/Saturday at .*, in 2 days/);
    act(() => button("Snooze").click());
    expect(sidebarCommand).toHaveBeenCalledTimes(1);
    expect(sidebarCommand).toHaveBeenCalledWith(expect.objectContaining({ id: "Arc help" }), "snooze", { until });
    expect(dialog()).toBeNull();
  });

  it("changes when a row under Later comes back, in one press and without waking it", () => {
    const back = new Date(2026, 11, 14, 9, 0).getTime();
    for (const lay of ["day", "thread"] as const) {
      vi.mocked(sidebarCommand).mockClear();
      sidebarEntries.value = [entry("Tax form", { snoozedUntil: back })];
      sidebarLayout.value = lay; folded.value = new Set(["open:thread:later"]);
      act(() => render(h(Sidebar, { sheet: true }), root));
      const later = root.querySelector<HTMLButtonElement>('.th-pill[aria-label^="Later"]');
      if (later?.getAttribute("aria-expanded") === "false") act(() => later.click());
      act(() => must(root.querySelector<HTMLButtonElement>('button[aria-label="Change when Tax form comes back"]'), `the button in ${lay}`).click());
      // The time it has is filled in, and there is no menu of choices to go through first.
      expect(items()).toHaveLength(0);
      expect([field("Date").value, field("Time").value]).toEqual(["2026-12-14", "09:00"]);
      type(field("Time"), "16:30");
      submit();
      expect(sidebarCommand).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ id: "Tax form" }), "snooze", { until: new Date(2026, 11, 14, 16, 30).getTime() });
      act(() => render(null, root));
    }
  });

  it("refuses a time that has passed with a plain line, and snoozes once it is later", () => {
    const e = entry("Pricing");
    const onClose = vi.fn();
    act(() => render(h(SnoozePicker, { e, x: 10, y: 10, onClose }), root));
    type(field("Date"), "2026-12-10");
    type(field("Time"), "09:15");
    // Nothing is said while the person is still typing.
    expect(dialog()?.querySelector('[role="alert"]')).toBeNull();
    submit();
    const alert = must(dialog()?.querySelector('[role="alert"]'), "the passed line");
    expect(alert.textContent).toBe("That time has already passed. Pick a later one.");
    expect(field("Time").getAttribute("aria-invalid")).toBe("true");
    expect(sidebarCommand).not.toHaveBeenCalled();
    expect(onClose).not.toHaveBeenCalled();

    // Changing the time takes the line away; a later time snoozes.
    type(field("Time"), "18:05");
    expect(dialog()?.querySelector('[role="alert"]')).toBeNull();
    submit();
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(sidebarCommand).toHaveBeenCalledWith(e, "snooze", { until: new Date(2026, 11, 10, 18, 5).getTime() });
  });

  it("explains an imminent snooze and sends only the new valid choice", () => {
    vi.setSystemTime(NOW + 31_000);
    const e = entry("Pricing");
    const onClose = vi.fn();
    act(() => render(h(SnoozePicker, { e, x: 10, y: 10, onClose }), root));
    type(field("Date"), "2026-12-10");
    type(field("Time"), "15:43");
    submit();
    expect(must(dialog()?.querySelector('[role="alert"]'), "minimum wait").textContent).toBe("Choose a time at least a minute from now.");
    expect(sidebarCommand).not.toHaveBeenCalled();
    expect(onClose).not.toHaveBeenCalled();
    type(field("Time"), "15:44");
    submit();
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(sidebarCommand).toHaveBeenCalledExactlyOnceWith(e, "snooze", { until: NOW + 120_000 });
  });

  it("refuses an empty field and a time more than a year away", () => {
    act(() => render(h(SnoozePicker, { e: entry("Q4"), x: 10, y: 10, onClose: () => {} }), root));
    type(field("Time"), "");
    submit();
    expect(dialog()?.querySelector('[role="alert"]')?.textContent).toBe("Choose a date and a time.");
    type(field("Time"), "09:00");
    type(field("Date"), "2028-01-01");
    submit();
    expect(dialog()?.querySelector('[role="alert"]')?.textContent).toBe("Pick a time within a year.");
    expect(sidebarCommand).not.toHaveBeenCalled();
  });

  it("Cancel and Escape close without snoozing, Back returns to the four choices", () => {
    const onClose = vi.fn(), onBack = vi.fn();
    act(() => render(h(SnoozePicker, { e: entry("Docs"), x: 10, y: 10, onClose, onBack }), root));
    act(() => button("Back").click());
    expect(onBack).toHaveBeenCalledTimes(1);
    act(() => button("Cancel").click());
    expect(onClose).toHaveBeenCalledTimes(1);
    // Escape closes it too, without snoozing.
    act(() => { field("Date").dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })); });
    expect(onClose).toHaveBeenCalledTimes(2);
    expect(sidebarCommand).not.toHaveBeenCalled();
  });

  it("is offered only where the menu is given a picker, after the four choices", () => {
    act(() => render(h(SnoozeMenu, { e: entry("Docs"), x: 10, y: 10, onClose: () => {} }), root));
    expect(items()).toHaveLength(4);
    act(() => render(null, root));
    const onPick = vi.fn(), onClose = vi.fn();
    act(() => render(h(SnoozeMenu, { e: entry("Docs"), x: 10, y: 10, onClose, onPick }), root));
    expect(items()).toHaveLength(5);
    expect(items().at(-1)?.textContent).toContain("Pick a time…");
    act(() => item("Pick a time…").click());
    expect(onPick).toHaveBeenCalledTimes(1);
    expect(sidebarCommand).not.toHaveBeenCalled();
  });

  describe("a page of the Browser", () => {
    const BROWSER = "dev.mini.browser", WEEKDAYS = { at: "09:00", days: [1, 2, 3, 4, 5] };
    const page = (extra: Partial<SbEntry> = {}) => entry("News", { appId: BROWSER, ...extra });
    const repeats = () => dialog()?.querySelector<HTMLElement>(".mini-listbox");
    const repeat = (row: RegExp) => {
      act(() => must(repeats(), "Repeat").click());
      act(() => must([...document.querySelectorAll<HTMLElement>('[role="option"]')].find((o) => row.test(o.textContent ?? "")), `${row}`).click());
    };

    it("can come back again and again, starting at the first time on or after the date", () => {
      act(() => render(h(SnoozePicker, { e: page(), x: 10, y: 10, onClose: () => {} }), root));
      type(field("Date"), "2026-12-12"); // a Saturday
      repeat(/^Every weekday/);
      submit();
      expect(sidebarCommand).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ id: "News" }), "snooze", { until: new Date(2026, 11, 14, 9, 0).getTime(), repeat: WEEKDAYS });
    });

    it("comes back once when it is private, and so do several with one that is", () => {
      act(() => render(h(SnoozePicker, { e: page({ private: true }), x: 10, y: 10, onClose: () => {} }), root));
      expect(repeats()).toBeNull();
      act(() => render(null, root));
      act(() => render(h(SnoozePicker, { e: page(), many: [page(), page({ id: "p", private: true })], x: 10, y: 10, onClose: () => {} }), root));
      expect(repeats()).toBeNull();
    });

    it("opens on the repeat it has, and its menu can stop it", () => {
      const e = page({ snoozedUntil: new Date(2026, 11, 14, 9, 0).getTime(), snoozeRepeat: WEEKDAYS });
      act(() => render(h(SnoozePicker, { e, x: 10, y: 10, onClose: () => {} }), root));
      expect(repeats()?.textContent).toMatch(/^Every weekday/);
      expect(field("Starts").value).toBe("2026-12-14");
      act(() => render(null, root));
      act(() => render(h(SnoozeMenu, { e, x: 10, y: 10, onClose: () => {}, onPick: () => {} }), root));
      expect(item("Pick a time or repeat…")).toBeTruthy();
      act(() => item("Stop repeating").click());
      expect(sidebarCommand).toHaveBeenCalledExactlyOnceWith(e, "action", { action: "snooze:stop" });
    });

    it("waits under Later with its rule in the row's name", () => {
      sidebarEntries.value = [page({ snoozedUntil: new Date(2026, 11, 14, 9, 0).getTime(), snoozeRepeat: WEEKDAYS })];
      apps.value = [{ id: BROWSER, enabled: true, scope: { kind: "local" }, manifest: { name: "Browser", capabilities: [] } } as never];
      sidebarLayout.value = "day";
      act(() => render(h(Sidebar, { sheet: true }), root));
      expect(must(root.querySelector<HTMLElement>('[aria-label*="Snoozed until"]'), "snoozed row").getAttribute("aria-label")).toMatch(/comes back every weekday at 9:00/);
    });
  });

  it("the snoozed row says when it comes back", () => {
    sidebarEntries.value = [entry("Arc help", { snoozedUntil: new Date(2026, 11, 11, 14, 15).getTime() })];
    sidebarLayout.value = "day";
    act(() => render(h(Sidebar, { sheet: true }), root));
    const row = must(root.querySelector<HTMLElement>('[aria-label*="Snoozed until"]'), "snoozed row");
    expect(row.getAttribute("aria-label")).toContain("Snoozed until Tomorrow 14:15");
    expect(root.textContent).toContain("Tomorrow 14:15");
  });
});

describe("When it changes", () => {
  const waits = { appId: "dev.mini.browser", actions: [{ id: "snooze:change", label: "Snooze until it changes" }] };
  const open = (e: SbEntry, many?: SbEntry[]) => act(() => render(h(SnoozeMenu, { e, ...(many ? { many } : {}), x: 0, y: 0, onClose: vi.fn(), onPick: vi.fn() }), root));

  it("is offered for a page that can wait, and gives it a month at most", () => {
    open(entry("mail"));
    expect(items().some((b) => b.textContent === "When it changes")).toBe(false);
    act(() => render(null, root));
    const e = entry("tickets", waits);
    open(e);
    act(() => item("When it changes").click());
    expect(sidebarCommand).toHaveBeenCalledExactlyOnceWith(e, "snooze", { change: true, until: new Date(2027, 0, 9, 9).getTime() });
  });

  it("is offered for several tabs only when all of them can wait", async () => {
    vi.mocked(sidebarCommand).mockResolvedValue({ ok: true } as never);
    const a = entry("a", waits), b = entry("b", waits);
    open(a, [a, entry("mail")]);
    expect(items().some((x) => x.textContent === "When it changes")).toBe(false);
    act(() => render(null, root));
    open(a, [a, b]);
    await act(async () => { item("When it changes").click(); await Promise.resolve(); });
    expect(vi.mocked(sidebarCommand).mock.calls.map((c) => [c[0].id, c[2]])).toEqual([a, b].map((e) => [e.id, { change: true, until: new Date(2027, 0, 9, 9).getTime(), quiet: true }]));
  });

  it("says in Later that it waits for the page, not for a day a year on", () => {
    const e = (latest: boolean) => laterMeta({ entry: entry("t", { snoozedUntil: NOW + 9e9, snoozeChange: { latest } }), label: "Mar 24" });
    expect(e(false).metaLabel).toBe("Snoozed until it changes");
    expect(e(true).metaLabel).toBe("Snoozed until it changes, or Mar 24 at the latest");
  });
});
