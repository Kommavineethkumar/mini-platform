// @vitest-environment happy-dom
// "Linked items" in the shell: offered for an item its app named, counted beside the view's name, opened, added to and taken away in
// the sheet; and an item that cannot be shown says so and gives nothing away.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { ITEMS_FIND, ITEMS_LINK, ITEMS_LINKED, ITEMS_UNLINK, LINKED_GONE } from "@mini/types/linkedItem";
import { linkableOf, linkableSaid, linkedSheet, linksChanged, loadLinked, openLinkedSheet, resetLinkedForTests, wireLinkedItems, wordToTry } from "../state/linkedItems";
import { emptyLayout, type ViewItem } from "../state/layout";
import { apps, contexts, eventTaps, focusedId, layout, paletteOpen, toasts, winH, winW } from "../state/store";
import { parseAppMessage } from "../state/bridgeMsg";
import { paletteCommands, runCommand } from "./commands";
import { LINKED_COMMAND, LinkedButton } from "./LinkedButton";
import { LinkedItems } from "./LinkedItems";
import { PaneMenu } from "./ViewActions";

const mock = vi.hoisted(() => ({ calls: [] as { action: string; input: any }[], answers: {} as Record<string, (input: any) => unknown>, opened: [] as unknown[][] }));
vi.mock("../api/client", async (orig) => {
  const m = await orig<typeof import("../api/client")>();
  return { ...m, api: { ...m.api, actions: async () => [], coreSettings: async () => ({}), iconUrl: () => "", invoke: async (r: { action: string; input: unknown }) => { mock.calls.push(r); return { status: "ok", output: mock.answers[r.action]?.(r.input) ?? {} }; } } };
});
vi.mock("../state/sharedItems", async (orig) => ({ ...(await orig<object>()), openShared: (...a: unknown[]) => { mock.opened.push(a); return "x"; } }));
vi.mock("./sidebar/commands", () => ({ sidebarCommand: vi.fn() }));
vi.mock("./Panes", () => ({ arrange: vi.fn(), arrangeOps: { can: () => ({ ok: true }) } }));

const BILLS = "dev.mini.bills", PLATFORM = "dev.mini.platform";
const app = (id: string, name: string) => ({ id, enabled: true, scope: { kind: "local" }, manifest: { id, name, entry: { ui: "ui/index.html" }, capabilities: [], actions: [], views: [{ id: "main", title: name, slots: ["pane"] }] } });
const PANE = { id: "p", appId: BILLS, viewId: "main", slot: "pane" } as unknown as ViewItem;
const NOTE = { id: "l1", app: "dev.mini.notes", appName: "Notes", there: true, key: "mine:n1", title: "Rent notes", kind: "Note" };
const GONE = { id: "l2", app: "dev.mini.schedule", appName: "Schedule", there: false, why: LINKED_GONE };

let root: HTMLElement;
const settle = async (ms = 0) => { for (let i = 0; i < 4; i++) await act(async () => { await new Promise((r) => setTimeout(r, i ? 0 : ms)); }); };
const draw = async (what: "sheet" | "button" | "menu" = "sheet") => {
  await act(async () => { render(what === "sheet" ? h(LinkedItems, {}) : what === "button" ? h(LinkedButton, { itemId: "p" }) : h(PaneMenu, { item: PANE, x: 0, y: 0, onClose: () => {} }), root); });
  await settle();
};
const buttons = () => [...document.querySelectorAll<HTMLElement>("button")];
const button = (name: string) => { const b = buttons().find((x) => (x.getAttribute("aria-label") ?? x.textContent?.trim()) === name); if (!b) throw new Error(`no “${name}” among ${buttons().map((x) => x.getAttribute("aria-label") ?? x.textContent).join(" | ")}`); return b; };
const press = async (name: string) => { await act(async () => { button(name).click(); }); await settle(); };
const options = () => [...document.querySelectorAll('[role="option"]')].map((o) => o.getAttribute("aria-label"));
const key = async (k: string) => { await act(async () => { document.querySelector("input")?.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true })); }); await settle(); };
const type = async (words: string) => { const f = document.querySelector("input"); if (!f) throw new Error("no field"); await act(async () => { f.value = words; f.dispatchEvent(new Event("input", { bubbles: true })); }); await settle(260); };
const shows = () => { const v = linkableOf("p"); if (!v) throw new Error("not linkable"); return v; };

