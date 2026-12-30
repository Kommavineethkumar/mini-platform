// @vitest-environment happy-dom
// Dashboard that writes itself in the Dashboard (dashWriter.ts, ui/WrittenForYou.tsx): ghost widgets with a because line and Why?,
// added only on Add and undoable; Not now remembered; a tile nobody presses offered for removal and put back by Undo; nothing at all
// while the lab is off, and no tally kept then.
import { afterEach, describe, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import type { DashWriteHint, DashWritePart } from "@mini/types";
import { Store, type Kv } from "../src/store";
import { DashWriter } from "../src/dashWriter";
import { App } from "../src/ui/App";
import { audience } from "../src/ui/Redacted";
import { DOC_KEY } from "../src/core/doc";
import { DW_KEY, NOT_NOW_DAYS, SEEN_DAYS, UNDO_MS, addId, dayLineId, dayOf, removeId, type DwLedger } from "../src/core/dashWrite";
import { SETUP_DISMISSED_KEY } from "../src/core/setup";
import type { HostApi } from "../src/client";
import type { Doc, WidgetDecl } from "../src/core/types";

const DAY = 86_400_000;
const must = <T,>(v: T | null | undefined, what: string): T => { if (v == null) throw new Error(`${what} is not there`); return v; };
const root = document.createElement("div");
document.body.append(root);
afterEach(() => { render(null, root); audience.value = {}; });

const decl = (appId: string, id: string, title: string, o: Partial<WidgetDecl> = {}): WidgetDecl => ({ appId, appName: must(appId.split(".").pop(), "app name").replace(/^./, (c) => c.toUpperCase()), id, title, action: `${id}.read`, sizes: ["s", "m"], defaultSize: "m", refreshSec: 60, placements: ["dashboard", "sidebar"], preview: { kind: "list", items: [{ title: "Standup" }, { title: "Review" }] }, ...o });
const SCHED = decl("dev.mini.schedule", "next", "Up next"), NOTES = decl("dev.mini.notes", "pinned", "Pinned notes");
const hint = (over: Partial<DashWriteHint> = {}): DashWriteHint => ({ app: SCHED.appId, appName: "Schedule", because: "You open Schedule most mornings", evidence: ["Opened yesterday at 9:04", "Opened Monday at 8:58", "4 opens on 4 days, noticed on this device"], signals: ["opens"], score: 40, ...over });

function host(): HostApi {
  return {
    async widgets() { return { decls: [SCHED, NOTES], source: "widgets" }; }, async actions() { return []; },
    async invokeRead() { return {}; }, async invokePerson() { return {}; },
    widgetRead: vi.fn(async () => ({ status: "ok", data: { kind: "list", items: [] }, updatedAt: 1 })) as never,
    async activity() { return []; }, async requests() { return { ok: true, requests: [] }; },
    async summary() { return { count: 0, apps: [], sessions: null, source: "actions" }; },
    appIconUrl: () => "", openView: vi.fn(), async askAgent() { return "intent"; }, toast: vi.fn(),
  };
}
const settle = async () => { for (let i = 0; i < 6; i++) await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); };
const btn = (label: string) => [...root.querySelectorAll("button")].find((b) => b.textContent?.trim() === label) as HTMLButtonElement | undefined;
const click = async (label: string) => { const b = btn(label); if (!b) throw new Error(`no button ${label}`); await act(async () => { b.click(); }); await settle(); };
const row = () => root.querySelector("[data-testid=dashwrite]");

