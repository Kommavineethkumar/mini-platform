// Keep what a walkthrough showed, in the Browser as it is: the line that offers the pages, the dialog, and what each press sends.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { capabilitiesFor, type CollabEntry, type CollabRole, type CollabScope } from "@mini/types";

vi.mock("./shell", async (orig) => ({ ...(await orig<typeof import("./shell")>()), postShell: () => {} }));
vi.mock("./mini", async (orig) => ({ ...(await orig<typeof import("./mini")>()), standalone: false }));

import "./ui/WalkKept";
import { Main } from "./ui/Main";
import { ready as init, mini } from "./mini";
import { boot, dispatch, settings, tabs } from "./state";
import { owners } from "./pages";
import { teamPagesProblem, type TeamPage } from "./core/teamPages";
import { dropKept, keepStep, offerKept, placeNow } from "./walkKept";
import { walkKept, walkKeptOpen } from "./ui/walkthroughState";

const wait = (ms = 60) => new Promise((r) => setTimeout(r, ms));
const need = <T>(v: T | null | undefined, what = "value"): T => { if (v == null) throw new Error(`Expected ${what} to exist.`); return v; };
const originalUi = mini.ui, contextAs = Object.getOwnPropertyDescriptor(mini, "context");
let originalContext: typeof mini.context;
let entries: Map<string, CollabEntry<TeamPage>>, listeners: Set<() => void>, scope: CollabScope, refuse: (url: string) => boolean, writes: string[];
const scopeOf = (role: CollabRole = "member"): CollabScope => ({ kind: "workspace", key: "w:acc/org/ws", workspaceId: "ws", label: { workspace: "Harbour" }, role, capabilities: capabilitiesFor(role, "workspace"), self: { id: "u_asha", name: "Asha" } });
const personal: CollabScope = { kind: "personal", key: "p:local", workspaceId: "local", label: { workspace: "Personal" }, role: "owner", capabilities: capabilitiesFor("owner", "personal") };
const write = (by: string, id: string, value: TeamPage) => { entries.set(id, { id, value, by, seq: entries.size + 1, at: 1 }); for (const l of [...listeners]) l(); };
const collab = {
  scope: () => scope, onScope: () => () => {},
  room: async () => ({
    scope, readOnly: !scope.capabilities.canWrite, status: "live", get: (id: string) => entries.get(id), entries: () => [...entries.values()],
    update: async (id: string, value: TeamPage) => { writes.push(id); const wrong = teamPagesProblem(id, value); if (wrong) throw new Error(wrong); if (refuse(value.url)) throw new Error("offline"); write("u_asha", id, value); },
    remove: async () => {}, subscribe: (ev: string, cb: () => void) => { if (ev === "change") listeners.add(cb); return () => { listeners.delete(cb); }; }, close: () => {},
  }),
};
const install = (key: string, value: unknown) => Object.defineProperty(mini, key, { value, configurable: true });
const openView = vi.fn(), toast = vi.fn(), send = vi.fn(async (_: unknown): Promise<unknown> => ({ ok: true, status: "ok", handler: "dev.mini.teamboard/teamboard.task.create.v1", output: { task: { id: "tsk_9" } } }));
let root: HTMLElement;
const dialog = () => document.querySelector<HTMLElement>('[role="dialog"]');
const find = (label: string) => [...document.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.getAttribute("aria-label") === label || b.textContent?.trim() === label);
const press = async (label: string, times = 1) => { await act(async () => { const b = need(find(label), label); for (let i = 0; i < times; i++) b.click(); await wait(); }); };
const box = (title: string) => need([...document.querySelectorAll("label")].find((l) => l.textContent?.includes(title))?.querySelector("input"), title);
const tick = (title: string) => act(async () => { box(title).click(); await wait(10); });
const alert = () => need(dialog()).querySelector('[role="alert"]')?.textContent;
const pages: [string, string][] = [["https://a.example/1", "First"], ["https://a.example/2", "Second"], ["https://a.example/3", "Third"]];
const shown = (list = pages) => act(async () => { for (const [url, title] of list) keepStep({ url, title }, placeNow(), "Asha"); offerKept(); await wait(); });
const start = async (at: CollabScope = scopeOf()) => { scope = at; root = document.body.appendChild(document.createElement("div")); await act(async () => { render(h(Main, {}), root); await wait(); }); await act(async () => { settings.value = { ...settings.value, labsWalkNotes: true }; }); };

