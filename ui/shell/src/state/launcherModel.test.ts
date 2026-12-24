import { describe, expect, it, vi } from "vitest";
import type { InstalledApp } from "@mini/types";
import type { ShellApp } from "../api/client";
import { DEFAULT_PIN_ROWS, MAX_PIN_ROWS, appItems, createLauncherState, groupApps, originOf, pinRows, pinSlots, pinnedApps, sidebarApps, togglePinned, touchRecent, insertPinned, movePinned, RECENT_KEPT, RECENT_SHOWN, type LauncherStorage } from "./launcherModel";

const app = (name: string, o: { scope?: InstalledApp["scope"]; required?: boolean; category?: string; description?: string; id?: string } = {}): InstalledApp => ({
  id: o.id ?? `dev.test.${name.toLowerCase().replace(/\W+/g, "-")}`, version: "1.0.0",
  manifest: { name, description: o.description, category: o.category, views: [{ id: "main" }], entry: { ui: "ui/index.html" } } as unknown as InstalledApp["manifest"],
  scope: o.scope ?? { kind: "user" }, enabled: true, required: !!o.required, source: "catalog", sha256: "", installedAt: 0, dir: "",
});
const many = (n: number) => Array.from({ length: n }, (_, i) => app(`App ${String(i + 1).padStart(2, "0")}`));
const ids = (xs: ShellApp[]) => xs.map((a) => a.manifest.name);

describe("how many apps the sidebar shows", () => {
  it("is one row of four by default, at any window height", () => {
    expect(DEFAULT_PIN_ROWS).toBe(1);
    for (const h of [0, 380, 600, 900, 2400]) expect(pinRows(h)).toBe(1);
    expect(pinSlots(600)).toBe(4);
    expect(pinSlots(900)).toBe(4);
  });
  it("gives more rows when asked, as far as the window height has room, one to four rows", () => {
    expect(pinRows(380, MAX_PIN_ROWS)).toBe(1);
    expect(pinRows(600, MAX_PIN_ROWS)).toBe(2);
    expect(pinRows(800, MAX_PIN_ROWS)).toBe(3);
    expect(pinRows(900, MAX_PIN_ROWS)).toBe(4);
    expect(pinRows(2400, 9)).toBe(4);
    expect(pinRows(0, MAX_PIN_ROWS)).toBe(1);
    expect(pinRows(900, 2)).toBe(2);
  });
});

describe("the launcher lists the apps the sidebar does not show", () => {
  it("before anything is pinned, the sidebar shows the first apps and the rest are counted for the launcher", () => {
    const apps = many(11);
    const s = sidebarApps(apps, null, 8);
    expect(s.shown).toHaveLength(8);
    expect(s.hidden).toHaveLength(3);
    expect(ids(s.hidden)).toEqual(["App 09", "App 10", "App 11"]);
  });

  it("a pinned app is shown and an unpinned one is only in the hidden list", () => {
    const apps = many(10);
    const s = sidebarApps(apps, [apps[9]!.id, apps[0]!.id], 8);
    expect(ids(s.shown)).toEqual(["App 10", "App 01"]);
    expect(s.hidden).toHaveLength(8);
    expect(ids(s.hidden)).not.toContain("App 10");
  });

  it("pins that do not fit move to the launcher but stay pinned", () => {
    const apps = many(6);
    const stored = apps.map((a) => a.id);
    const s = sidebarApps(apps, stored, 4);
    expect(s.pinned).toHaveLength(6);
    expect(s.shown).toHaveLength(4);
    expect(ids(s.hidden)).toEqual(["App 05", "App 06"]);
  });

  it("with no room at all every app is behind the launcher", () => {
    expect(sidebarApps(many(3), null, 0).hidden).toHaveLength(3);
  });

  it("ignores pinned ids of apps that were uninstalled or disabled, and duplicates", () => {
    const apps = many(3);
    expect(ids(pinnedApps(apps, ["gone", apps[1]!.id, apps[1]!.id], 8))).toEqual(["App 02"]);
  });

  it("a newly installed app is not pinned once the person has chosen, but the launcher lists it", () => {
    const before = many(4);
    const stored = before.map((a) => a.id);
    const after = [...before, app("Newcomer")];
    const s = sidebarApps(after, stored, 8);
    expect(ids(s.hidden)).toEqual(["Newcomer"]);
    expect(groupApps(after, { pinned: stored, recent: [] }).all.map((r) => r.app.manifest.name)).toContain("Newcomer");
  });
});

