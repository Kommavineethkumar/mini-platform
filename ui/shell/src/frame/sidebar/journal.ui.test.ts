// @vitest-environment happy-dom
// Journal in the sidebar (Journal.tsx, state/journalStore.ts): recording from the screen while the lab is on, and every
// entry's controls end to end.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { api } from "../../api/client";
import type { ViewItem } from "../../state/layout";
import { labJournal } from "../../state/labs";
import { __resetJournalForTests, flushJournal, journal, journalKey, journalPrefs, settleJournal } from "../../state/journalStore";
import { __resetRoomsForTests, currentRoomId, leaveRoom, saveAsRoom } from "../../state/roomsStore";
import { sidebarEntries } from "../../state/sidebar";
import type { SbEntry } from "../../state/sidebarModel";
import { apps, focusedId, layout, toasts, winW } from "../../state/store";
import { JournalList } from "./Journal";

const opened = vi.hoisted(() => [] as { url: string; appId?: string }[]);
vi.mock("../../state/openUrl", () => ({ openUrl: (url: string, appId?: string) => { opened.push({ url, appId }); return true; } }));

const v = (id: string, appId = id, slot: ViewItem["slot"] = "pane"): ViewItem => ({ id, appId, viewId: "main", slot });
const app = (id: string, name: string) => ({ id, enabled: true, scope: { kind: "local" }, manifest: { name, capabilities: [], views: [{ id: "main", title: name, slots: ["pane", "dock", "sidebar-panel"] }] } }) as never;
const entry = (appId: string, id: string, extra: Partial<SbEntry> = {}): SbEntry => ({ appId, id, kind: "tab", title: id, ...extra });
const T0 = new Date(2026, 11, 9, 11, 25).getTime();
const must = <T>(v: T | null | undefined, what: string): T => { if (v == null) throw new Error(`${what} is not there`); return v; };

let root: HTMLElement;
beforeEach(() => {
  root = document.createElement("div");
  document.body.appendChild(root);
  localStorage.clear();
  sessionStorage.clear();
  opened.length = 0;
  toasts.value = [];
  winW.value = 1400;
  apps.value = [app("dev.mini.browser", "Browser"), app("editor", "Editor")];
  sidebarEntries.value = [
    entry("dev.mini.browser", "t1", { title: "Ring buffer vs durable queue", url: "https://example.org/queues?utm=x", ownerInstance: "b", state: { active: true } }),
    entry("editor", "f1", { title: "audit.rs", state: { active: true } }),
  ];
  layout.value = { mode: 2, items: [v("b", "dev.mini.browser"), v("e", "editor")] };
  focusedId.value = "b";
  vi.spyOn(document, "hasFocus").mockReturnValue(true);
  __resetRoomsForTests("");
  __resetJournalForTests("");
  labJournal.value = true;
});
afterEach(() => { act(() => render(null, root)); root.remove(); labJournal.value = false; vi.restoreAllMocks(); __resetJournalForTests(""); __resetRoomsForTests(""); });
const draw = () => act(() => render(h(JournalList, {}), root));
const button = (label: string, scope: ParentNode = root) => [...scope.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent?.trim() === label)!;
const toastAction = () => { const t = toasts.value[toasts.value.length - 1]!; act(() => t.onAction?.()); };

