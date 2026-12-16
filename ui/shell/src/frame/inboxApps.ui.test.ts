// @vitest-environment happy-dom
// The inbox's Apps tab: the notifications apps sent, kept until read or cleared. Unread rows are under New and read ones
// under Earlier; a row opens what its toast would have; "Clear all" empties the tab; the bell counts what is unread; the
// tab is not there while there is nothing in it (SIMPLE_FIRST: a tab whose count is 0 is hidden).
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import type { ShellApp } from "../api/client";
import { inboxOpen } from "../state/inbox";
import { appNotes } from "../state/inboxApps";
import { addNote, noteOf, type AppNote } from "../state/inboxAppsLogic";
import * as store from "../state/store";
import { apps, contexts } from "../state/store";
import { FrameInbox, InboxButton } from "./Inbox";
import { must } from "../testSupport";

vi.mock("../state/inbox", async (orig) => ({ ...(await orig<typeof import("../state/inbox")>()), wireInbox: vi.fn(), refreshInbox: vi.fn(async () => {}) }));
vi.mock("../state/inboxApps", async (orig) => ({ ...(await orig<typeof import("../state/inboxApps")>()), wireAppNotes: vi.fn() }));

const app = (id: string, name: string) => ({ id, enabled: true, manifest: { id, name, category: "productivity", views: [] } }) as unknown as ShellApp;
const note = (appId: string, text: string, at: number, extra: object = {}): AppNote => must(noteOf({ type: "toast", appId, text, at, ...extra }, at));
const team = () => { contexts.value = { local: [], accounts: [{ id: "acct_1", portalUrl: "https://p.example", user: { id: "u", email: "u@example.com", name: "U" }, orgs: [{ id: "org_1", name: "Acme", role: "member", workspaces: [] }] }], active: { account: "acct_1", org: "org_1" } } as never; };

let root: HTMLElement;
const panel = () => document.querySelector<HTMLElement>('[role="dialog"][aria-label="Inbox"]');
const rows = () => [...document.querySelectorAll<HTMLElement>("[data-inbox-row]")];
const tabs = () => [...must(panel()).querySelectorAll<HTMLElement>('[role="tab"]')].map((t) => t.textContent);
const button = (label: string, within: ParentNode = must(panel())) => [...within.querySelectorAll("button")].find((b) => b.textContent === label);
const click = (el: Element | undefined) => act(() => { must(el).dispatchEvent(new MouseEvent("click", { bubbles: true })); });
const press = (key: string) => act(() => { must(document.activeElement).dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true })); });
const open = (el = h(FrameInbox, {})) => { act(() => render(el, root)); act(() => { inboxOpen.value = true; }); };

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(600_000);
  localStorage.clear();
  root = document.createElement("div");
  document.body.appendChild(root);
  contexts.value = null;
  apps.value = [app("dev.mini.browser", "Browser"), app("dev.mini.recipes", "Recipes")];
  let all: AppNote[] = [];
  all = addNote(all, note("dev.mini.browser", "Docs is back", 60_000));
  all = addNote(all, note("dev.mini.recipes", "Your morning recipe ran", 540_000, { view: { viewId: "runs", params: { run: "r1" } } }));
  appNotes.value = all;
});
afterEach(() => {
  act(() => { inboxOpen.value = false; render(null, root); });
  root.remove();
  appNotes.value = []; apps.value = []; contexts.value = null;
  vi.restoreAllMocks(); vi.useRealTimers();
});

it("opens on the Apps tab with no team, and words each row with the app's name, what it said and when", () => {
  open();
  expect(tabs()).toEqual(["Team", "Agents", "Apps · 2"]);
  expect(must(panel()).querySelector('[role="tab"][aria-selected="true"]')?.textContent).toBe("Apps · 2");
  expect([...must(panel()).querySelectorAll("h3.inbox-group")].map((n) => n.textContent)).toEqual(["New"]);
  expect(rows().map((r) => r.getAttribute("aria-label"))).toEqual(["Unread. Recipes: Your morning recipe ran. 1 min ago.", "Unread. Browser: Docs is back. 9 min ago."]);
  expect(rows()[0].querySelector(".inbox-line")?.textContent).toBe("Recipes Your morning recipe ran");
  expect(document.activeElement).toBe(rows()[0]);
});

