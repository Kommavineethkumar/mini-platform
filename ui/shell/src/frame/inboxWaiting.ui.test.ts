// @vitest-environment happy-dom
// What waits on the reader is its own group, first, and "Mark all read" on New leaves it alone.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import type { OrgNotification } from "@mini/types";
import { api } from "../api/client";
import { inboxItems, inboxOpen, inboxUnread, markInboxRead } from "../state/inbox";
import { bellWaiting, setBellWaiting } from "../state/inboxBell";
import { toItems } from "../state/inboxLogic";
import { contexts } from "../state/store";
import { must } from "../testSupport";
import { InboxButton } from "./Inbox";

const base = { sender: "Ana", workspaceId: null, projectId: null, readAt: null, body: "" };
const said = (id: string, createdAt: number) => ({ ...base, id, kind: "message", conversationId: `cv_${id}`, messageId: `ms_${id}`, title: "general", body: "@{user:u} look", createdAt }) as unknown as OrgNotification;
const given = (id: string, createdAt: number) => ({ ...base, id, kind: "task_assigned", taskId: `t_${id}`, assignee: "user:u", title: `Card ${id}`, createdAt }) as unknown as OrgNotification;

let root: HTMLElement;
const panel = () => must(document.querySelector<HTMLElement>('[role="dialog"][aria-label="Inbox"]'));
const order = () => [...panel().querySelectorAll<HTMLElement>("[data-inbox-row]")].map((r) => r.dataset.inboxRow?.split("\u0000").at(-1));
const settle = async () => { for (let i = 0; i < 10; i++) await new Promise((r) => setTimeout(r, 4)); };

beforeEach(() => {
  root = document.createElement("div"); document.body.appendChild(root);
  const notes = [said("m1", 40), said("m2", 30), given("g1", 5), given("g2", 4)];
  vi.spyOn(api, "portal").mockImplementation((async (_a: string, method: string) => (method === "GET" ? { notifications: notes } : {})) as unknown as typeof api.portal);
  vi.spyOn(api, "coreSettings").mockImplementation(async () => ({}));
  contexts.value = { local: [], active: { account: "a", org: "o" }, accounts: [{ id: "a", portalUrl: "", user: { id: "u", email: "", name: "U" }, orgs: [{ id: "o", name: "Acme", role: "member", workspaces: [] }] }] } as unknown as typeof contexts.value;
  inboxItems.value = toItems("a", "o", "Acme", notes);
});
afterEach(() => { act(() => { inboxOpen.value = false; render(null, root); }); root.remove(); contexts.value = null; inboxItems.value = []; vi.restoreAllMocks(); });

it("leads with what waits on the reader, and marking all read clears only the news", async () => {
  act(() => render(h(InboxButton, {}), root));
  act(() => { inboxOpen.value = true; });
  await settle();
  expect(order()).toEqual(["g1", "g2", "m1", "m2"]);
  const all = [...panel().querySelectorAll("button")].filter((b) => b.textContent === "Mark all read");
  expect(all).toHaveLength(1);
  act(() => all[0].click());
  await settle();
  expect(inboxUnread.value).toBe(2);
  expect(inboxItems.value.filter((i) => i.note.readAt === null).map((i) => i.note.id).sort()).toEqual(["g1", "g2"]);
});

it("counts only what waits on the reader when they choose that, and still lists the rest", async () => {
  const save = vi.spyOn(api, "saveCoreSettings").mockResolvedValue({} as never);
  act(() => render(h(InboxButton, {}), root));
  const bell = () => must(root.querySelector("button")).getAttribute("aria-label");
  expect(bell()).toBe("Inbox, 4 unread");
  await act(async () => { await setBellWaiting(true); });
  expect(save).toHaveBeenCalledWith({ "inbox.bellWaiting": true });
  expect(bell()).toBe("Inbox, 2 waiting on you");
  act(() => { inboxOpen.value = true; });
  await settle();
  expect(order()).toEqual(["g1", "g2", "m1", "m2"]);
  // Not kept, so it is as it was.
  save.mockRejectedValue(new Error("offline"));
  await act(async () => { await setBellWaiting(false); });
  expect(bellWaiting.value).toBe(true);
  bellWaiting.value = false;
});

it("shows what a teammate asks about work that was given, in the row of that work, and it leads once the work is answered", async () => {
  const asked = { ...base, id: "q1", sender: "Mina", kind: "task", taskId: "t_g1", commentId: "c1", title: "Card g1", body: "@{user:u} the 14th is free, shall I book it?", createdAt: 50 } as unknown as OrgNotification;
  inboxItems.value = toItems("a", "o", "Acme", [given("g1", 5), asked]);
  vi.mocked(api.portal).mockImplementation((async (_a: string, method: string) => (method === "GET" ? { notifications: [given("g1", 5), asked] } : {})) as unknown as typeof api.portal);
  act(() => render(h(InboxButton, {}), root));
  act(() => { inboxOpen.value = true; });
  await settle();
  const row = () => must(panel().querySelector<HTMLElement>("[data-inbox-row]"));
  expect(row().querySelector(".inbox-line")?.textContent).toBe("Ana assigned you");
  expect(row().querySelector(".inbox-said")?.textContent).toBe("Mina The 14th is free, shall I book it?");
  await act(async () => { await markInboxRead(must(inboxItems.value.find((i) => i.note.id === "g1")).key, 5); });
  await settle();
  expect(row().querySelector(".inbox-line")?.textContent).toBe("Mina asked you in");
});