describe("pinning and unpinning", () => {
  it("toggles a pin in the stored list, keeping the order of the others", () => {
    expect(togglePinned(["a", "b"], "c")).toEqual(["a", "b", "c"]);
    expect(togglePinned(["a", "b", "c"], "b")).toEqual(["a", "c"]);
  });

  const memory = () => {
    const saved: string[][] = [];
    const st: LauncherStorage = { loadPinned: () => null, savePinned: (l) => { saved.push(l); }, loadRecent: () => [], saveRecent: vi.fn() };
    return { st, saved };
  };

  it("the first change starts from what the sidebar shows now and is saved", () => {
    const { st, saved } = memory();
    const state = createLauncherState(st);
    const apps = many(5);
    const defaults = sidebarApps(apps, state.pinned.value, 3).pinned.map((a) => a.id); // 3 slots: App 01..03
    expect(state.togglePin(apps[3]!.id, defaults)).toBe(true);
    expect(state.pinned.value).toEqual([apps[0]!.id, apps[1]!.id, apps[2]!.id, apps[3]!.id]);
    expect(saved).toEqual([state.pinned.value]);
    expect(sidebarApps(apps, state.pinned.value, 8).shown).toHaveLength(4);
  });

  it("unpinning moves an app out of the sidebar and into the launcher's count", () => {
    const { st } = memory();
    const state = createLauncherState(st);
    const apps = many(4);
    const current = apps.map((a) => a.id);
    expect(state.togglePin(apps[1]!.id, current)).toBe(false);
    const s = sidebarApps(apps, state.pinned.value, 8);
    expect(ids(s.shown)).toEqual(["App 01", "App 03", "App 04"]);
    expect(ids(s.hidden)).toEqual(["App 02"]);
  });

  it("an empty list is a choice too (nothing pinned), not a return to the defaults", () => {
    const { st } = memory();
    const state = createLauncherState(st);
    const apps = many(2);
    state.togglePin(apps[0]!.id, [apps[0]!.id]);
    expect(state.pinned.value).toEqual([]);
    expect(sidebarApps(apps, state.pinned.value, 8).shown).toHaveLength(0);
  });

  it("follows a change made elsewhere", () => {
    const state = createLauncherState({ loadPinned: () => ["x"], savePinned: () => {}, loadRecent: () => [], saveRecent: () => {} });
    expect(state.pinned.value).toEqual(["x"]);
    state.replacePinned(["y", "z"]);
    expect(state.pinned.value).toEqual(["y", "z"]);
  });
});

describe("groups", () => {
  const apps = [app("Browser"), app("Agent"), app("Notes", { scope: { kind: "org", id: "acme" } }), app("Terminal"), app("Editor", { required: true, scope: { kind: "workspace", id: "w" } })];

  it("Pinned in the person's order, Recent without the pinned ones (newest first), All apps A to Z", () => {
    const g = groupApps(apps, { pinned: [apps[3]!.id, apps[0]!.id], recent: [apps[0]!.id, apps[2]!.id, apps[1]!.id] });
    expect(g.pinned.map((r) => r.app.manifest.name)).toEqual(["Terminal", "Browser"]);
    expect(g.recent.map((r) => r.app.manifest.name)).toEqual(["Notes", "Agent"]);
    expect(g.all.map((r) => r.app.manifest.name)).toEqual(["Agent", "Browser", "Editor", "Notes", "Terminal"]);
    expect(g.results).toBeNull();
  });

  it("marks what is pinned", () => {
    const g = groupApps(apps, { pinned: [apps[0]!.id], recent: [] });
    expect(g.all.find((r) => r.app.manifest.name === "Browser")!.pinned).toBe(true);
    expect(g.all.find((r) => r.app.manifest.name === "Agent")!.pinned).toBe(false);
  });

  it("tells organisation apps from personal ones", () => {
    const g = groupApps(apps, { pinned: [], recent: [] });
    const by = (n: string) => g.all.find((r) => r.app.manifest.name === n)!;
    expect(by("Browser").origin).toBe("personal");
    expect(by("Notes").origin).toBe("org");
    expect(by("Editor").origin).toBe("org");
    expect(by("Editor").required).toBe(true);
    expect(originOf({ scope: { kind: "project", id: "p" } })).toBe("org");
    expect(originOf({ scope: { kind: "user" } })).toBe("personal");
  });

  it("keeps Recent short and ignores ids that are gone", () => {
    const g = groupApps(many(20), { pinned: [], recent: ["gone", ...many(20).map((a) => a.id)] });
    expect(g.recent).toHaveLength(RECENT_SHOWN);
  });

  it("a search is one fuzzy list, best match first, over every app", () => {
    const g = groupApps(many(12).concat(apps), { pinned: [], recent: [], query: "term" });
    expect(g.results!.map((r) => r.app.manifest.name)).toEqual(["Terminal"]);
    expect(g.pinned).toEqual([]);
    const fuzzy = groupApps(apps, { pinned: [], recent: [], query: "tmnl" });
    expect(fuzzy.results!.map((r) => r.app.manifest.name)).toEqual(["Terminal"]);
  });

  it("finds an app by what it says it is, or by where it came from", () => {
    const withDesc = [app("Quill", { description: "Write documents" }), app("Notes", { scope: { kind: "org", id: "acme" } })];
    expect(groupApps(withDesc, { pinned: [], recent: [], query: "documents" }).results!.map((r) => r.app.manifest.name)).toEqual(["Quill"]);
    expect(groupApps(withDesc, { pinned: [], recent: [], query: "organisation" }).results!.map((r) => r.app.manifest.name)).toEqual(["Notes"]);
  });

  it("says nothing matches rather than listing everything", () => {
    expect(groupApps(apps, { pinned: [], recent: [], query: "zzzz" }).results).toEqual([]);
  });

  it("the palette's \"Open app…\" ranks with the same items", () => {
    const items = appItems(apps);
    expect(items.map((i) => i.kind)).toEqual(Array(apps.length).fill("app"));
    expect(items[0]!.data).toEqual({ appId: apps[0]!.id });
  });
});