it("keeps to two actions a row: Open and Mark read while unread, Open and Clear once read", () => {
  open();
  expect([...rows()[0].querySelectorAll("button")].map((b) => b.textContent)).toEqual(["Open", "Mark read"]);
  click(button("Mark read", rows()[0]));
  expect([...must(panel()).querySelectorAll("h3.inbox-group")].map((n) => n.textContent)).toEqual(["New", "Earlier"]);
  const read = must(rows().find((r) => !r.classList.contains("unread")));
  expect([...read.querySelectorAll("button")].map((b) => b.textContent)).toEqual(["Open", "Clear"]);
  expect(tabs()[2]).toBe("Apps · 1");
  click(button("Clear", read));
  expect(rows()).toHaveLength(1);
});

it("opens what the toast would have opened, with Open or Enter, and marks the row read", () => {
  const openView = vi.spyOn(store, "openView").mockReturnValue("it_1");
  open();
  press("Enter");
  expect(openView).toHaveBeenCalledWith({ appId: "dev.mini.recipes", viewId: "runs", params: { run: "r1" } });
  expect(inboxOpen.value).toBe(false);
  expect(appNotes.value.find((n) => n.appId === "dev.mini.recipes")?.readAt).not.toBeNull();
});

it("marks a row read with m and stays in the list", () => {
  open();
  press("m");
  expect(appNotes.value.filter((n) => n.readAt === null)).toHaveLength(1);
  expect(panel()).not.toBeNull();
});

it("Clear all empties the tab and says so with the kit's empty state", () => {
  open();
  click(button("Clear all"));
  expect(appNotes.value).toEqual([]);
  expect(rows()).toEqual([]);
  expect(must(panel()).querySelector(".mini-empty .et")?.textContent).toBe("No notifications");
  expect(button("Clear all")).toBeUndefined();
});

it("hides the Apps tab while no app has sent anything, and shows Clear all only on that tab", () => {
  appNotes.value = [];
  open();
  expect(tabs()).toEqual(["Team", "Agents"]);
  expect(button("Clear all")).toBeUndefined();
  act(() => { appNotes.value = [note("dev.mini.browser", "Docs is back", 60_000)]; });
  expect(tabs()).toEqual(["Team", "Agents", "Apps · 1"]);
  expect(button("Clear all")).toBeUndefined();
});

it("stays on Team when there is a team, and the Apps tab is one press away", () => {
  team();
  open();
  expect(must(panel()).querySelector('[role="tab"][aria-selected="true"]')?.textContent).toBe("Team");
  click([...must(panel()).querySelectorAll<HTMLElement>('[role="tab"]')][2]);
  expect(rows()).toHaveLength(2);
  expect(button("Clear all")).toBeDefined();
});

it("counts unread notifications on the bell", () => {
  act(() => render(h(InboxButton, {}), root));
  const bell = must(root.querySelector("button.tb-inbox"));
  expect(bell.getAttribute("aria-label")).toBe("Inbox, 2 unread");
  expect(root.querySelector(".tb-inbox-badge")?.textContent).toBe("2");
});

it("marks a notification that reported a failure, in words a screen reader hears too", () => {
  appNotes.value = [note("dev.mini.recipes", "Your recipe could not run", 540_000, { tone: "error" })];
  open();
  expect(rows()[0].getAttribute("aria-label")).toBe("Unread. Problem. Recipes: Your recipe could not run. 1 min ago.");
  expect(rows()[0].dataset.tone).toBe("error");
});
