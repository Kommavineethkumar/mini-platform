// @vitest-environment happy-dom
// Finding rows in the inbox, and doing one thing to several of them, with one Undo.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import type { OrgNotification } from "@mini/types";
import { api } from "../api/client";
import { flushReads, inboxItems, inboxOpen, inboxUnread, refreshInbox, wireInbox } from "../state/inbox";
import { MUTES_KEY } from "../state/inboxMuteLogic";
import { mutes } from "../state/inboxMutes";
import { snoozes } from "../state/inboxSnoozes";
import { contexts, toasts } from "../state/store";
import { must } from "../testSupport";
import { InboxButton } from "./Inbox";

const base = { workspaceId: null, projectId: null, readAt: null };
const said = (n: number, sender = "Ana"): OrgNotification => ({ ...base, sender, id: `m${n}`, kind: "message", conversationId: `cv_${n}`, messageId: `ms_${n}`, title: `Talk ${n}`, body: "@{user:u} look", createdAt: 100 - n }) as unknown as OrgNotification;
const given = (n: number): OrgNotification => ({ ...base, sender: "Ben", id: `g${n}`, kind: "task_assigned", taskId: `t_${n}`, assignee: "user:u", title: `Card ${n}`, body: "", createdAt: 50 - n }) as unknown as OrgNotification;

let root: HTMLElement, served: OrgNotification[], posts: number, kept: Record<string, unknown>;
const panel = () => must(document.querySelector<HTMLElement>('[role="dialog"][aria-label="Inbox"]'));
const rows = () => [...panel().querySelectorAll<HTMLElement>("[data-inbox-row]")].filter((r) => !r.closest("[data-exit]"));
const names = () => rows().map((r) => r.dataset.inboxRow?.split("\u0000").at(-1));
const button = (words: string) => must([...panel().querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent === words || b.getAttribute("aria-label") === words) ?? null);
const later = async (ms = 60) => { await act(async () => { await vi.advanceTimersByTimeAsync(ms); }); };
const press = async (key: string, o: KeyboardEventInit = {}) => { act(() => { must(document.activeElement).dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true, ...o })); }); await later(); };
const show = async (...notes: OrgNotification[]) => { served = notes; await refreshInbox(); act(() => render(h(InboxButton, {}), root)); act(() => { inboxOpen.value = true; }); await later(); };

beforeEach(async () => {
  vi.useFakeTimers({ now: new Date(2026, 11, 23, 10, 0).getTime() });
  root = document.createElement("div"); document.body.appendChild(root); posts = 0; kept = {}; toasts.value = [];
  vi.spyOn(document, "hasFocus").mockReturnValue(true);
  vi.spyOn(api, "portal").mockImplementation((async (_a: string, method: string) => { if (method === "POST") posts += 1; return method === "GET" ? { notifications: served } : {}; }) as unknown as typeof api.portal);
  vi.spyOn(api, "coreSettings").mockImplementation(async () => kept);
  vi.spyOn(api, "saveCoreSettings").mockImplementation((async (s: Record<string, unknown>) => { kept = { ...kept, ...s }; }) as unknown as typeof api.saveCoreSettings);
  contexts.value = { local: [], active: { account: "a", org: "o" }, accounts: [{ id: "a", portalUrl: "", user: { id: "u", email: "", name: "U" }, orgs: [{ id: "o", name: "Acme", role: "member", workspaces: [] }] }] } as unknown as typeof contexts.value;
  wireInbox();
  await later(0);
});
afterEach(() => { act(() => { inboxOpen.value = false; render(null, root); }); root.remove(); flushReads(); contexts.value = null; inboxItems.value = []; snoozes.value = []; mutes.value = []; toasts.value = []; vi.restoreAllMocks(); vi.useRealTimers(); });

it("finds by words and by kind, and has no box while the list is short", async () => {
  await show(said(1), said(2));
  expect(panel().querySelector(".inbox-find")).toBeNull();
  await press("/");
  const box = must(panel().querySelector<HTMLInputElement>(".inbox-find input"));
  expect(document.activeElement).toBe(box);
  await press("Escape");
  expect([inboxOpen.value, panel().querySelector(".inbox-find"), document.activeElement === rows()[0]]).toEqual([true, null, true]);
  served = [said(1), said(2), said(3, "Zoe"), said(4), said(5), given(1), given(2)];
  await act(() => refreshInbox()); await later();
  const type = async (words: string) => { const el = must(panel().querySelector<HTMLInputElement>(".inbox-find input")); act(() => { el.value = words; el.dispatchEvent(new Event("input", { bubbles: true })); }); await later(); };
  await type("zoe");
  expect(names()).toEqual(["m3"]);
  await type("nobody");
  expect(panel().textContent).toContain("Nothing matches");
  await act(async () => button("Clear the search").click()); await later();
  expect(names()).toHaveLength(7);
  act(() => must([...panel().querySelectorAll<HTMLButtonElement>(".inbox-chips button")].find((b) => b.textContent?.startsWith("Tasks")) ?? null).click()); await later();
  expect(names()).toEqual(["g1", "g2"]);
});

it("marks a range read, tells the Portal after the time for Undo, and takes it back before", async () => {
  await show(said(1), said(2), said(3), said(4));
  expect(document.activeElement).toBe(rows()[0]);
  await press("x"); await press("ArrowDown", { shiftKey: true }); await press("ArrowDown", { shiftKey: true });
  expect(panel().querySelector(".inbox-several-n")?.textContent).toBe("3 selected");
  await press("m");
  expect([inboxUnread.value, posts, toasts.value.at(-1)?.text, panel().querySelector(".inbox-several")]).toEqual([1, 0, "Marked 3 things read", null]);
  await act(async () => { toasts.value.at(-1)?.onAction?.(); }); await later();
  expect([inboxUnread.value, posts]).toEqual([4, 0]);
  rows()[0].focus();
  await press("a", { ctrlKey: true }); await press("m");
  await later(20_000);
  expect([inboxUnread.value, posts]).toEqual([0, 4]);
});

it("snoozes and mutes what is ticked, and Escape lets go of the ticks before it closes the inbox", async () => {
  await show(said(1), said(2), said(3));
  await press("x"); await press("Escape");
  expect([inboxOpen.value, panel().querySelector(".inbox-several")]).toEqual([true, null]);
  await press("x"); await press("ArrowDown"); await press("x"); await press("s");
  await act(async () => button("Snooze: Tonight, 6:00 PM").click()); await later();
  expect([names(), toasts.value.at(-1)?.text]).toEqual([["m3"], "Snoozed 2 things until tonight"]);
  await act(async () => { toasts.value.at(-1)?.onAction?.(); }); await later();
  expect(names()).toHaveLength(3);
  rows()[0].focus(); await press("x"); await press("ArrowDown", { shiftKey: true });
  await act(async () => button("Mute").click()); await later();
  expect([(kept[MUTES_KEY] as unknown[]).length, names()]).toEqual([2, ["m3"]]);
});
