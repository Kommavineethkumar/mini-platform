import { describe, expect, it } from "vitest";
import { redactWidgetOutput, type CatalogEntry, type InstalledApp, type WidgetData, type WidgetInfo } from "@mini/types";
import {
  addSidebarWidget, buttonAllowed, filterGallery, galleryWidgets, instanceKey, moveSidebarWidget, parseSidebarWidgets, prerequisite, removeSidebarWidget, SIDEBAR_WIDGETS_MAX,
  addTopbarWidget, oldWords, parseTopbarWidgets, setSidebarWidgetStyle, statusLine, targetsFor, teamLayoutRef, TOPBAR_WIDGETS_MAX, topbarChip, widgetsOfApp,
  ISLANDS_PREVIEW, ISLANDS_TITLE, RIVER_WIDGET_KEY, withLabPreviews,
} from "./widgetsModel";

const gw = (o: Partial<ReturnType<typeof galleryWidgets>[number]> = {}) => ({ key: "a/w", appId: "a", appName: "A", widget: "w", title: "W", description: "", sizes: ["m"], defaultSize: "m", placements: ["dashboard"], availability: "installed", needsInput: false, ...o }) as ReturnType<typeof galleryWidgets>[number];
const info = (o: Partial<WidgetInfo>): WidgetInfo => ({ key: "a/w", appId: "a", appName: "A", icon: "", description: "", id: "w", title: "W", action: "x", sizes: ["m"], defaultSize: "m", refreshSec: 60, input: undefined, placements: ["dashboard"], ...o }) as WidgetInfo;
const off = { id: "off", enabled: false, manifest: { name: "Off app", widgets: [{ id: "z", title: "Zed", action: "z.read" }] } } as unknown as InstalledApp;
const cat = { packageId: "c", name: "Catalogued", installed: false, widgets: [{ id: "n", title: "Now", description: "", sizes: ["s"], defaultSize: "s", placements: ["sidebar"], preview: { kind: "metric", value: "1" } }] } as unknown as CatalogEntry;

describe("gallery", () => {
  const all = galleryWidgets([off], [info({ key: "b/x", appId: "b", appName: "B", id: "x", title: "X" }), info({})], [cat, { ...cat, packageId: "b", installed: true } as CatalogEntry]);
  it("merges installed, switched-off and catalogue-only widgets, sorted", () => {
    expect(all.map((w) => `${w.appName}/${w.title}/${w.availability}`)).toEqual(["A/W/installed", "B/X/installed", "Catalogued/Now/catalog", "Off app/Zed/disabled"]);
  });
  it("keeps the preview of a catalogue-only widget and does not list an installed app's catalogue entry twice", () => {
    expect(all.find((w) => w.key === "c/n")?.preview).toEqual({ kind: "metric", value: "1" });
    expect(all.filter((w) => w.appId === "b")).toHaveLength(1);
  });
  it("filters by app, text and placement", () => {
    expect(widgetsOfApp(all, "c")).toHaveLength(1);
    expect(filterGallery(all, "zed").map((w) => w.title)).toEqual(["Zed"]);
    expect(filterGallery(all, "", "sidebar").map((w) => w.title)).toEqual(["Now"]);
  });
});

