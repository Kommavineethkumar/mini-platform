// @vitest-environment happy-dom
// Snoozing in the inbox: a row goes away until its time or until something new arrives, and is back as an unread row.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import type { OrgNotification } from "@mini/types";
import { HostError, api } from "../api/client";
import { inboxItems, inboxOpen, inboxUnread, refreshInbox, wireInbox } from "../state/inbox";
import { SNOOZES_KEY } from "../state/inboxSnoozeLogic";
import { snoozes } from "../state/inboxSnoozes";
import { contexts, toasts } from "../state/store";
import { must } from "../testSupport";
import { InboxButton } from "./Inbox";

const HOUR = 3_600_000;
const said = (id: string, conversationId: string, createdAt: number, readAt: number | null = null): OrgNotification =>
  ({ sender: "Ana", workspaceId: null, projectId: null, id, kind: "message", conversationId, messageId: `ms_${id}`, title: conversationId, body: "@{user:u} look", createdAt, readAt }) as unknown as OrgNotification;

let root: HTMLElement, served: OrgNotification[], kept: Record<string, unknown>;
const panel = () => must(document.querySelector<HTMLElement>('[role="dialog"][aria-label="Inbox"]'));
const row = (id: string) => panel().querySelector<HTMLElement>(`[data-inbox-row$="${id}"]`);
const button = (where: ParentNode, words: string) => must([...where.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent === words || b.getAttribute("aria-label") === words) ?? null);
const later = async (ms: number) => { await act(async () => { await vi.advanceTimersByTimeAsync(ms); }); };
const click = async (el: HTMLElement) => { act(() => el.click()); await later(60); };
const press = async (key: string) => { act(() => { must(document.activeElement).dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true })); }); await later(60); };
const open = async (on: boolean) => { act(() => { inboxOpen.value = on; }); await later(60); };
const show = async (...notes: OrgNotification[]) => { served = notes; await refreshInbox(); act(() => render(h(InboxButton, {}), root)); await open(true); };
const reads = () => vi.mocked(api.portal).mock.calls.filter((c) => c[1] === "POST").length;

beforeEach(async () => {
  vi.useFakeTimers({ now: new Date(2026, 11, 23, 10, 0).getTime() });
  root = document.createElement("div"); document.body.appendChild(root); kept = {}; served = []; toasts.value = [];
  vi.spyOn(document, "hasFocus").mockReturnValue(true);
  vi.spyOn(api, "portal").mockImplementation((async (_a: string, method: string) => (method === "GET" ? { notifications: served } : {})) as unknown as typeof api.portal);
  vi.spyOn(api, "coreSettings").mockImplementation(async () => kept);
  vi.spyOn(api, "saveCoreSettings").mockImplementation((async (s: Record<string, unknown>) => { kept = { ...kept, ...s }; }) as unknown as typeof api.saveCoreSettings);
  contexts.value = { local: [], active: { account: "a", org: "o" }, accounts: [{ id: "a", portalUrl: "", user: { id: "u", email: "", name: "U" }, orgs: [{ id: "o", name: "Acme", role: "member", workspaces: [] }] }] } as unknown as typeof contexts.value;
  wireInbox();
  await later(0);
});
afterEach(() => { act(() => { inboxOpen.value = false; render(null, root); }); root.remove(); contexts.value = null; inboxItems.value = []; snoozes.value = []; toasts.value = []; vi.restoreAllMocks(); vi.useRealTimers(); });

it("puts a row away by keyboard and brings it back at its time, with one notice", async () => {
  await show(said("n1", "general", 10), said("n2", "random", 5));
  row("n1")?.focus();
  await press("s");
  expect(document.activeElement?.textContent).toBe("In an hour");
  await click(button(must(row("n1")), "In an hour"));
  expect([row("n1"), inboxUnread.value]).toEqual([null, 1]);
  expect((document.activeElement as HTMLElement).dataset.inboxRow).toContain("n2");
  expect(toasts.value.at(-1)?.text).toBe("Snoozed general until 11:00");
  expect(kept[SNOOZES_KEY]).toHaveLength(1);
  expect(panel().textContent).toContain("Snoozed · 1");
  await open(false); toasts.value = [];
  await later(HOUR - 60_000);
  expect(toasts.value).toEqual([]);
  await later(60_000);
  expect([toasts.value.map((t) => t.text), inboxUnread.value]).toEqual([["general is back"], 2]);
  await open(true);
  expect(row("n1")?.textContent).toContain("back from snooze");
  // Marking it read is the end of it.
  row("n1")?.focus();
  await press("m");
  expect([inboxUnread.value, kept[SNOOZES_KEY]]).toEqual([1, []]);
  expect(row("n1")?.textContent).not.toContain("back from snooze");
});