async function mount(items: Doc["items"] = [], ledger?: DwLedger) {
  let t = new Date(2026, 11, 9, 10, 0).getTime();
  const m = new Map<string, unknown>([[DOC_KEY, { v: 1, items, customs: {}, edited: true, seeded: [] }], [SETUP_DISMISSED_KEY, true]]);
  if (ledger) m.set(DW_KEY, ledger);
  const kv: Kv & { m: Map<string, unknown> } = { m, async get(k: string) { return structuredClone(m.get(k) ?? null); }, async set(k: string, v: unknown) { m.set(k, structuredClone(v)); } };
  const s = new Store({ host: host(), kv, saveDelayMs: 0, now: () => t });
  await s.load();
  s.minute.value = t;
  const cleared = vi.fn();
  const w = new DashWriter(s, kv, { now: () => t, saveDelayMs: 0, clearShell: cleared });
  s.writer = w;
  await act(async () => { render(<App store={s} writer={w} />, root); });
  await settle();
  return { s, w, kv, cleared, advance: (ms: number) => { t += ms; s.minute.value = t; } };
}
const tiles = (s: Store) => must(s.doc.value, "dashboard doc").items.map((i) => (i.ref.t === "app" ? `${i.ref.app}/${i.ref.widget}` : i.ref.t === "builtin" ? i.ref.id : i.ref.t));