describe("a lab that changes what a widget shows", () => {
  const upNext: WidgetData = { kind: "timeline", title: "Up next", items: [{ title: "Design review", subtitle: "Review" }] };
  const schedule = gw({ key: RIVER_WIDGET_KEY, appId: "dev.mini.schedule", widget: "next", title: "Up next", preview: upNext });
  const other = gw({ preview: { kind: "metric", value: "1" } });

  it("previews Schedule's Up next as the next two islands while the River lab is on, as the widget itself then shows", () => {
    const [s, o] = withLabPreviews([schedule, other], { river: true });
    expect(s).toMatchObject({ key: RIVER_WIDGET_KEY, title: "Up next", previewTitle: ISLANDS_TITLE, preview: ISLANDS_PREVIEW });
    expect(ISLANDS_PREVIEW.title).toBe("Next two events");
    // The words name no event: the rows carry the titles, and the private row stays marked private.
    expect(ISLANDS_PREVIEW.items?.map((i) => i.subtitle)).toEqual(["45 minutes free before the next event", "30 minutes free between them"]);
    expect(ISLANDS_PREVIEW.items?.map((i) => i.private)).toEqual([false, true]);
    expect(o).toBe(other);
  });

  it("leaves every card as declared while the lab is off, and a Library card that is not installed either way", () => {
    expect(withLabPreviews([schedule, other], { river: false })).toEqual([schedule, other]);
    const notInstalled = { ...schedule, availability: "catalog" as const };
    expect(withLabPreviews([notInstalled], { river: true })[0]).toBe(notInstalled);
    expect(withLabPreviews([{ ...schedule, availability: "disabled" }], { river: true })[0]?.previewTitle).toBe(ISLANDS_TITLE);
  });
});

describe("where a widget can go", () => {
  const o = { teamLayout: false, canEditTeam: false };
  it("leaves out a place the widget does not list", () => {
    expect(targetsFor(gw({ placements: ["dashboard"] }), o)).toEqual([{ target: "dashboard", label: "Add to Dashboard", enabled: true }]);
    expect(targetsFor(gw({ placements: ["sidebar"] }), { teamLayout: true, canEditTeam: true }).map((x) => x.target)).toEqual(["sidebar"]);
  });
  it("offers the team layout only to an administrator in an organisation", () => {
    expect(targetsFor(gw({ placements: ["sidebar", "dashboard"] }), o).map((x) => x.target)).toEqual(["sidebar", "dashboard"]);
    expect(targetsFor(gw({ placements: ["sidebar", "dashboard"] }), { teamLayout: true, canEditTeam: false }).map((x) => x.target)).toEqual(["sidebar", "dashboard"]);
    expect(targetsFor(gw({ placements: ["sidebar", "dashboard"] }), { teamLayout: true, canEditTeam: true }).map((x) => x.target)).toEqual(["sidebar", "dashboard", "team"]);
  });
  it("keeps a widget that needs settings out of the sidebar", () => {
    expect(targetsFor(gw({ placements: ["sidebar", "dashboard"], needsInput: true }), o).map((x) => x.target)).toEqual(["dashboard"]);
  });
  it("says what must happen first", () => {
    expect(prerequisite(gw())).toEqual({ kind: "none" });
    expect(prerequisite(gw({ availability: "catalog", appName: "Weather" }))).toEqual({ kind: "install", label: "Adding this also installs Weather." });
    expect(prerequisite(gw({ availability: "disabled", appName: "Weather" }))).toMatchObject({ kind: "enable" });
    expect(teamLayoutRef("a", "w")).toBe("app:a:w");
  });
});

describe("sidebar list", () => {
  it("adds once, removes, moves inside the list and caps its length", () => {
    let l = addSidebarWidget([], { app: "a", widget: "w" });
    l = addSidebarWidget(l, { app: "a", widget: "w" });
    expect(l).toHaveLength(1);
    l = addSidebarWidget(l, { app: "b", widget: "x" });
    const [first, second] = l;
    expect(moveSidebarWidget(l, second!.id, -1).map((x) => x.id)).toEqual([second!.id, first!.id]);
    expect(moveSidebarWidget(l, first!.id, -1)).toBe(l);
    expect(removeSidebarWidget(l, first!.id).map((x) => x.app)).toEqual(["b"]);
    let full = l;
    for (let i = 0; i < 10; i++) full = addSidebarWidget(full, { app: "c", widget: `w${i}` });
    expect(full).toHaveLength(SIDEBAR_WIDGETS_MAX);
  });
  it("reads a setting leniently", () => {
    expect(parseSidebarWidgets({ items: [{ app: "a", widget: "w", size: "m" }, { app: 1 }, null, { app: "a", widget: "w", id: "bad id!" }] }).map((x) => [x.app, x.widget, x.size])).toEqual([["a", "w", "m"], ["a", "w", undefined]]);
    expect(parseSidebarWidgets(null)).toEqual([]);
  });
  it("names an instance by its settings, whatever their key order", () => {
    expect(instanceKey("a", "w", { b: 1, a: 2 })).toBe(instanceKey("a", "w", { a: 2, b: 1 }));
    expect(instanceKey("a", "w")).toBe(instanceKey("a", "w", {}));
  });
});

