// The native App menu the shell sends the desktop app (`menu.app`). The desktop app refuses the whole menu when one
// item's id breaks its rule (crates/mini-desktop/src/ipc.rs `is_menu_item_id`), so every id the shell builds must pass it.
import { describe, expect, it, vi } from "vitest";

vi.mock("../api/client", () => ({ api: {} }));
vi.mock("./store", () => ({}));
vi.mock("./launcher", () => ({ launcherOpen: { value: false } }));
vi.mock("./desktopBridge", () => ({ syncNativeAppMenu: vi.fn() }));
vi.mock("../frame/appCommand", () => ({ notifyView: vi.fn() }));

import { buildNativeAppMenu } from "./nativeAppMenu";
import type { ActionInfo } from "@mini/types";
import type { ShellApp } from "../api/client";
import type { ViewItem } from "./layout";

/** The desktop app's rule, as `is_menu_item_id` writes it. */
const DESKTOP_MENU_ID = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,159}$/;

const view = (appId: string) => ({ id: "v1", appId, viewId: "main", slot: "pane" }) as unknown as ViewItem;
const app = (id: string, name: string) => ({ id, enabled: true, manifest: { name } }) as unknown as ShellApp;
const action = (appId: string, id: string, title: string) => ({ id, title, appId, appName: "N", sideEffect: "none", handler: "worker" }) as unknown as ActionInfo;

describe("native App menu ids", () => {
  it("an app with actions gets ids the desktop app takes, its actions named action:<id>", () => {
    const acts = [action("dev.mini.notes", "notes.note.create.v1", "New note"), action("dev.mini.notes", "notes.note.find.v1", "Find note")];
    const { items } = buildNativeAppMenu(view("dev.mini.notes"), app("dev.mini.notes", "Notes"), acts);
    const ids = items.flatMap((i) => ("id" in i && i.id ? [i.id] : []));
    expect(ids).toContain("action:notes.note.create.v1");
    for (const id of ids) expect(id, id).toMatch(DESKTOP_MENU_ID);
  });

  it("the Browser's too", () => {
    const { items } = buildNativeAppMenu(view("dev.mini.browser"), app("dev.mini.browser", "Browser"), []);
    for (const i of items) if ("id" in i && i.id) expect(i.id, i.id).toMatch(DESKTOP_MENU_ID);
  });
});

describe("with no app focused", () => {
  // File already holds Command Palette… and All Apps…, and the Mini menu holds Settings…: a second "Mini" menu would only
  // repeat ⌘K and ⌘,. The desktop app hides the app menu when it gets no items (macos.rs `update_app_menu`).
  it("sends no items, so the desktop app hides the app menu", () => {
    expect(buildNativeAppMenu(null, undefined, []).items).toEqual([]);
    expect(buildNativeAppMenu(view("core"), app("core", "Mini"), [action("core", "core.x", "X")]).items).toEqual([]);
    expect(buildNativeAppMenu(view("dev.mini.notes"), undefined, []).items).toEqual([]);
  });
});

describe("actions that need input", () => {
  it("end in an ellipsis, since they open the palette to ask; the id stays bare", () => {
    const ask = { ...action("dev.mini.notes", "notes.note.find.v1", "Find note"), input: { required: ["text"] } } as ActionInfo;
    const { items } = buildNativeAppMenu(view("dev.mini.notes"), app("dev.mini.notes", "Notes"), [action("dev.mini.notes", "notes.note.create.v1", "New note"), ask]);
    expect(items.slice(0, 2)).toEqual([{ id: "action:notes.note.create.v1", label: "New note" }, { id: "action:notes.note.find.v1", label: "Find note…" }]);
  });
});