it("snoozes something already read, and it is unread when it is back", async () => {
  await show(said("n1", "general", 10, 11));
  await click(button(must(row("n1")), "Snooze or mute general"));
  await click(button(must(row("n1")), "Snooze: Tomorrow, 9:00 AM"));
  expect(panel().textContent).toContain("All clear for now");
  await later(23 * HOUR);
  expect([row("n1")?.classList.contains("unread"), inboxUnread.value]).toEqual([true, 1]);
  const before = reads();
  await click(button(must(row("n1")), "Mark read"));
  // The Portal had it as read already.
  expect([inboxUnread.value, reads()]).toEqual([0, before]);
});

it("is back at once when something new arrives, or when asked for", async () => {
  await show(said("n1", "general", 10), said("n2", "random", 5));
  for (const id of ["n1", "n2"]) { await click(button(must(row(id)), `Snooze or mute ${id === "n1" ? "general" : "random"}`)); await click(button(must(row(id)), "Tonight")); }
  expect(inboxUnread.value).toBe(0);
  served = [...served, said("n3", "general", 20)];
  await act(() => refreshInbox()); await later(60);
  expect([row("n3")?.textContent?.includes("2 updates"), inboxUnread.value]).toEqual([true, 1]);
  await click(must(panel().querySelector<HTMLElement>("#inbox-snoozed button") ?? panel().querySelector<HTMLElement>(".inbox-aside button")));
  expect(panel().textContent).toContain("Tonight · Ana mentioned you in");
  await click(button(panel(), "Bring back random"));
  expect([inboxUnread.value, panel().querySelector(".inbox-aside")]).toEqual([2, null]);
});

it("puts the row back when it could not be kept", async () => {
  await show(said("n1", "general", 10));
  vi.mocked(api.saveCoreSettings).mockRejectedValue(new HostError(500, { error: "disk full" } as never));
  await click(button(must(row("n1")), "Snooze or mute general"));
  await click(button(must(row("n1")), "Tonight"));
  expect(row("n1")).not.toBeNull();
  expect(toasts.value.at(-1)?.text).toContain("Could not change what is snoozed.");
});

it("the opened list of what is snoozed stays open as a row is brought back, and the words for nothing left arrive only once something was there", async () => {
  await show(said("n1", "general", 10), said("n2", "random", 5));
  for (const id of ["n1", "n2"]) {
    const title = id === "n1" ? "general" : "random";
    await click(button(must(row(id)), `Snooze or mute ${title}`));
    await click(button(must(row(id)), "Snooze: Tomorrow, 9:00 AM"));
  }
  const calm = () => [...panel().querySelectorAll<HTMLElement>(".inbox-body > div")].find((el) => el.textContent?.includes("All clear for now"));
  expect(calm()?.className).toBe("mini-settle-sm");
  const group = () => must(document.getElementById("inbox-snoozed"));
  expect(group().classList.contains("came")).toBe(true);
  const fold = () => must(document.querySelector<HTMLElement>("#inbox-snoozed [aria-expanded]"));
  await click(fold());
  expect(fold().getAttribute("aria-expanded")).toBe("true");
  await click(button(panel(), "Bring back general"));
  expect(row("n1")).not.toBeNull();
  expect(fold().getAttribute("aria-expanded")).toBe("true");
  await click(button(must(row("n1")), "Snooze or mute general"));
  await click(button(must(row("n1")), "Snooze: Tomorrow, 9:00 AM"));
  await open(false);
  await open(true);
  expect(calm()?.className).toBe("");
  expect(group().classList.contains("came")).toBe(false);
});