describe("states", () => {
  const now = 1_000_000_000;
  it("stale says how old, paused says why with Resume, an app that is off says so", () => {
    expect(statusLine({ status: "stale", updatedAt: now - 14 * 60_000, throttled: false }, now)?.text).toBe("Updated 14 min ago");
    expect(statusLine({ status: "paused", updatedAt: null, throttled: true, reason: "Paused: used too much" }, now)).toMatchObject({ text: "Paused: used too much", action: "resume", actionLabel: "Resume" });
    expect(statusLine({ status: "off", updatedAt: null, throttled: false, reason: "disabled" }, now, "Notes")?.text).toBe("Notes is off.");
    expect(statusLine({ status: "off", updatedAt: null, throttled: false, reason: "not_installed" }, now, "Notes")).toMatchObject({ action: "install" });
    expect(statusLine({ status: "error", updatedAt: null, throttled: false, error: "timed out" }, now)).toMatchObject({ text: "Could not refresh", action: "retry" });
    expect(statusLine({ status: "ok", updatedAt: now, throttled: false }, now)).toBeNull();
  });
  it("one that could not be read says what went wrong in words a person reads, and how old what it shows is", () => {
    const at = now - 14 * 60_000, line = (error: string | undefined, updatedAt: number | null = at) => statusLine({ status: "error", updatedAt, throttled: false, error }, now);
    expect(line("The parcel service did not answer.")).toMatchObject({ tone: "warn", text: "Could not refresh: The parcel service did not answer. Updated 14 min ago.", brief: "14 min ago" });
    for (const raw of ["Cannot read properties of undefined (reading 'rows')", "TypeError: x is not a function.", "timed out", "Unexpected token < in JSON at position 0", undefined])
      expect(line(raw)?.text).toBe("Could not refresh. Updated 14 min ago.");
    expect(line("Could not reach the portal: error sending request for url (https://x.example/): dns error")?.text).toBe("Could not reach the portal. Updated 14 min ago.");
    expect(line("Sign in again: your session is missing or expired.")).toMatchObject({ text: "You are signed out. Updated 14 min ago.", brief: "signed out", action: "signin", actionLabel: "Sign in" });
    expect(line("boom", null)).toMatchObject({ text: "Could not refresh", brief: "not refreshed" });
    expect(statusLine({ status: "paused", updatedAt: at, throttled: true, reason: "Paused: used too much" }, now)).toMatchObject({ text: "Paused: used too much. Updated 14 min ago.", brief: "paused" });
  });
  it("a place with one short line says how old a widget's words are, while they are not of now", () => {
    expect(oldWords({ status: "error", updatedAt: now - 3 * 3_600_000 }, now)).toBe("3 h ago");
    expect(oldWords({ status: "stale", updatedAt: now - 14 * 60_000 }, now)).toBe("14 min ago");
    expect([oldWords({ status: "ok", updatedAt: now - 3_600_000 }, now), oldWords({ status: "error", updatedAt: null }, now), oldWords({ status: "error", updatedAt: now - 5000 }, now), oldWords(undefined, now)]).toEqual(["", "", "", ""]);
  });
  it("lets a widget button call only an action its own app declares", () => {
    const a = { manifest: { actions: [{ id: "notes.open" }] } } as unknown as InstalledApp;
    expect(buttonAllowed(a, "notes.open")).toBe(true);
    expect(buttonAllowed(a, "notes.delete")).toBe(false);
    expect(buttonAllowed(undefined, "notes.open")).toBe(false);
  });
});

