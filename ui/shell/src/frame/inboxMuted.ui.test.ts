// @vitest-environment happy-dom
// Muting in the inbox: a row's Mute, the Muted group, and what the count, the announcement and the focus dot leave out.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import type { OrgNotification } from "@mini/types";
import { HostError, api } from "../api/client";
import * as say from "../state/announce";
import { inboxHeard, inboxItems, inboxOpen, inboxUnread, refreshInbox, wireInbox } from "../state/inbox";
import { toItems } from "../state/inboxLogic";
import { MUTES_KEY } from "../state/inboxMuteLogic";
import { mutes, wireMutes } from "../state/inboxMutes";
import { contexts, eventTaps, toasts } from "../state/store";
import { must } from "../testSupport";
import { InboxButton } from "./Inbox";

const base = { sender: "Ana", workspaceId: "ws_1", projectId: "p_1", readAt: null };
const said = (id: string, conversationId: string, title: string, createdAt: number): OrgNotification => ({ ...base, id, kind: "message", conversationId, messageId: `ms_${id}`, title, body: "@{user:u} look", createdAt });
const given = (id: string, createdAt: number) => ({ ...base, id, kind: "task_assigned", taskId: "t_1", assignee: "user:u", title: "Ship it", body: "", createdAt }) as unknown as OrgNotification;

let root: HTMLElement;
let served: OrgNotification[];
let kept: Record<string, unknown>;
const panel = () => must(document.querySelector<HTMLElement>('[role="dialog"][aria-label="Inbox"]'));
const row = (id: string) => panel().querySelector<HTMLElement>(`[data-inbox-row$="${id}"]`);
const buttons = (where: ParentNode) => [...where.querySelectorAll<HTMLButtonElement>("button")];
const button = (where: ParentNode, words: string) => must(buttons(where).find((b) => b.textContent === words || b.getAttribute("aria-label") === words) ?? null);
const muted = () => document.getElementById("inbox-muted")?.closest<HTMLElement>(".inbox-aside") ?? null;
const settle = async () => { for (let i = 0; i < 10; i++) await new Promise((r) => setTimeout(r, 4)); };
const click = async (el: HTMLElement) => { act(() => el.click()); await settle(); };
const show = async (...notes: OrgNotification[]) => {
  served = notes; inboxItems.value = toItems("acct_1", "org_1", "Acme", notes);
  act(() => render(h(InboxButton, {}), root));
  act(() => { inboxOpen.value = true; });
  await settle();
};
const choose = async (id: string, name: string, words: string) => { await click(button(must(row(id)), `Snooze or mute ${name}`)); await click(button(must(row(id)), words)); };

beforeEach(() => {
  root = document.createElement("div"); document.body.appendChild(root); kept = {}; served = [];
  vi.spyOn(api, "portal").mockImplementation((async (_a: string, method: string) => (method === "GET" ? { notifications: served } : {})) as unknown as typeof api.portal);
  vi.spyOn(api, "coreSettings").mockImplementation(async () => kept);
  vi.spyOn(api, "saveCoreSettings").mockImplementation((async (s: Record<string, unknown>) => { kept = { ...kept, ...s }; }) as unknown as typeof api.saveCoreSettings);
  contexts.value = { local: [], active: { account: "acct_1", org: "org_1" }, accounts: [{ id: "acct_1", portalUrl: "https://p.example", user: { id: "u", email: "", name: "U" }, orgs: [{ id: "org_1", name: "Acme", role: "member", workspaces: [{ id: "acct_1/ws_1", name: "Design", projects: [{ id: "p_1", name: "Launch" }] }] }] }] } as unknown as typeof contexts.value;
});
afterEach(() => { act(() => { inboxOpen.value = false; render(null, root); }); root.remove(); contexts.value = null; inboxItems.value = []; mutes.value = []; toasts.value = []; vi.restoreAllMocks(); });

it("mutes an item from its row: it leaves the list and the count, and waits under Muted", async () => {
  await show(said("n1", "cv_1", "general", 10), said("n2", "cv_2", "random", 5));
  expect(inboxUnread.value).toBe(2);
  expect(muted()).toBeNull();
  await choose("n1", "general", "Mute this conversation");
  expect(row("n1")).toBeNull();
  expect(inboxUnread.value).toBe(1);
  expect((kept[MUTES_KEY] as { id: string }[]).map((m) => m.id)).toEqual(["cv_1"]);
  expect(must(muted()).querySelector("button")?.textContent).toBe("Muted · 1 update");
  expect((document.activeElement as HTMLElement | null)?.dataset.inboxRow).toContain("n2");
  // The Undo in the notice brings it back.
  act(() => toasts.value.at(-1)?.onAction?.());
  await settle();
  expect(row("n1")).not.toBeNull();
  expect(muted()).toBeNull();
});