beforeEach(() => {
  mock.calls.length = 0; mock.opened.length = 0;
  mock.answers = { [ITEMS_LINKED]: () => ({ item: {}, linked: [NOTE, GONE] }) };
  vi.stubGlobal("fetch", vi.fn(() => new Promise(() => {})));
  apps.value = [app(BILLS, "Bills"), app(PLATFORM, "Platform tools")] as never;
  layout.value = { mode: 1, items: [PANE] } as never;
  contexts.value = { active: { workspace: "local:me" }, local: [{ id: "local:me", name: "Mine" }], accounts: [] } as never;
  focusedId.value = "p"; toasts.value = []; winW.value = 1400; winH.value = 900;
  linkableSaid("p", { appId: BILLS, key: "mine:b1", title: "Rent", context: undefined });
  root = document.createElement("div"); document.body.append(root);
});
afterEach(async () => {
  await act(async () => { render(null, root); }); root.remove(); document.body.replaceChildren();
  resetLinkedForTests(); apps.value = []; layout.value = emptyLayout(); focusedId.value = null; contexts.value = null; paletteOpen.value = false;
  vi.unstubAllGlobals();
});

describe("where it is offered", () => {
  it("is in View options and in the command bar for an item its app named, and nowhere else", async () => {
    await draw("menu");
    const rows = () => [...document.querySelectorAll('[role="menuitem"] .t')].map((r) => r.textContent);
    expect(rows()[0]).toBe("Linked items");
    expect(paletteCommands().find((c) => c.name === LINKED_COMMAND)?.title).toBe("Linked items of Rent");
    expect(runCommand(LINKED_COMMAND)).toBeTruthy();
    expect(linkedSheet.value?.key).toBe("mine:b1");
    await act(async () => { render(null, root); linkableSaid("p", null); });
    await draw("menu");
    expect(rows()).not.toContain("Linked items");
    expect(paletteCommands().some((c) => c.name === LINKED_COMMAND)).toBe(false);
  });
  it("is not there while the app that keeps the links is off", () => {
    apps.value = [app(BILLS, "Bills")] as never;
    expect(linkableOf("p")).toBeNull();
  });
  it("counts beside the name only when something is linked", async () => {
    mock.answers[ITEMS_LINKED] = () => ({ linked: [] });
    await loadLinked(shows());
    await draw("button");
    expect(buttons()).toEqual([]);
    mock.answers[ITEMS_LINKED] = () => ({ linked: [NOTE, GONE] });
    await act(async () => { await loadLinked(shows()); });
    expect(button("2 linked items").textContent).toBe("2");
    await press("2 linked items");
    expect(linkedSheet.value?.title).toBe("Rent");
  });
});