describe("one entry per app, with every install as a badge", () => {
  const notes = app("Notes", { scope: { kind: "org", id: "acme" } });
  const installs = new Map([[notes.id, [
    { scope: { kind: "org" as const, id: "acme" }, label: "Organisation Acme", enabled: true, required: true, active: true },
    { scope: { kind: "user" as const }, label: "Personal", enabled: true, required: false, active: false },
  ]]]);

  it("shows the install that runs first, then the others, from the host's installs", () => {
    const g = groupApps([notes], { pinned: [], recent: [], installs });
    const r = g.all[0]!;
    expect(r.badges.map((b) => b.label)).toEqual(["Organisation Acme", "Personal"]);
    expect(r.badges.map((b) => b.active)).toEqual([true, false]);
    expect(r.origin).toBe("org");
    expect(r.required).toBe(true);
  });

  it("leaves out switched-off installs, and falls back to the app's own scope without installs", () => {
    const off = new Map([[notes.id, [
      { scope: { kind: "user" as const }, label: "Personal", enabled: true, required: false, active: true },
      { scope: { kind: "org" as const, id: "acme" }, label: "Organisation Acme", enabled: false, required: true, active: false },
    ]]]);
    const r = groupApps([notes], { pinned: [], recent: [], installs: off }).all[0]!;
    expect(r.badges.map((b) => b.label)).toEqual(["Personal"]);
    expect(r.required).toBe(false);
    expect(groupApps([notes], { pinned: [], recent: [] }).all[0]!.badges.map((b) => b.label)).toEqual(["Organisation"]);
  });

  it("a search finds an app by the organisation it came from", () => {
    const other = app("Terminal");
    expect(groupApps([notes, other], { pinned: [], recent: [], query: "acme", installs }).results!.map((r) => r.app.manifest.name)).toEqual(["Notes"]);
  });
});

describe("recents", () => {
  it("newest first, once each, bounded", () => {
    expect(touchRecent(["a", "b", "c"], "b")).toEqual(["b", "a", "c"]);
    const long = Array.from({ length: RECENT_KEPT }, (_, i) => `x${i}`);
    const next = touchRecent(long, "new");
    expect(next).toHaveLength(RECENT_KEPT);
    expect(next[0]).toBe("new");
  });

  it("opening an app records it, and the same app twice in a row writes nothing", () => {
    const save = vi.fn();
    const state = createLauncherState({ loadPinned: () => null, savePinned: () => {}, loadRecent: () => ["a"], saveRecent: save });
    state.touch("b");
    state.touch("b");
    expect(state.recent.value).toEqual(["b", "a"]);
    expect(save).toHaveBeenCalledTimes(1);
  });
});

describe("opening and closing", () => {
  it("show, hide and toggle", () => {
    const state = createLauncherState({ loadPinned: () => null, savePinned: () => {}, loadRecent: () => [], saveRecent: () => {} });
    expect(state.open.value).toBe(false);
    state.show(); expect(state.open.value).toBe(true);
    state.toggle(); expect(state.open.value).toBe(false);
    state.toggle(); state.hide(); expect(state.open.value).toBe(false);
  });
});