it("offers what to mute in the row, and Escape leaves the inbox open", async () => {
  await show(said("n1", "cv_1", "general", 10));
  await click(button(must(row("n1")), "Snooze or mute general"));
  expect(document.activeElement?.textContent).toBe("In an hour");
  act(() => { document.activeElement?.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })); });
  await settle();
  expect(row("n1")?.querySelector("fieldset")).toBeNull();
  expect(document.activeElement).toBe(row("n1"));
});

it("mutes everything in a project, and still shows what is given to the person", async () => {
  await show(said("n1", "cv_1", "general", 10), given("n3", 4));
  await choose("n1", "general", "Mute all in Launch");
  expect(row("n1")).toBeNull();
  expect(row("n3")).not.toBeNull();
  expect(inboxUnread.value).toBe(1);
  // From the row that still shows, its Mute offers to take it away.
  await choose("n3", "Ship it", "Unmute all in Launch");
  expect(row("n1")).not.toBeNull();
});

it("shows the Muted group when nothing else is there, and ends a mute from it", async () => {
  await show(said("n1", "cv_1", "general", 10));
  await choose("n1", "general", "Mute this conversation");
  expect(panel().textContent).toContain("No notifications yet");
  const m = must(muted());
  await click(must(m.querySelector("button")));
  expect(m.textContent).toContain("Ana mentioned you");
  await click(button(m, "Unmute general"));
  expect(muted()).toBeNull();
  expect((document.activeElement as HTMLElement | null)?.dataset.inboxRow).toContain("n1");
});

it("puts the row back when the mute could not be kept", async () => {
  await show(said("n1", "cv_1", "general", 10));
  vi.mocked(api.saveCoreSettings).mockRejectedValue(new HostError(500, { error: "disk full" } as never));
  await choose("n1", "general", "Mute this conversation");
  expect(row("n1")).not.toBeNull();
  expect(mutes.value).toEqual([]);
  expect(toasts.value.at(-1)?.text).toContain("Could not change what is muted.");
});

it("does not read out what arrives on something muted", async () => {
  const aloud = vi.spyOn(say, "announce");
  await show(said("n1", "cv_1", "general", 10));
  await choose("n1", "general", "Mute this conversation");
  act(() => { inboxOpen.value = false; });
  await refreshInbox();
  aloud.mockClear();
  served = [...served, said("n5", "cv_1", "general", 20)];
  await refreshInbox();
  expect(aloud).not.toHaveBeenCalled();
  expect(inboxHeard.value).toEqual([]);
  served = [...served, given("n6", 30)];
  await refreshInbox();
  expect(aloud).toHaveBeenCalledTimes(1);
  expect(String(aloud.mock.calls[0][0])).not.toContain("general");
});

it("follows a mute made in another window", async () => {
  wireMutes();
  await settle();
  await show(said("n1", "cv_1", "general", 10));
  kept = { [MUTES_KEY]: [{ account: "acct_1", org: "org_1", kind: "conversation", id: "cv_1", title: "general", at: 1 }] };
  act(() => { for (const tap of eventTaps) tap({ type: "settings.changed", keys: [MUTES_KEY] } as never); });
  await settle();
  expect(row("n1")).toBeNull();
});

it("lets go of a muted name with its place, and reads again when what the person sees changed", async () => {
  await show(said("n1", "cv_1", "general", 10), said("n2", "cv_2", "random", 5));
  await choose("n1", "general", "Mute this conversation");
  expect(must(muted()).textContent).toContain("general");
  // They were taken out of the project: the Portal answers without its rows, and nobody touched the inbox.
  served = [];
  act(() => { contexts.value = { ...must(contexts.value), accounts: must(contexts.value).accounts.map((a) => ({ ...a, orgs: a.orgs.map((o) => ({ ...o, workspaces: o.workspaces.map((w) => ({ ...w, projects: [] })) })) })) }; });
  expect(muted()).toBeNull();
  wireInbox();
  await settle();
  for (const type of ["contexts.changed", "portal.resync", "events.lagged"]) {
    const before = vi.mocked(api.portal).mock.calls.length;
    for (const tap of eventTaps) tap({ type } as never);
    await new Promise((r) => setTimeout(r, 430));
    expect(vi.mocked(api.portal).mock.calls.length, type).toBeGreaterThan(before);
  }
  expect(inboxItems.value).toEqual([]);
  // The mute itself is kept for when they are back.
  expect((kept[MUTES_KEY] as unknown[]).length).toBe(1);
});
