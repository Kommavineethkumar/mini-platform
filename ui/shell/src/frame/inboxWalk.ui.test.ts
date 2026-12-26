// @vitest-environment happy-dom
// "Go through them": the inbox one card at a time, with the same answers as its rows, and a real Undo.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import type { OrgNotification } from "@mini/types";
import { api } from "../api/client";
import { presenting } from "../state/audience";
import { flushReads, inboxItems, inboxOpen, inboxUnread, refreshInbox, wireInbox } from "../state/inbox";
import { resetAnswersForTests } from "../state/inboxAnswer";
import { SNOOZES_KEY } from "../state/inboxSnoozeLogic";
import { snoozes } from "../state/inboxSnoozes";
import { closeWalk, openWalk, walkOpen } from "../state/inboxWalk";
import { contexts, toasts } from "../state/store";
import { must } from "../testSupport";
import { InboxButton } from "./Inbox";
import { InboxWalk } from "./InboxWalk";

const opened = vi.hoisted(() => ({ view: vi.fn((_: { appId: string }) => "v1") }));
vi.mock("../state/store", async (orig) => ({ ...(await orig<typeof import("../state/store")>()), openView: opened.view }));

const base = { sender: "Ana", workspaceId: null, projectId: null, readAt: null };
const said = (id: string, createdAt: number, more: object = {}): OrgNotification => ({ ...base, id, kind: "message", conversationId: `cv_${id}`, messageId: `ms_${id}`, title: `Talk ${id}`, body: `@{user:u} first line\nsecond ${id}`, createdAt, ...more }) as unknown as OrgNotification;
const given = (id: string, createdAt: number): OrgNotification => ({ ...base, id, kind: "task_assigned", taskId: `t_${id}`, assignee: "user:u", title: `Card ${id}`, body: "", createdAt }) as unknown as OrgNotification;

let root: HTMLElement, served: OrgNotification[], posts: string[], kept: Record<string, unknown>;
const Both = () => h("div", {}, h(InboxButton, {}), walkOpen.value ? h(InboxWalk, {}) : null);
const dialog = () => must(document.querySelector<HTMLElement>(".inbox-walk"));
const card = () => must(dialog().querySelector<HTMLElement>("[data-walk-front]:not([data-exit])"));
const title = () => card().querySelector(".walk-title")?.textContent;
const place = () => dialog().querySelector(".walk-n")?.textContent;
const button = (words: string) => must([...dialog().querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent === words || b.getAttribute("aria-label") === words) ?? null);
const settle = () => act(async () => { for (let i = 0; i < 8; i++) await new Promise((r) => setTimeout(r, 4)); });
const press = async (key: string, on: Element = must(document.activeElement)) => { act(() => { on.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true })); }); await settle(); };
const start = async (...notes: OrgNotification[]) => { served = notes; await act(() => refreshInbox()); act(() => render(h(Both, {}), root)); act(openWalk); await settle(); };