beforeEach(async () => {
  entries = new Map(); listeners = new Set(); refuse = () => false; writes = [];
  install("collab", collab); await init(); originalContext = mini.context; await boot({ wipePrivate: false }); await dispatch(...tabs.peek().tabs.map((t) => ({ type: "close", id: t.id }) as const)); owners.value = {};
  for (const f of [openView, toast, send]) f.mockClear();
  vi.spyOn(mini.intents, "send").mockImplementation(send as never);
  install("ui", new Proxy(originalUi, { get: (t, f) => (f === "toast" || f === "toastError" ? toast : f === "openView" ? openView : Reflect.get(t, f)) }));
});
afterEach(async () => { await act(async () => { dropKept(); render(null, root); }); root.remove(); settings.value = { ...settings.value, labsWalkNotes: false }; vi.restoreAllMocks(); install("ui", originalUi); if (contextAs) Object.defineProperty(mini, "context", contextAs); document.body.innerHTML = ""; });

describe("the line", () => {
  it("offers the pages without opening anything or taking the keyboard, and is gone for good once put away", async () => {
    await start(); const at = document.activeElement; await shown();
    expect(root.textContent).toContain("3 pages were shown in the walkthrough."); expect(dialog()).toBeNull(); expect(document.activeElement).toBe(at);
    await press("Dismiss"); expect(walkKept.value).toBeNull(); expect(root.textContent).not.toContain("were shown");
  });
  it("shows the pages of one workspace in no other, and is back with the person", async () => {
    await start(); await shown(); await press("Keep the pages"); expect(dialog()?.textContent).toContain("First");
    const go = (c: unknown) => act(async () => { install("context", c); for (const f of heard) f(); await wait(); });
    const heard: (() => void)[] = [], on = mini.on.bind(mini);
    await act(async () => { walkKeptOpen.value = false; render(null, root); });
    vi.spyOn(mini, "on").mockImplementation(((e: string, f: () => void) => { if (e === "context") heard.push(f); return on(e as never, f as never); }) as never);
    await act(async () => { render(h(Main, {}), root); await wait(); }); await press("Keep the pages");
    await go({ ...originalContext, workspace: "other" }); expect(dialog()).toBeNull(); expect(root.textContent).not.toContain("were shown");
    await go(originalContext); expect(dialog()).toBeNull(); expect(root.textContent).toContain("were shown");
  });
});