describe("top-bar widgets", () => {
  const top = (o = {}) => gw({ placements: ["topbar", "dashboard"], ...o });
  it("offers Add to top bar only to a widget that declares the placement", () => {
    const o = { teamLayout: false, canEditTeam: false };
    expect(targetsFor(gw(), o).map((t) => t.target)).toEqual(["dashboard"]);
    expect(targetsFor(top(), o).map((t) => t.target)).toEqual(["topbar", "dashboard"]);
    expect(targetsFor(top(), o)[0]).toMatchObject({ label: "Add to top bar", enabled: true });
    // The menu bar is offered the same way: only to a widget that declares it.
    const mb = () => gw({ placements: ["dashboard", "menubar"] });
    expect(targetsFor(mb(), o).map((t) => t.target)).toEqual(["menubar", "dashboard"]);
    expect(targetsFor(mb(), o)[0]).toMatchObject({ label: "Add to menu bar", enabled: true });
    expect(targetsFor(mb(), { ...o, alreadyInMenubar: true })[0]).toMatchObject({ enabled: false, why: "Already in the menu bar." });
    expect(targetsFor(mb(), { ...o, menubarFull: true })[0]!.why).toBe("The menu bar holds at most 4 widgets.");
    expect(targetsFor(gw({ placements: ["menubar"], needsInput: true }), o)[0]).toMatchObject({ target: "menubar", enabled: false });
    expect(targetsFor(gw({ placements: ["menubar"] }), o).map((t) => t.target)).toEqual(["menubar"]);
  });
  it("disables it when already there or when the band is full, and says why", () => {
    const o = { teamLayout: false, canEditTeam: false };
    expect(targetsFor(top(), { ...o, alreadyInTopbar: true })[0]).toMatchObject({ enabled: false, why: "Already in the top bar." });
    expect(targetsFor(top(), { ...o, topbarFull: true })[0]!.why).toContain(`at most ${TOPBAR_WIDGETS_MAX}`);
  });
  it("keeps at most three, once each, and reads the setting leniently", () => {
    let l = parseTopbarWidgets(null);
    for (const w of ["a", "b", "c", "d"]) l = addTopbarWidget(l, { app: "x", widget: w });
    expect(l.map((x) => x.widget)).toEqual(["a", "b", "c"]);
    expect(addTopbarWidget(l, { app: "x", widget: "a" })).toBe(l);
    expect(parseTopbarWidgets({ items: [{ app: "x", widget: "a", size: "m" }, { nope: 1 }] })).toEqual([expect.not.objectContaining({ size: "m" })]);
  });
  it("draws a chip only from a glance, whoever looks, and nothing when hidden", () => {
    const data = { kind: "list", title: "Tasks", items: [{ title: "Pay rent" }], glance: { text: "3 tasks due today and more words", icon: "check", tint: "warn" } };
    for (const ctx of [{}, { presenting: true }, { locked: true }, { locked: true, widgetsWhenLocked: "show" as const }]) {
      const c = topbarChip(redactWidgetOutput(data, "private", { ...ctx, surface: "topbar" }), "Tasks");
      expect(c).toMatchObject({ icon: "check", tint: "warn" });
      expect(Array.from(c!.text!).length).toBeLessThanOrEqual(24);
      expect(JSON.stringify(c)).not.toContain("Pay rent");
    }
    expect(topbarChip(redactWidgetOutput(data, "private", { surface: "topbar", locked: true, widgetsWhenLocked: "hide" }), "Tasks")).toBeNull();
    expect(topbarChip(redactWidgetOutput(data, "public", { surface: "topbar", presenting: true, policy: { presenting: "hidden" } }), "Tasks")).toBeNull();
  });
  it("falls back to the widget's own icon and title when it sent no glance", () => {
    expect(topbarChip(redactWidgetOutput({ kind: "metric", value: "9" }, "private", { surface: "topbar" }), "Counter", "box")).toEqual({ icon: "box", text: undefined, tint: undefined, label: "Counter" });
  });
});