describe("reordering pins", () => {
  const order = ["a", "b", "c", "d"];
  it("moves a pin forwards and backwards", () => {
    expect(movePinned(order, "a", 2)).toEqual(["b", "c", "a", "d"]);
    expect(movePinned(order, "d", 0)).toEqual(["d", "a", "b", "c"]);
    expect(movePinned(order, "b", 3)).toEqual(["a", "c", "d", "b"]);
    expect(order).toEqual(["a", "b", "c", "d"]);
  });
  it("clamps an index out of range", () => {
    expect(movePinned(order, "b", 99)).toEqual(["a", "c", "d", "b"]);
    expect(movePinned(order, "c", -5)).toEqual(["c", "a", "b", "d"]);
  });
  it("returns the same array for an unknown id or the same place", () => {
    expect(movePinned(order, "zz", 1)).toBe(order);
    expect(movePinned(order, "b", 1)).toBe(order);
    expect(movePinned(order, "d", 99)).toBe(order);
  });
  it("pins an unpinned app at a position", () => {
    expect(insertPinned(order, "x", 1)).toEqual(["a", "x", "b", "c", "d"]);
    expect(insertPinned(order, "x", 99)).toEqual(["a", "b", "c", "d", "x"]);
    expect(insertPinned(order, "x", -1)).toEqual(["x", "a", "b", "c", "d"]);
    expect(insertPinned(order, "c", 0)).toEqual(["c", "a", "b", "d"]);
  });
  it("reorderPin saves once, and not at all when nothing moved", () => {
    const save = vi.fn();
    const state = createLauncherState({ loadPinned: () => null, savePinned: save, loadRecent: () => [], saveRecent: () => {} });
    expect(state.reorderPin("a", 2, order)).toEqual(["b", "c", "a", "d"]);
    expect(state.pinned.value).toEqual(["b", "c", "a", "d"]);
    expect(save).toHaveBeenCalledTimes(1);
    expect(save).toHaveBeenCalledWith(["b", "c", "a", "d"]);
    state.reorderPin("a", 2, state.pinned.value!);
    state.reorderPin("zz", 0, state.pinned.value!); // not pinned: pinned at the front
    expect(save).toHaveBeenCalledTimes(2);
    expect(state.pinned.value).toEqual(["zz", "b", "c", "a", "d"]);
  });
});

describe("the launcher's number keys (flow LIB-17)", () => {
  it("numbers the first nine apps in the order drawn, once each", async () => {
    const { numberedTiles } = await import("./launcherModel");
    const apps = many(12);
    const idAt = (i: number) => apps[i]?.id ?? "";
    const first = idAt(0), second = idAt(1), sixth = idAt(5);
    const g = groupApps(apps, { pinned: [sixth], recent: [second, sixth] });
    const n = numberedTiles(g);
    expect(n).toHaveLength(9);
    expect(n.slice(0, 3).map((t) => [t.group, t.appId, t.digit])).toEqual([["pinned", sixth, 1], ["recent", second, 2], ["all", first, 3]]);
    expect(new Set(n.map((t) => t.appId)).size).toBe(9);
    expect(n.map((t) => t.digit)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9]);
  });
  it("numbers the search results alone while searching, and fewer apps get fewer numbers", async () => {
    const { numberedTiles } = await import("./launcherModel");
    const apps = many(3);
    const g = groupApps(apps, { pinned: [], recent: [], query: "App 02" });
    expect(numberedTiles(g).map((t) => [t.group, t.appId])).toEqual([["results", apps[1]?.id]]);
    expect(numberedTiles(groupApps(apps, { pinned: [], recent: [] }))).toHaveLength(3);
  });
  it("reads the digit by key code, top row or keypad, 1 to 9 only", async () => {
    const { tileDigit } = await import("./launcherModel");
    expect(tileDigit("Digit1")).toBe(1);
    expect(tileDigit("Numpad9")).toBe(9);
    expect(tileDigit("Digit0")).toBeNull();
    expect(tileDigit("KeyA")).toBeNull();
  });
});

describe("before anything is pinned", () => {
  it("leads with what most people open, then the usual order", () => {
    const all = ["browser", "agent", "terminal", "editor", "notes", "files"].map((n) => ({ id: `dev.mini.${n}`, manifest: { name: n } }) as never);
    const names = (n: number) => pinnedApps(all, null, n).map((a) => a.manifest.name);
    expect(names(4)).toEqual(["browser", "agent", "notes", "files"]);
    expect(names(6)).toEqual(["browser", "agent", "notes", "files", "terminal", "editor"]);
  });
});