describe("Written for you", () => {
  it("shows nothing, and keeps no tally, while the lab is off", async () => {
    const { s, w, kv } = await mount([{ id: "c", ref: { t: "builtin", id: "clock" }, size: "s" }]);
    await act(async () => { w.fromShell({ on: false, hints: [hint()] }); });
    await settle();
    expect(row()).toBeNull();
    w.visible(); w.press("c");
    await settle();
    expect(kv.m.has(DW_KEY)).toBe(false);
    expect(tiles(s)).toEqual(["clock"]);
  });

  it("draws a ghost widget with its because line, and changes nothing until Add", async () => {
    const { s, w } = await mount([{ id: "c", ref: { t: "builtin", id: "clock" }, size: "s" }]);
    await act(async () => { w.fromShell({ on: true, hints: [hint()] }); });
    await settle();
    const ghost = root.querySelector(`[data-proposal="${addId(SCHED.appId, "next")}"]`);
    expect(ghost?.textContent).toContain("Add Up next?");
    expect(ghost?.textContent).toContain("Because You open Schedule most mornings");
    expect(ghost?.querySelector(".dw-pv")?.getAttribute("aria-hidden")).toBe("true");
    expect(ghost?.querySelector("figcaption")?.textContent).toBe("An example, not your own");
    expect([...must(ghost, "ghost widget").querySelectorAll("button")].map((b) => b.textContent?.trim())).toEqual(["Add", "Not now", "Why?"]);
    expect(tiles(s)).toEqual(["clock"]);
  });

  it("lists the evidence under Why?, and Forget clears the tally here and in the shell", async () => {
    const { w, kv, cleared } = await mount([{ id: "c", ref: { t: "builtin", id: "clock" }, size: "s" }]);
    await act(async () => { w.fromShell({ on: true, hints: [hint()] }); });
    await settle();
    await click("Why?");
    expect(btn("Why?")?.getAttribute("aria-expanded")).toBe("true");
    expect([...root.querySelectorAll(".dw-why li")].map((l) => l.textContent)).toEqual(hint().evidence);
    expect((kv.m.get(DW_KEY) as DwLedger).days).toEqual([dayOf(new Date(2026, 11, 9, 10).getTime())]);
    await click("Forget what it noticed");
    expect(cleared).toHaveBeenCalledTimes(1);
    expect((kv.m.get(DW_KEY) as DwLedger)).toMatchObject({ tiles: {}, days: [] });
  });

  it("adds on Add, offers Undo for ten minutes, and Undo takes it off and counts as Not now", async () => {
    const { s, w, advance } = await mount([{ id: "c", ref: { t: "builtin", id: "clock" }, size: "s" }]);
    await act(async () => { w.fromShell({ on: true, hints: [hint()] }); });
    await settle();
    await click("Add");
    expect(tiles(s)).toEqual(["clock", `${SCHED.appId}/next`]);
    expect(row()?.querySelector(".dw-undo")?.textContent).toContain("Added Up next from Schedule.");
    expect(root.querySelector(`[data-proposal="${addId(SCHED.appId, "next")}"]`)).toBeNull();
    await click("Undo");
    expect(tiles(s)).toEqual(["clock"]);
    expect(w.ledger.value.dismissed[addId(SCHED.appId, "next")]).toBe(1);
    expect(row()).toBeNull();
    // A later Add's Undo runs out after ten minutes.
    await act(async () => { w.fromShell({ on: true, hints: [hint({ app: NOTES.appId, appName: "Notes", because: "You open Notes most days" })] }); });
    await settle();
    await click("Add");
    expect(btn("Undo")).toBeDefined();
    await act(async () => { advance(UNDO_MS + 60_000); });
    await settle();
    expect(btn("Undo")).toBeUndefined();
  });

  it("remembers the first Not now and says the Dashboard will wait two weeks", async () => {
    const { w, kv } = await mount([]);
    await act(async () => { w.fromShell({ on: true, hints: [hint()] }); });
    await settle();
    await click("Not now");
    expect(row()).toBeNull();
    expect((kv.m.get(DW_KEY) as DwLedger).dismissed).toEqual({ [addId(SCHED.appId, "next")]: 1 });
    const message = "Not now. The Dashboard won't suggest Up next for two weeks.";
    expect(root.querySelector(".toast-pos")?.textContent).toContain(message);
    expect(root.querySelector('.sr[role="status"][aria-live="polite"]')?.textContent).toBe(message);
  });

  it("says the Dashboard won't suggest the widget again after its second Not now", async () => {
    const { s, w, kv, advance } = await mount([]);
    const id = addId(SCHED.appId, "next");
    await act(async () => { w.fromShell({ on: true, hints: [hint()] }); });
    await settle();
    await click("Not now");
    expect(row()).toBeNull();
    await act(async () => { advance(NOT_NOW_DAYS * DAY + 60_000); });
    await settle();
    expect(root.querySelector(`[data-proposal="${id}"]`)).not.toBeNull();

    await click("Not now");
    expect(row()).toBeNull();
    expect((kv.m.get(DW_KEY) as DwLedger).dismissed).toEqual({ [id]: 2 });
    expect(tiles(s)).toEqual([]);
    await act(async () => { advance(100 * DAY); });
    await settle();
    expect(row()).toBeNull();

    const message = "Not now. The Dashboard won't suggest Up next again.";
    expect(root.querySelector(".toast-pos")?.textContent).toContain(message);
    expect(root.querySelector('.sr[role="status"][aria-live="polite"]')?.textContent).toBe(message);
  });

  it("offers to remove a tile nobody pressed in weeks, and Undo puts it back where it was", async () => {
    const now = new Date(2026, 11, 9, 10, 0).getTime();
    const old = now - 30 * DAY;
    const items: Doc["items"] = [{ id: "c", ref: { t: "builtin", id: "clock" }, size: "s" }, { id: "p", ref: { t: "app", app: NOTES.appId, widget: "pinned" }, size: "m", title: "My pins" }, { id: "c2", ref: { t: "builtin", id: "links" }, size: "s" }];
    const ledger: DwLedger = { notNow: {}, dismissed: {}, tiles: { c: { since: old }, p: { since: old }, c2: { since: old } }, days: Array.from({ length: SEEN_DAYS }, (_, i) => dayOf(now - i * DAY)) };
    const { s, w } = await mount(items, ledger);
    await act(async () => { w.fromShell({ on: true, hints: [] }); });
    await settle();
    const ghost = root.querySelector(`[data-proposal="${removeId("p")}"]`);
    expect(ghost?.textContent).toContain("Remove My pins?");
    expect(ghost?.textContent).toMatch(/Not pressed in 4 weeks, on \d+ days you had the Dashboard open/);
    expect(tiles(s)).toEqual(["clock", `${NOTES.appId}/pinned`, "links"]);
    await click("Remove");
    expect(tiles(s)).toEqual(["clock", "links"]);
    await click("Undo");
    expect(tiles(s)).toEqual(["clock", `${NOTES.appId}/pinned`, "links"]);
    expect(must(must(s.doc.value, "dashboard doc").items[1], "second tile").title).toBe("My pins");
  });

  it("a press in a tile keeps it off the removal list", async () => {
    const now = new Date(2026, 11, 9, 10, 0).getTime();
    const items: Doc["items"] = [{ id: "p", ref: { t: "app", app: NOTES.appId, widget: "pinned" }, size: "m" }];
    const ledger: DwLedger = { notNow: {}, dismissed: {}, tiles: { p: { since: now - 30 * DAY } }, days: Array.from({ length: SEEN_DAYS }, (_, i) => dayOf(now - i * DAY)) };
    const { w } = await mount(items, ledger);
    await act(async () => { w.fromShell({ on: true, hints: [] }); });
    await settle();
    expect(root.querySelector(`[data-proposal="${removeId("p")}"]`)).not.toBeNull();
    const tile = root.querySelector('section.w[data-id="p"]') as HTMLElement;
    await act(async () => { tile.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true })); });
    await settle();
    expect(w.ledger.value.tiles.p?.press).toBe(now);
    expect(row()).toBeNull();
  });

  it("hides while Presenting or editing", async () => {
    const { s, w } = await mount([]);
    await act(async () => { w.fromShell({ on: true, hints: [hint()] }); });
    await settle();
    expect(row()).not.toBeNull();
    await act(async () => { audience.value = { presenting: true }; });
    expect(row()).toBeNull();
    await act(async () => { audience.value = {}; s.editing.value = true; });
    expect(row()).toBeNull();
  });
});