describe("the Journal sidebar", () => {
  it("shows the empty state and records nothing while the lab is off", () => {
    labJournal.value = false;
    settleJournal(T0);
    expect(journal.value.entries).toEqual([]);
    draw();
    expect(root.textContent).toContain("Mini · Journal");
    expect(root.querySelector(".jr-empty")?.textContent).toBe("Nothing is kept yet. Drafts are deleted at midnight.");
  });

  it("drafts a dashed entry from the room, apps and titles, and keeps only origin and path", () => {
    saveAsRoom({ name: "Audit queue" });
    settleJournal(Date.now());
    draw();
    const li = root.querySelector<HTMLElement>(".jr-e")!;
    expect(li.classList.contains("draft")).toBe(true);
    expect(li.querySelector("p")?.textContent).toBe("Audit queue with Browser and Editor side by side");
    expect(li.querySelector(".jr-k")?.textContent).toBe("Draft · deleted tonight unless kept");
    expect(li.querySelector('[role="group"]')?.getAttribute("aria-label")).toMatch(/^Entry at /);
    expect(JSON.stringify(journal.value)).not.toContain("utm");
    const chip = li.querySelector<HTMLButtonElement>(".jr-chip")!;
    expect(chip.textContent).toBe("Ring buffer vs durable queue");
    act(() => chip.click());
    expect(opened).toEqual([{ url: "https://example.org/queues", appId: "dev.mini.browser" }]);
  });

  it("Keep makes the line solid for the chosen time, with an Undo", () => {
    settleJournal(Date.now());
    draw();
    act(() => button("Keep").click());
    expect(journal.value.entries[0]).toMatchObject({ state: "kept", keepFor: 7, keptBy: "you" });
    expect(root.querySelector(".jr-e")!.classList.contains("kept")).toBe(true);
    expect(root.querySelector(".jr-k")?.textContent).toBe("Kept on this computer · 7 days");
    expect(button("Keep")).toBeUndefined();
    toastAction();
    expect(journal.value.entries[0]!.state).toBe("draft");
  });

  it("Not this removes the entry and stops drafting about the room until Draft again", () => {
    const room = saveAsRoom({ name: "Audit queue" })!;
    settleJournal(Date.now());
    draw();
    act(() => button("Not this").click());
    expect(journal.value.entries).toEqual([]);
    expect(root.querySelector(".jr-rule .t")?.textContent).toBe("Audit queue");
    settleJournal(Date.now() + 60_000);
    expect(journal.value.entries).toEqual([]);
    // Undo puts the entry and the room back.
    toastAction();
    expect(journal.value.entries).toHaveLength(1);
    expect(journal.value.quiet).toEqual([]);
    act(() => button("Not this").click());
    act(() => button("Draft again").click());
    expect(journal.value.quiet).toEqual([]);
    expect(currentRoomId.value).toBe(room.id);
  });

  it("Reopen puts a room back through Rooms", () => {
    const room = saveAsRoom({ name: "Audit queue" })!;
    settleJournal(Date.now());
    leaveRoom();
    layout.value = { mode: 1, items: [v("e", "editor")] };
    draw();
    act(() => button("Reopen").click());
    expect(currentRoomId.value).toBe(room.id);
    expect(layout.value.items.filter((i) => i.slot === "pane").map((i) => i.appId)).toEqual(["dev.mini.browser", "editor"]);
  });

  it("Reopen rebuilds a loose arrangement and gives a new Browser pane its address", () => {
    settleJournal(Date.now());
    layout.value = { mode: 1, items: [v("e", "editor")] };
    draw();
    act(() => button("Reopen").click());
    const cols = layout.value.items.filter((i) => i.slot === "pane");
    expect(cols.map((i) => i.appId)).toEqual(["dev.mini.browser", "editor"]);
    expect(cols[0]!.params).toEqual({ url: "https://example.org/queues" });
    expect(cols[1]!.id).toBe("e");
  });

  it("As it was shows a plain line first and reopens the desk only on its own button", () => {
    settleJournal(Date.now());
    layout.value = { mode: 1, items: [v("t", "editor")] };
    const before = layout.value;
    draw();
    act(() => button("As it was").click());
    const panel = must(root.querySelector<HTMLElement>(".jr-asit"), "As it was panel");
    expect(panel.querySelector(".jr-asit-o")?.textContent).toMatch(/^Opens the .+ desk: Browser at example\.org\/queues and Editor side by side\.$/);
    const not = must(must(panel.querySelector(".jr-asit-n"), "not-restored line").textContent, "not-restored text");
    expect(not).toMatch(/^Not restored: Private tabs and windows are never reopened\./);
    expect(not).toContain("Editor is already open, so it keeps what it shows now.");
    expect(not).toContain("Pages load live, at the top");
    expect(layout.value).toBe(before);
    act(() => button("Not now", panel).click());
    expect(root.querySelector(".jr-asit")).toBeNull();
    expect(layout.value).toBe(before);
    act(() => button("As it was").click());
    act(() => button("Reopen as it was").click());
    expect(root.querySelector(".jr-asit")).toBeNull();
    const cols = layout.value.items.filter((i) => i.slot === "pane");
    expect(cols.map((i) => i.appId)).toEqual(["dev.mini.browser", "editor"]);
    expect(cols[0]?.params).toEqual({ url: "https://example.org/queues" });
    expect(toasts.value.at(-1)?.text).toMatch(/^Reopened the desk as it was at /);
    toastAction();
    expect(layout.value.items.filter((i) => i.slot === "pane").map((i) => i.appId)).toEqual(["editor"]);
  });

  it("As it was offers no reopen when nothing from that moment can open here", () => {
    settleJournal(Date.now());
    apps.value = [];
    draw();
    act(() => button("As it was").click());
    expect(root.querySelector(".jr-asit-o")?.textContent).toMatch(/^Nothing from the .+ desk can be opened here\.$/);
    expect(button("Reopen as it was")).toBeUndefined();
    act(() => button("Close").click());
    expect(root.querySelector(".jr-asit")).toBeNull();
  });

  it("Redo opens the focused pane's address again", () => {
    settleJournal(Date.now());
    draw();
    act(() => button("Redo").click());
    expect(opened).toEqual([{ url: "https://example.org/queues", appId: "dev.mini.browser" }]);
  });

  it("Into a note opens Notes' Save to Notes sheet when Notes is installed, and copies the quote otherwise", async () => {
    settleJournal(Date.now());
    draw();
    const writeText = vi.fn(async (_text: string) => {});
    Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });
    await act(async () => { button("Into a note").click(); await Promise.resolve(); });
    expect(writeText).toHaveBeenCalledTimes(1);
    expect(writeText.mock.calls[0]![0]).toMatch(/^> .+ · Ring buffer vs durable queue beside audit\.rs\n\n- Ring buffer vs durable queue: https:\/\/example\.org\/queues$/);
    const notes = app("dev.mini.notes", "Notes") as unknown as { manifest: { views: { id: string; title: string; slots: string[] }[] } };
    notes.manifest.views.push({ id: "capture", title: "Save to Notes", slots: ["pane"] });
    apps.value = [...apps.value, notes as never];
    const invoke = vi.spyOn(api, "invoke").mockResolvedValue({ status: "ok", invocation: "i1" } as never);
    await act(async () => { button("Into a note").click(); await Promise.resolve(); await Promise.resolve(); });
    // Nothing is saved from here: the sheet opens with the quote, and the person presses Save there.
    expect(invoke).not.toHaveBeenCalled();
    const sheet = layout.value.items.find((i) => i.appId === "dev.mini.notes" && i.viewId === "capture");
    expect(sheet?.params).toEqual({ capture: { title: expect.stringMatching(/^What was on screen at /), selection: writeText.mock.calls[0]![0], quoted: true, app: "Journal" } });
    expect(writeText).toHaveBeenCalledTimes(1);
  });

  it("a private window leaves a gap with no time and nothing about the panes", () => {
    settleJournal(Date.now());
    sidebarEntries.value = [entry("dev.mini.browser", "p", { title: "Secret plans", ownerInstance: "b", private: true, state: { active: true } }), sidebarEntries.value[1]!];
    settleJournal(Date.now() + 60_000);
    draw();
    const gap = root.querySelector(".jr-e.gap")!;
    expect(gap.textContent).toBe("Private window. Nothing recorded, nothing drafted.");
    expect(JSON.stringify(journal.value)).not.toContain("Secret");
    expect(root.textContent).not.toContain("Secret");
  });

  it("Keep my entries is off by default; on, every draft is kept; the journal is stored on this device", () => {
    draw();
    const tgl = button("Keep my entries");
    expect(tgl.getAttribute("aria-pressed")).toBe("false");
    act(() => tgl.click());
    expect(journalPrefs.value.keepAll).toBe(true);
    settleJournal(Date.now());
    expect(journal.value.entries[0]).toMatchObject({ state: "kept", keptBy: "auto" });
    const sel = root.querySelector<HTMLSelectElement>(".jr-ret select")!;
    act(() => { sel.value = "30"; sel.dispatchEvent(new Event("change", { bubbles: true })); });
    expect(journal.value.entries[0]!.keepFor).toBe(30);
    flushJournal();
    expect(JSON.parse(localStorage.getItem(journalKey(""))!).entries).toHaveLength(1);
    expect(JSON.parse(localStorage.getItem("mini.journal.prefs.v1")!)).toEqual({ keepAll: true, keepFor: 30 });
  });

  it("every control is a button reachable by keyboard", () => {
    settleJournal(Date.now());
    draw();
    const labels = [...root.querySelectorAll<HTMLButtonElement>(".jr-acts button")].map((b) => b.textContent?.trim());
    expect(labels).toEqual(["Reopen", "As it was", "Redo", "Into a note", "Keep", "Not this"]);
    for (const b of root.querySelectorAll<HTMLButtonElement>("button")) { expect(b.type).toBe("button"); expect(b.tabIndex).toBe(0); }
  });
});