describe("the sheet", () => {
  const open = async () => { openLinkedSheet(shows()); await draw(); };
  it("names each item, opens it by its key alone, and closes", async () => {
    await open();
    expect(document.body.textContent).toContain("Rent notes");
    expect(document.body.textContent).toContain("Note in Notes");
    await act(async () => { document.querySelector<HTMLElement>(".linked-list .mini-lr-main")?.click(); });
    expect(mock.opened).toEqual([["dev.mini.notes", "mine:n1", undefined, undefined]]);
    expect(linkedSheet.value).toBeNull();
  });
  it("says plainly that one can't be shown, and lets it only be taken away", async () => {
    await open();
    const row = [...document.querySelectorAll("li")].find((l) => l.textContent?.includes(LINKED_GONE));
    expect(row?.textContent).toBe(`Schedule${LINKED_GONE}`);
    expect(row?.querySelectorAll("button")).toHaveLength(1);
    mock.answers[ITEMS_LINKED] = () => ({ linked: [NOTE] });
    await press("Remove this link to Schedule");
    expect(mock.calls.find((c) => c.action === ITEMS_UNLINK)?.input).toEqual({ ids: ["l2"] });
    expect(document.body.textContent).not.toContain(LINKED_GONE);
    expect(toasts.value.at(-1)).toMatchObject({ text: "Link removed" });
  });
  it("starts with one thing to do, finds an item by its name, links it, and offers the way back", async () => {
    mock.answers[ITEMS_LINKED] = () => ({ linked: [] });
    mock.answers[ITEMS_FIND] = () => ({ items: [{ ...NOTE, id: undefined }, { app: BILLS, appName: "Bills", there: true, key: "mine:b1", title: "Rent", kind: "Bill" }] });
    mock.answers[ITEMS_LINK] = () => { mock.answers[ITEMS_LINKED] = () => ({ linked: [NOTE] }); return { undo: { action: ITEMS_UNLINK, input: { ids: ["l1"] } } }; };
    await open();
    expect(document.body.textContent).toContain("Nothing linked yet");
    await press("Link an item");
    const field = document.querySelector("input"); if (!field) throw new Error("no field");
    expect(document.activeElement).toBe(field);
    expect(field.getAttribute("role")).toBe("combobox");
    await act(async () => { field.value = "rent"; field.dispatchEvent(new Event("input", { bubbles: true })); });
    await settle(260);
    // The item itself is not offered to be linked to itself.
    expect(options()).toEqual(["Link Rent notes, Note in Notes"]);
    await key("Enter");
    expect(mock.calls.find((c) => c.action === ITEMS_LINK)?.input).toEqual({ item: { app: BILLS, id: "mine:b1" }, to: [{ app: "dev.mini.notes", id: "mine:n1" }] });
    const t = toasts.value.at(-1);
    expect(t).toMatchObject({ text: "Linked to Rent notes", action: "Undo" });
    await act(async () => { t?.onAction?.(); }); await settle();
    expect(mock.calls.filter((c) => c.action === ITEMS_UNLINK).map((c) => c.input)).toEqual([{ ids: ["l1"] }]);
  });
  it("suggests what has a word of the item's own name, by app, and shows how the chosen one stands", async () => {
    const TASK = { app: "dev.mini.teamboard", appName: "Board", there: true, key: "task:9", title: "Rent talk", kind: "Task", detail: "Doing", state: { label: "Doing", tone: "progress" }, facts: [{ label: "Due", value: "Tomorrow" }] };
    mock.answers[ITEMS_LINKED] = () => ({ linked: [] });
    mock.answers[ITEMS_FIND] = () => ({ items: [{ ...NOTE, id: undefined }, TASK, { ...NOTE, id: undefined, key: "mine:n2", title: "Rent rules" }], notAsked: ["Trips"] });
    openLinkedSheet(shows(), true);
    await draw(); await settle(20);
    expect(mock.calls.find((c) => c.action === ITEMS_FIND)?.input.query).toBe("Rent");
    expect([...document.querySelectorAll('[role="listbox"] [role="group"]')].map((g) => g.getAttribute("aria-label"))).toEqual(["Notes", "Board"]);
    expect(options()).toEqual(["Link Rent notes, Note in Notes", "Link Rent rules, Note in Notes", "Link Rent talk, Task in Board · Doing"]);
    expect(document.body.textContent).toContain("Trips did not answer, so more may be there.");
    const at = () => document.getElementById(document.querySelector("input")?.getAttribute("aria-activedescendant") ?? "")?.getAttribute("aria-label");
    expect(at()).toBe("Link Rent notes, Note in Notes");
    await key("ArrowUp");
    expect(at()).toBe("Link Rent talk, Task in Board · Doing");
    expect(document.querySelector(".item-preview")?.textContent).toContain("DueTomorrow");
    await key("Escape");
    expect(document.querySelector(".item-picker")).toBeNull();
    expect(linkedSheet.value).not.toBeNull();
  });
  it("chooses nothing with Enter while the newest words are still being looked for", async () => {
    mock.answers[ITEMS_LINKED] = () => ({ linked: [] });
    mock.answers[ITEMS_FIND] = () => ({ items: [{ ...NOTE, id: undefined }] });
    openLinkedSheet(shows(), true);
    await draw(); await settle(20);
    await act(async () => { const f = document.querySelector("input"); if (f) { f.value = "gas"; f.dispatchEvent(new Event("input", { bubbles: true })); } });
    await key("Enter");
    expect(mock.calls.some((c) => c.action === ITEMS_LINK)).toBe(false);
  });
  it("says when nothing is called that, and when the search failed, with a way to try again", async () => {
    mock.answers[ITEMS_LINKED] = () => ({ linked: [] });
    mock.answers[ITEMS_FIND] = () => ({ items: [] });
    openLinkedSheet(shows(), true);
    await draw(); await type("zebra");
    expect(document.body.textContent).toContain("Nothing is called “zebra”.");
    mock.answers[ITEMS_FIND] = () => { throw new Error("offline"); };
    await type("zebras");
    mock.answers[ITEMS_FIND] = () => ({ items: [{ ...NOTE, id: undefined }] });
    await press("Try again"); await settle(260);
    expect(options()).toEqual(["Link Rent notes, Note in Notes"]);
  });
  it("keeps what points at the item apart, folds out what an app says of one, and asks a slow app again", async () => {
    mock.answers[ITEMS_LINKED] = () => ({ linked: [{ ...NOTE, state: { label: "Open" }, facts: [{ label: "Where", value: "Home" }] }, { ...NOTE, id: "l3", key: "mine:n3", title: "House", from: true }, { ...GONE, id: "l4", why: "Schedule did not answer. Try again in a moment.", late: true }] });
    await open();
    const from = document.querySelector("section");
    expect(from?.textContent).toContain("Linked from");
    expect(from?.textContent).toContain("House");
    expect(from?.textContent).not.toContain("Rent notes");
    expect(document.body.textContent).not.toContain("WhereHome");
    await press("Details of Rent notes");
    expect(document.body.textContent).toContain("WhereHome");
    mock.answers[ITEMS_LINKED] = () => ({ linked: [{ ...NOTE, title: "Rent, new name" }] });
    await press("Try again");
    expect(document.body.textContent).toContain("Rent, new name");
  });
  it("runs no other action, whatever an answer calls its way back", async () => {
    mock.answers[ITEMS_UNLINK] = () => ({ undo: { action: "notes.delete.v1", input: {} } });
    await open();
    await press("Remove the link to Rent notes");
    expect(toasts.value.at(-1)?.action).toBeUndefined();
  });
});