describe("toggle what you did this week", () => {
  const opens: DashWritePart = {
    signal: "opens", because: "You open Schedule most mornings", score: 40,
    partial: { one: "You opened Schedule on 1 day that still counts", many: "You opened Schedule on {n} days that still count" },
    lines: [{ id: "opens:s:1", text: "Opened yesterday at 9:04" }, { id: "opens:s:2", text: "Opened Monday at 8:58" }, { id: "opens:s:3", text: "Opened Sunday at 9:15" }],
  };
  const parted = () => hint({ evidence: opens.lines.map((l) => l.text), parts: [opens] });
  const switches = () => [...root.querySelectorAll<HTMLButtonElement>('.dw-lines [role="switch"]')];
  const sw = (name: string) => must(switches().find((b) => b.getAttribute("aria-label") === name), `switch ${name}`);
  const toggle = async (name: string) => { const b = sw(name); await act(async () => { b.click(); }); await settle(); };
  const because = () => root.querySelector(".dw-because")?.textContent;
  const status = () => root.querySelector("#dw-status");

  async function open() {
    const m = await mount([]);
    await act(async () => { m.w.fromShell({ on: true, hints: [parted()] }); });
    await settle();
    await click("Why?");
    return m;
  }

  it("lists each line as a real switch named by its words, in a group with a heading", async () => {
    await open();
    expect(switches().map((b) => [b.getAttribute("aria-label"), b.getAttribute("aria-checked"), b.tagName, b.type])).toEqual(
      opens.lines.map((l) => [l.text, "true", "BUTTON", "button"]));
    const list = must(root.querySelector(".dw-lines"), "list of lines");
    expect(document.getElementById(list.getAttribute("aria-labelledby") ?? "")?.textContent).toBe("What you did this week");
    expect(document.getElementById(list.getAttribute("aria-describedby") ?? "")?.textContent).toMatch(/worked out again from the lines left on/);
    // The words beside a switch are for the eye; the switch carries the name.
    expect(list.querySelector(".dw-line > span")?.getAttribute("aria-hidden")).toBe("true");
    expect(btn("Count everything again")).toBeUndefined();
  });

  it("switching a line off reworks the suggestion in place and the status line says what changed", async () => {
    const { s } = await open();
    expect(status()?.getAttribute("role")).toBe("status");
    await toggle("Opened Monday at 8:58");
    expect(sw("Opened Monday at 8:58").getAttribute("aria-checked")).toBe("false");
    expect(root.querySelector(".dw-line.off")?.textContent).toBe("Opened Monday at 8:58");
    expect(because()).toBe("Because You opened Schedule on 2 days that still count");
    expect(root.querySelector(".dw-because")?.classList.contains("dw-changed")).toBe(true);
    expect(status()?.textContent).toBe("Not counting “Opened Monday at 8:58”. Up next now rests on 2 lines. Now: You opened Schedule on 2 days that still count.");
    // Still open, still the same card: nothing was added, nothing moved.
    expect(btn("Why?")?.getAttribute("aria-expanded")).toBe("true");
    expect(tiles(s)).toEqual([]);
    await toggle("Opened Monday at 8:58");
    expect(because()).toBe("Because You open Schedule most mornings");
    expect(status()?.textContent).toBe("Counting “Opened Monday at 8:58” again. Up next now rests on 3 lines. Now: You open Schedule most mornings.");
  });

  it("works from the keyboard: each switch is a native button in the tab order, and keeps focus when pressed", async () => {
    await open();
    const b = sw("Opened yesterday at 9:04");
    // A native <button>: Tab reaches it, Space and Enter press it (the browser turns either key into this click).
    expect(b.hasAttribute("tabindex")).toBe(false);
    expect(b.disabled).toBe(false);
    b.focus();
    expect(document.activeElement).toBe(b);
    await act(async () => { b.click(); });
    await settle();
    expect(sw("Opened yesterday at 9:04").getAttribute("aria-checked")).toBe("false");
    expect(document.activeElement).toBe(sw("Opened yesterday at 9:04"));
  });

  it("remembers switched-off lines per line, on this device, across a reload", async () => {
    const { w, kv } = await open();
    await toggle("Opened Sunday at 9:15");
    expect(Object.keys((kv.m.get(DW_KEY) as DwLedger).off ?? {})).toEqual(["opens:s:3"]);
    // A new Dashboard reading the same tally keeps the line off.
    const ledger = structuredClone(kv.m.get(DW_KEY) as DwLedger);
    render(null, root);
    w.dispose();
    const again = await mount([], ledger);
    await act(async () => { again.w.fromShell({ on: true, hints: [parted()] }); });
    await settle();
    expect(because()).toBe("Because You opened Schedule on 2 days that still count");
    await click("Why?");
    expect(sw("Opened Sunday at 9:15").getAttribute("aria-checked")).toBe("false");
  });

  it("Count everything again switches every line back on", async () => {
    const { kv } = await open();
    await toggle("Opened yesterday at 9:04");
    await toggle("Opened Sunday at 9:15");
    await click("Count everything again");
    expect(switches().every((b) => b.getAttribute("aria-checked") === "true")).toBe(true);
    expect(because()).toBe("Because You open Schedule most mornings");
    expect((kv.m.get(DW_KEY) as DwLedger).off).toEqual({});
    expect(btn("Count everything again")).toBeUndefined();
  });

  it("switching off every line withdraws the suggestion, keeps focus in the row, and Count everything again brings it back", async () => {
    const { s } = await open();
    for (const l of opens.lines) await toggle(l.text);
    expect(root.querySelector(`[data-proposal="${addId(SCHED.appId, "next")}"]`)).toBeNull();
    expect(status()?.textContent).toBe("Not counting “Opened Sunday at 9:15”. Nothing behind Up next counts any more, so it is set aside. Count everything again brings it back.");
    expect(document.activeElement).toBe(status());
    expect(root.querySelector(".dw-aside")?.textContent).toContain("1 suggestion is set aside because of lines you switched off.");
    expect(tiles(s)).toEqual([]);
    await click("Count everything again");
    expect(root.querySelector(`[data-proposal="${addId(SCHED.appId, "next")}"]`)).not.toBeNull();
    expect(root.querySelector(".dw-aside")).toBeNull();
  });

  it("a removal offer counts only the days left on, and goes away below five", async () => {
    const now = new Date(2026, 11, 9, 10, 0).getTime();
    const items: Doc["items"] = [{ id: "p", ref: { t: "app", app: NOTES.appId, widget: "pinned" }, size: "m", title: "My pins" }];
    const dayList = Array.from({ length: SEEN_DAYS + 1 }, (_, i) => dayOf(now - i * DAY));
    const { w } = await mount(items, { notNow: {}, dismissed: {}, tiles: { p: { since: now - 30 * DAY } }, days: [...dayList].reverse() });
    await act(async () => { w.fromShell({ on: true, hints: [] }); });
    await settle();
    expect(root.querySelector(".dw-because")?.textContent).toContain(`on ${SEEN_DAYS + 1} days you had the Dashboard open`);
    await click("Why?");
    expect(switches()).toHaveLength(SEEN_DAYS + 1);
    expect(root.querySelector(".dw-lines")?.classList.contains("dw-days")).toBe(true);
    const first = must(switches()[0], "first day switch");
    await act(async () => { first.click(); });
    await settle();
    expect(w.ledger.value.off).toHaveProperty([dayLineId(must(dayList[0], "today"))]);
    expect(root.querySelector(".dw-because")?.textContent).toContain(`on ${SEEN_DAYS} days you had the Dashboard open`);
    const second = must(switches()[1], "second day switch");
    await act(async () => { second.click(); });
    await settle();
    expect(root.querySelector(`[data-proposal="${removeId("p")}"]`)).toBeNull();
    expect(status()?.textContent).toMatch(/My pins is no longer offered for removal: too few days you had the Dashboard open still count\.$/);
  });

  it("does nothing with the lab off, and Forget drops the switched-off lines with the tally", async () => {
    const { w, kv } = await open();
    await toggle("Opened yesterday at 9:04");
    await click("Forget what it noticed");
    expect((kv.m.get(DW_KEY) as DwLedger).off).toEqual({});
    await act(async () => { w.fromShell({ on: false, hints: [] }); });
    await settle();
    expect(row()).toBeNull();
    w.setLine({ kind: "add", id: "x", app: "a", widget: "w", decl: SCHED, because: "b", evidence: [], signals: [], lines: [{ id: "opens:s:1", text: "t", on: true }] }, "opens:s:1", false);
    await settle();
    expect((kv.m.get(DW_KEY) as DwLedger).off).toEqual({});
  });

});

describe("the bridge", () => {
  it("replays the last dashwrite message to a late listener, takes it only from the shell, and sends dashwrite.clear", async () => {
    const { createBridge } = await import("../src/bridge");
    let cb: (data: unknown, fromParent: boolean) => void = () => {};
    const posted: unknown[] = [];
    const b = createBridge({ parent: { postMessage: (m) => { posted.push(m); } }, listen: (f) => { cb = f; return () => {}; } });
    cb({ mini: 1, type: "dashwrite", on: true, hints: [hint()] }, false); // not from the shell: ignored
    const seen: unknown[] = [];
    b.onDashWrite((v) => seen.push(v));
    expect(seen).toEqual([]);
    cb({ mini: 1, type: "dashwrite", on: true, hints: [hint()] }, true);
    expect(seen).toEqual([{ on: true, hints: [hint()] }]);
    const late: unknown[] = [];
    b.onDashWrite((v) => late.push(v));
    expect(late).toEqual([{ on: true, hints: [hint()] }]);
    b.send("dashwrite.clear", {});
    expect(posted).toEqual([{ mini: 1, type: "dashwrite.clear" }]);
  });
});