describe("the dialog", () => {
  const begin = async (at?: CollabScope, list?: [string, string][]) => { await start(at); await shown(list); await press("Keep the pages"); };

  it("hands Notes the ticked pages in order, for the person to save there", async () => {
    await begin(); expect(need(dialog()).textContent).toContain("3 pages, in the order they were shown"); expect(openView).not.toHaveBeenCalled();
    await tick("Second"); expect(dialog()?.textContent).toContain("2 of 3 pages ticked");
    await press("Save to Notes", 2);
    expect(openView.mock.calls).toEqual([[{ app: "dev.mini.notes", view: "capture", slot: "pane", params: { capture: { title: expect.stringMatching(/^Walkthrough, .*, by Asha$/), text: "1. [First](https://a.example/1)\n2. [Third](https://a.example/3)", app: "Browser", prefer: "page" } } }]]);
    expect(dialog()).toBeNull();
    // What was unticked stays so.
    await press("Keep the pages"); expect(box("Second").checked).toBe(false);
  });
  it("stays open and says so when Notes cannot be opened, and does nothing with no page ticked", async () => {
    await begin(undefined, [["https://a.example/1", "First"]]); openView.mockImplementationOnce(() => { throw new Error("x"); });
    await press("Save to Notes"); expect(alert()).toBe("Couldn’t open Notes. Try again.");
    await tick("First"); expect(find("Save to Notes")?.disabled).toBe(true); expect(find("Add as a task…")?.disabled).toBe(true);
  });
  it("opens a page in a normal tab by its title, and leaves the offer", async () => {
    await begin(); await act(async () => { need(document.querySelector<HTMLButtonElement>(".wk-lnk")).click(); await wait(); });
    expect(tabs.value.tabs.find((t) => t.url === "https://a.example/1")).toMatchObject({ private: false }); expect(dialog()).toBeNull(); expect(find("Keep the pages")).toBeDefined();
  });
  it("adds one task with what it shows, then opens it, and does not add the same pages again", async () => {
    await begin(personal); expect(find("Add to team reading list")).toBeUndefined();
    await tick("Third"); await press("Add as a task…"); expect(send).not.toHaveBeenCalled();
    const title = need(dialog()?.querySelector<HTMLInputElement>("input")); expect(document.activeElement).toBe(title); expect(title.value).toMatch(/^Walkthrough, /);
    expect([...need(dialog()).querySelectorAll(".task-ticks li")].map((x) => x.textContent)).toEqual(["First https://a.example/1", "Second https://a.example/2"]);
    await act(async () => { title.value = "Read these"; title.dispatchEvent(new Event("input", { bubbles: true })); }); await press("Add task", 2);
    expect(send.mock.calls).toEqual([[{ intent: "create.task", data: { title: "Read these", notes: "- [ ] [First](https://a.example/1)\n- [ ] [Second](https://a.example/2)" } }]]);
    expect(dialog()?.textContent).toContain("Task added"); expect(find("Add as a task…")?.disabled).toBe(true);
    await press("Open the task"); expect(openView).toHaveBeenCalledWith({ app: "dev.mini.teamboard", view: "main", params: { task: "tsk_9" } });
  });
  it.each([[{ ok: false, status: "denied", error: { message: "A rule blocks this." } }, "A rule blocks this."], [{ ok: false, status: "cancelled" }, undefined]])("keeps the dialog when the task did not go: %j", async (answer, said) => {
    await begin(); await press("Add as a task…"); send.mockResolvedValueOnce(answer); await press("Add task"); expect(alert()).toBe(said); expect(find("Add task")).toBeDefined();
  });
  it("says to look first when no answer came", async () => {
    await begin(); await press("Add as a task…"); send.mockRejectedValueOnce(new Error("timeout")); await press("Add task"); expect(alert()).toContain("Look at your tasks before trying again.");
  });
  it("names the team before anything goes, then adds each page once and says what came of it", async () => {
    entries.set("p:beni", { id: "p:beni", by: "u_ben", seq: 1, at: 1, value: { v: 1, url: "https://a.example/2", title: "Second", at: 1, by: { id: "u_ben", name: "Ben" } } });
    await begin(undefined, [...pages, ["http://localhost:3000/", "Mine"]]); await press("Add to team reading list");
    expect(dialog()?.textContent).toContain("Everyone in Harbour sees these pages."); expect(dialog()?.textContent).toContain("One page is left out"); expect(dialog()?.textContent).toContain("1 page is on the list already."); expect(writes).toEqual([]);
    await press("Add 2 pages", 2); expect(writes).toHaveLength(2);
    expect([...entries.values()].map((e) => e.value.url)).toEqual(["https://a.example/2", "https://a.example/1", "https://a.example/3"]);
    expect(dialog()?.textContent).toContain("Added 2 pages to the team reading list. 1 page was already there."); expect(toast).not.toHaveBeenCalled();
  });
  it("names a page that did not go, and a second press sends only that one, as the same entry", async () => {
    await begin(); await press("Add to team reading list"); refuse = (url) => url.endsWith("/2");
    await press("Add 3 pages"); expect(alert()).toBe("1 page was not added: “Second”. Check your connection, then try again."); expect(dialog()?.textContent).toContain("Added 2 pages");
    refuse = () => false; await press("Add 1 page"); expect(writes).toHaveLength(4); expect(writes[3]).toBe(writes[1]); expect(entries.size).toBe(3); expect(dialog()?.textContent).toContain("Pages from this walkthrough");
  });
  it("leaves an address that may open for anybody unticked", async () => {
    await begin(undefined, [["https://a.example/1", "First"], ["https://docs.example/d/1A2b3C4d5E6f7G8h9I0jKLMNOP/edit", "Shared"]]); await press("Add to team reading list");
    expect(box("Shared").checked).toBe(false); expect(dialog()?.textContent).toContain("Holds a long code"); expect(find("Add 1 page")).toBeDefined();
  });
  it("offers no team list to someone who may only look", async () => { await begin(scopeOf("viewer")); expect(find("Add to team reading list")).toBeUndefined(); expect(find("Save to Notes")).toBeDefined(); });
  it("stops between two pages when the list is taken away", async () => {
    await begin(); await press("Add to team reading list"); refuse = (url) => { if (url.endsWith("/1")) dropKept(); return false; };
    await press("Add 3 pages"); expect(writes).toHaveLength(1); expect(dialog()).toBeNull();
  });
});