beforeEach(async () => {
  root = document.createElement("div"); document.body.appendChild(root); served = []; posts = []; kept = {}; toasts.value = [];
  vi.spyOn(document, "hasFocus").mockReturnValue(true);
  vi.spyOn(api, "portal").mockImplementation((async (_a: string, method: string, path: string) => {
    if (method === "POST") { posts.push(path); return path.endsWith("/messages") ? { message: null } : {}; }
    if (/notifications/.test(path)) return { notifications: served };
    if (/messages\?/.test(path)) return { messages: [] };
    if (/conversations\//.test(path)) return { conversation: { id: "cv", org: "o", kind: "channel", scope: { kind: "org", id: "o" }, title: "general", members: ["user:u", "user:ana"], names: { "user:ana": "Ana" }, createdBy: "user:ana", createdAt: 0, lastAt: 0, head: 1, mine: [], unread: 0 } };
    return {};
  }) as unknown as typeof api.portal);
  vi.spyOn(api, "coreSettings").mockImplementation(async () => kept);
  vi.spyOn(api, "saveCoreSettings").mockImplementation((async (s: Record<string, unknown>) => { kept = { ...kept, ...s }; }) as unknown as typeof api.saveCoreSettings);
  contexts.value = { local: [], active: { account: "a", org: "o" }, accounts: [{ id: "a", portalUrl: "", user: { id: "u", email: "", name: "U" }, orgs: [{ id: "o", name: "Acme", role: "member", workspaces: [] }] }] } as unknown as typeof contexts.value;
  wireInbox();
  await settle();
});
afterEach(() => { act(() => { closeWalk(); inboxOpen.value = false; render(null, root); }); root.remove(); flushReads(); contexts.value = null; inboxItems.value = []; snoozes.value = []; presenting.value = false; resetAnswersForTests(); vi.restoreAllMocks(); opened.view.mockClear(); });

it("goes from what waits on the person to the news with the keyboard, takes back, and tells the Portal when it closes", async () => {
  await start(said("m1", 40), said("m2", 30), given("g1", 5));
  expect([title(), place(), document.activeElement]).toEqual(["Card g1", "1 of 3", card()]);
  await press("e");
  expect([title(), place(), inboxUnread.value]).toEqual(["Talk m1", "2 of 3", 2]);
  // In full, in the lines it was written in.
  expect(card().querySelector(".walk-said")?.textContent).toBe("First line\nsecond m1");
  await press("m");
  expect([title(), inboxUnread.value, posts]).toEqual(["Talk m2", 1, []]);
  await press("u");
  expect([title(), place(), inboxUnread.value]).toEqual(["Talk m1", "2 of 3", 2]);
  await press("z");
  expect([title(), inboxUnread.value]).toEqual(["Card g1", 3]);
  await press("e"); await press("e"); await press("ArrowRight");
  expect(card().textContent).toContain("You are at the end");
  expect(card().textContent).toContain("2 read.");
  expect(card().textContent).toContain("1 is still unread.");
  act(() => button("Go to the one left").click()); await settle();
  expect(title()).toBe("Talk m2");
  await press("k");
  expect([title(), card().textContent?.includes("Marked read")]).toEqual(["Talk m1", true]);
  await press("Escape", dialog());
  expect([walkOpen.value, posts.length, inboxUnread.value]).toEqual([false, 2, 1]);
});

it("tells the Portal when the page goes, and says so when it is too late to take it back", async () => {
  await start(said("m1", 40), said("m2", 30));
  await press("e");
  act(() => { window.dispatchEvent(new Event("pagehide")); });
  expect(posts).toHaveLength(1);
  expect(vi.mocked(api.portal).mock.calls.at(-1)?.[4]).toEqual({ keepalive: true });
  await press("u");
  expect(toasts.value.at(-1)?.text).toContain("can't be undone");
  expect(inboxUnread.value).toBe(1);
});

it("snoozes by number, and brings it back with the same key as everything else", async () => {
  await start(said("m1", 40), said("m2", 30));
  await press("s");
  expect(dialog().querySelector(".walk-until")?.textContent).toContain("In an hour");
  await press("1");
  expect([title(), (kept[SNOOZES_KEY] as unknown[]).length]).toEqual(["Talk m2", 1]);
  await press("s"); await press("Escape");
  expect([walkOpen.value, dialog().querySelector(".walk-until")]).toEqual([true, null]);
  await press("u");
  expect([title(), kept[SNOOZES_KEY], inboxUnread.value]).toEqual(["Talk m1", [], 2]);
});

it("replies with the row's own box, whose keys are its own, and counts it once it went", async () => {
  await start(said("m1", 40), said("m2", 30));
  await press("r");
  let box = must(card().querySelector("textarea"));
  expect(document.activeElement).toBe(box);
  await press("e", box);
  expect(title()).toBe("Talk m1");
  // Escape leaves the box, not the cards.
  await press("Escape", box);
  expect([walkOpen.value, card().querySelector("textarea"), document.activeElement]).toEqual([true, null, card()]);
  await press("r");
  box = must(card().querySelector("textarea"));
  act(() => { box.value = "On my way"; box.dispatchEvent(new Event("input", { bubbles: true })); });
  await press("Enter", box);
  expect(posts.filter((p) => p.endsWith("/messages"))).toHaveLength(1);
  expect(title()).toBe("Talk m2");
  await press("e");
  expect(card().textContent).toContain("1 read, 1 answered.");
});

it("lets what arrives join at the end while the card in front stays", async () => {
  await start(said("m1", 40), said("m2", 30));
  served = [said("m3", 60), said("m4", 50, { conversationId: "cv_m1", title: "Talk m1" }), ...served];
  await act(() => refreshInbox()); await settle();
  expect([title(), place(), card().querySelector(".walk-said")?.textContent]).toEqual(["Talk m1", "1 of 4", "First line\nsecond m1"]);
});

it("opens the thing itself with Enter, and shows the keys with a question mark", async () => {
  await start(given("g1", 5), said("m1", 4));
  await press("?");
  expect(card().textContent).toContain("Snooze, then pick a time by its number");
  await press("Escape");
  expect(title()).toBe("Card g1");
  await press("Enter");
  expect([walkOpen.value, opened.view.mock.calls[0]?.[0].appId, inboxUnread.value]).toEqual([false, "dev.mini.teamboard", 1]);
});

it("covers the words while presenting, and says when nothing is unread", async () => {
  presenting.value = true;
  await start(said("m1", 40));
  expect(dialog().textContent).toContain("Hidden while others may be looking");
  expect(dialog().textContent).not.toContain("Talk m1");
  act(() => button("Show it").click()); await settle();
  expect(title()).toBe("Talk m1");
  act(closeWalk); presenting.value = false;
  await start();
  expect(dialog().textContent).toContain("Nothing is unread");
});

it("is offered in the inbox from three unread on, and gives the keyboard back to the bell", async () => {
  await start(said("m1", 40), said("m2", 30));
  act(closeWalk);
  act(() => { inboxOpen.value = true; }); await settle();
  const offer = () => [...document.querySelectorAll<HTMLButtonElement>(".inbox button")].find((b) => b.textContent === "Go through them");
  expect(offer()).toBeUndefined();
  served = [...served, said("m3", 20)];
  await act(() => refreshInbox()); await settle();
  act(() => offer()?.click()); await settle();
  expect([walkOpen.value, inboxOpen.value]).toEqual([true, false]);
  await press("Escape", dialog());
  expect(document.activeElement?.getAttribute("aria-label")).toContain("Inbox");
});