describe("the Browser's App menu", () => {
  it("keeps the full Browser menu within the native IPC budget, including separators", () => {
    const id = "dev.mini.browser";
    const actions = Array.from({ length: 12 }, (_, n) => action(id, `a${n}`, `Action ${n}`));
    const { items } = buildNativeAppMenu(view(id), app(id, "Browser"), actions);
    expect(items).toHaveLength(32);
    expect(items).toContainEqual(expect.objectContaining({ id: "browser.history", shortcut: "y" }));
    expect(items).toContainEqual(expect.objectContaining({ id: "browser.downloads", shortcut: "Shift+j" }));
    // The Browser's own rows fill the menu: the two chord rows took the last room an app action had.
    expect(items.some(i => i.id === "action:a0")).toBe(false);
    expect(items.slice(-3).map(i => i.id)).toEqual(["view.detach", "view.reload", "view.close"]);
    const empty = buildNativeAppMenu(view(id), app(id, "Browser"), []).items;
    expect(empty.some((item, i) => item.separator && empty[i + 1]?.separator)).toBe(false);
  });
  it("BRW-07: Toggle Reader is ⇧⌘R, so the menu takes it while a native page has the keyboard; Reload keeps ⌘R", () => {
    const { items } = buildNativeAppMenu(view("dev.mini.browser"), app("dev.mini.browser", "Browser"), []);
    const key = (id: string) => items.find((i) => "id" in i && i.id === id) as { shortcut?: string } | undefined;
    expect(key("browser.reader")?.shortcut).toBe("Shift+r");
    expect(key("browser.reload")?.shortcut).toBe("r");
    const keys = items.flatMap((i) => ("shortcut" in i && i.shortcut ? [i.shortcut] : []));
    expect(new Set(keys).size).toBe(keys.length);
  });
  it("lists Agent storage directly after Inspect Element, on ⌥⌘K, and the desktop app takes its id", () => {
    const { items } = buildNativeAppMenu(view("dev.mini.browser"), app("dev.mini.browser", "Browser"), []);
    const ids = items.map((i) => ("id" in i ? i.id : undefined));
    const at = ids.indexOf("browser.agentStorage");
    expect(at).toBeGreaterThan(0);
    expect(ids[at - 1]).toBe("browser.inspectPick");
    expect(items[at]).toEqual({ id: "browser.agentStorage", label: "Agent Storage", shortcut: "Alt+k" });
    expect(ids[at]).toMatch(DESKTOP_MENU_ID);
  });
  it("lists Reopen Closed Window next to Reopen Closed Tab, on ⌥⇧⌘T, and the desktop app takes its id", () => {
    const { items } = buildNativeAppMenu(view("dev.mini.browser"), app("dev.mini.browser", "Browser"), []);
    const ids = items.map((i) => ("id" in i ? i.id : undefined));
    expect(ids.indexOf("browser.reopenWindow")).toBe(ids.indexOf("browser.reopenClosedTab") + 1);
    expect(items).toContainEqual({ id: "browser.reopenWindow", label: "Reopen Closed Window", shortcut: "Alt+Shift+t" });
  });
  it("lists New Tab in Group beside New Tab (⌥⌘T) and Copy Page Link as Markdown after Bookmark Page (⌥⇧⌘C)", () => {
    const { items } = buildNativeAppMenu(view("dev.mini.browser"), app("dev.mini.browser", "Browser"), []);
    const ids = items.map((i) => ("id" in i ? i.id : undefined));
    expect(ids.indexOf("browser.newTabInGroup")).toBe(ids.indexOf("browser.newTab") + 1);
    expect(items).toContainEqual({ id: "browser.newTabInGroup", label: "New Tab in Group", shortcut: "Alt+t" });
    expect(ids.indexOf("browser.copyMarkdownLink")).toBe(ids.indexOf("browser.bookmark") + 1);
    expect(items).toContainEqual({ id: "browser.copyMarkdownLink", label: "Copy Page Link as Markdown", shortcut: "Alt+Shift+c" });
    expect(ids.indexOf("browser.sendPage")).toBe(ids.indexOf("browser.copyMarkdownLink") + 1);
    expect(items).toContainEqual({ id: "browser.sendPage", label: "Send Page to…", shortcut: "Alt+Shift+s" });
    expect(items).toContainEqual({ id: "browser.keepPassage", label: "Keep Selected Words in a Note", shortcut: "Alt+Shift+n" });
    for (const id of ["browser.newTabInGroup", "browser.copyMarkdownLink", "browser.sendPage"]) expect(id).toMatch(DESKTOP_MENU_ID);
  });
  it("lists Find in All Tabs under Find in Page (⌥⌘F)", () => {
    const id = "dev.mini.browser";
    const { items } = buildNativeAppMenu(view(id), app(id, "Browser"), []);
    const ids = items.map((i) => ("id" in i ? i.id : undefined));
    expect(ids.indexOf("browser.findInTabs")).toBe(ids.indexOf("browser.find") + 1);
    expect(items).toContainEqual({ id: "browser.findInTabs", label: "Find in All Tabs…", shortcut: "Alt+f" });
  });
  it("lists Read Page Later on ⇧⌘B, and not a second time as an app action", () => {
    const id = "dev.mini.browser";
    const { items } = buildNativeAppMenu(view(id), app(id, "Browser"), [action(id, "browser.page.readLater.v1", "Read page later")]);
    expect(items).toContainEqual({ id: "browser.readLater", label: "Read Page Later", shortcut: "Shift+b" });
    expect("browser.readLater").toMatch(DESKTOP_MENU_ID);
    expect(items.some((i) => "id" in i && i.id === "action:browser.page.readLater.v1")).toBe(false);
  });
  it("does not list the Markdown copy a second time as an app action, and gives Back to the pinned page no menu key", () => {
    const id = "dev.mini.browser";
    const acts = [action(id, "browser.page.copyMarkdownLink.v1", "Copy page link as Markdown"), action(id, "browser.tabs.tidy.v1", "Tidy tabs")];
    const { items } = buildNativeAppMenu(view(id), app(id, "Browser"), acts);
    expect(items.some((i) => "id" in i && i.id === "action:browser.page.copyMarkdownLink.v1")).toBe(false);
    expect(items.length).toBeLessThanOrEqual(32);
    // Return is not a menu accelerator: it would take the key from the page's own forms.
    expect(items.some((i) => "shortcut" in i && /enter|return/i.test(i.shortcut ?? ""))).toBe(false);
  });
  it("only the Browser's menu lists it", () => {
    const { items } = buildNativeAppMenu(view("dev.mini.notes"), app("dev.mini.notes", "Notes"), []);
    expect(items.some((i) => "id" in i && i.id === "browser.agentStorage")).toBe(false);
  });
});