describe("sidebar widget styles (widget themes)", () => {
  const base = () => [{ id: "a", app: "x", widget: "w" }, { id: "b", app: "x", widget: "v" }];
  it("sets, merges, clears and normalizes, keeping order, length and the other widgets", () => {
    const l0 = base();
    const l1 = setSidebarWidgetStyle(l0, "a", { mode: "dark", tint: "warn" });
    expect(l1.map((x) => x.id)).toEqual(["a", "b"]);
    expect(l1[0]!.style).toEqual({ preset: "glass", mode: "dark", tint: "warn", split: true });
    expect(l1[1]).toBe(l0[1]);
    const l2 = setSidebarWidgetStyle(l1, "a", { tint: null, split: false });
    expect(l2[0]!.style).toEqual({ preset: "glass", mode: "dark", split: false });
    const l3 = setSidebarWidgetStyle(l2, "a", null);
    expect("style" in l3[0]!).toBe(false);
  });
  it("a bad patch becomes the default, an unknown id or a no-op returns the same list", () => {
    const l0 = base();
    expect(setSidebarWidgetStyle(l0, "a", { mode: "neon", preset: "x", tint: "pink" })[0]!.style).toBeUndefined();
    expect(setSidebarWidgetStyle(l0, "zzz", { mode: "dark" })).toBe(l0);
    expect(setSidebarWidgetStyle(l0, "a", {})).toBe(l0);
    expect(setSidebarWidgetStyle(l0, "a", null)).toBe(l0);
    const l1 = setSidebarWidgetStyle(l0, "a", { mode: "light" });
    expect(setSidebarWidgetStyle(l1, "a", { mode: "light" })).toBe(l1);
  });
  it("an old list loads unchanged; a stored style is normalized and a garbage one dropped", () => {
    const old = { items: [{ id: "a", app: "x", widget: "w", size: "m" }] };
    expect(parseSidebarWidgets(old)).toEqual([{ id: "a", app: "x", widget: "w", size: "m" }]);
    const got = parseSidebarWidgets({ items: [
      { id: "a", app: "x", widget: "w", style: { mode: "dark", preset: "neon", evil: 1 } },
      { id: "b", app: "x", widget: "w2", style: "dark" },
      { id: "c", app: "x", widget: "w3", style: [1] },
      { id: "d", app: "x", widget: "w4", style: { mode: "bogus" } },
    ] });
    expect(got[0]!.style).toEqual({ preset: "glass", mode: "dark", split: true });
    for (const i of [1, 2, 3]) expect("style" in got[i]!).toBe(false);
  });
  it("keeps the max-six rule when adding with a style", () => {
    let l: ReturnType<typeof parseSidebarWidgets> = [];
    for (let i = 0; i < 9; i++) l = addSidebarWidget(l, { app: "x", widget: `w${i}`, style: { mode: "dark" } });
    expect(l).toHaveLength(SIDEBAR_WIDGETS_MAX);
    expect(l.every((w) => w.style?.mode === "dark")).toBe(true);
    expect(addSidebarWidget([], { app: "x", widget: "w", style: { mode: "zzz" } })[0]!.style).toBeUndefined();
    // setting a style on a full list never adds or drops one
    expect(setSidebarWidgetStyle(l, l[0]!.id, { mode: "light" })).toHaveLength(SIDEBAR_WIDGETS_MAX);
  });
  it("the top bar never keeps a style: a chip is always auto", () => {
    const got = parseTopbarWidgets({ items: [{ id: "a", app: "x", widget: "w", style: { mode: "dark" } }] });
    expect("style" in got[0]!).toBe(false);
  });
});