describe("what the shell takes from an app, and hears of others", () => {
  it("takes one named item or none, and drops anything else", () => {
    const from = {}, say = (item: unknown) => parseAppMessage({ data: { mini: 1, type: "shared.linkable", item }, source: from, origin: "null" } as never, from);
    expect(say({ key: "mine:b1", title: "Rent", params: { x: 1 } })).toEqual({ type: "shared.linkable", item: { key: "mine:b1", title: "Rent" } });
    expect(say(null)).toEqual({ type: "shared.linkable", item: null });
    for (const bad of [undefined, "x", { key: "" , title: "a" }, { key: "a" }]) expect(say(bad)).toBeNull();
  });
  it("takes an app's wish to open the list, and has a word of the name to try", () => {
    const from = {}, say = (add: unknown) => parseAppMessage({ data: { mini: 1, type: "shared.linked", add }, source: from, origin: "null" } as never, from);
    expect(say(true)).toEqual({ type: "shared.linked", add: true });
    expect(say("x")).toEqual({ type: "shared.linked" });
    expect(["Trip to Tuscany", "Q3 2026", "A cat"].map(wordToTry)).toEqual(["Tuscany", null, null]);
  });
  it("asks for the names again when something was done in the app of a listed item", async () => {
    wireLinkedItems();
    openLinkedSheet(shows()); await settle(200);
    mock.calls.length = 0;
    const did = (action: string) => { for (const tap of eventTaps) tap({ type: "activity.appended", activity: { kind: "action.invoke", action } } as never); };
    did("notes.linked.items.v1"); did("bills.add.v1"); await settle(700);
    expect(mock.calls).toEqual([]);
    did("notes.update.v1"); await settle(700);
    expect(mock.calls.map((c) => c.action)).toEqual([ITEMS_LINKED]);
  });
  it("looks again when an assistant linked something", async () => {
    wireLinkedItems();
    await settle();
    const ev = { type: "activity.appended", activity: { kind: "action.invoke", action: ITEMS_LINK } };
    expect(linksChanged(ev as never)).toBe(true);
    expect(linksChanged({ type: "activity.appended", activity: { kind: "action.invoke", action: "notes.create.v1" } } as never)).toBe(false);
    mock.calls.length = 0;
    for (const tap of eventTaps) tap(ev as never);
    await settle(200);
    expect(mock.calls.map((c) => c.action)).toEqual([ITEMS_LINKED]);
  });
});
