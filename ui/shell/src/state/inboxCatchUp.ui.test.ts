// @vitest-environment happy-dom
// One catch-up on coming back: nothing is said while no window is in front, one notice after a while, one sentence after a moment.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { OrgNotification } from "@mini/types";
import { api } from "../api/client";
import * as say from "./announce";
import { focusDimActive } from "./focusDimSignals";
import { inboxItems, inboxOpen, refreshInbox } from "./inbox";
import { bellWaiting } from "./inboxBell";
import { wireCatchUp } from "./inboxCatchUp";
import { CATCH_UP_AFTER_MS } from "./inboxCatchUpLogic";
import { bindShellHooks } from "./menusCore";
import { contexts, toasts } from "./store";

const note = (id: string, o: Record<string, unknown> = {}) => ({ id, sender: "Ana", kind: "task_assigned", taskId: `t_${id}`, assignee: "user:u", title: `Card ${id}`, body: "", workspaceId: null, projectId: null, readAt: null, createdAt: 5, ...o }) as unknown as OrgNotification;
let served: OrgNotification[], front: boolean, spoken: ReturnType<typeof vi.spyOn>;
const go = (on: boolean) => { front = on; window.dispatchEvent(new Event(on ? "focus" : "blur")); };
const later = (ms: number) => vi.advanceTimersByTimeAsync(ms);
const texts = () => toasts.value.map((t) => t.text);

beforeEach(async () => {
  vi.useFakeTimers({ now: 1_800_000_000_000 });
  front = true; served = [note("1")]; localStorage.clear(); toasts.value = [];
  vi.spyOn(document, "hasFocus").mockImplementation(() => front);
  vi.spyOn(api, "portal").mockImplementation((async () => ({ notifications: served })) as unknown as typeof api.portal);
  spoken = vi.spyOn(say, "announce");
  contexts.value = { local: [], active: { account: "a", org: "o" }, accounts: [{ id: "a", portalUrl: "", user: { id: "u", email: "", name: "U" }, orgs: [{ id: "o", name: "Acme", role: "member", workspaces: [] }] }] } as unknown as typeof contexts.value;
  wireCatchUp();
  await refreshInbox();
});
afterEach(async () => { go(true); await later(1000); inboxOpen.value = false; focusDimActive.value = false; contexts.value = null; inboxItems.value = []; toasts.value = []; vi.restoreAllMocks(); vi.useRealTimers(); });

it("says what came in one notice, once, after a while away", async () => {
  go(false);
  for (const id of ["2", "3"]) { served = [...served, note(id)]; await refreshInbox(); await later(7000); }
  expect(spoken).not.toHaveBeenCalled();
  // This one is only found on the way back: the connection slept.
  served = [...served, note("4", { kind: "task", commentId: "c" })];
  await later(CATCH_UP_AFTER_MS);
  expect(texts()).toEqual([]);
  go(true);
  await later(400);
  expect(texts()).toEqual(["While you were away: 2 things wait on you, and 1 more is new."]);
  toasts.value.at(-1)?.onAction?.();
  expect(inboxOpen.value).toBe(true);
  inboxOpen.value = false; toasts.value = [];
  go(false); go(true);
  await later(400);
  expect(texts()).toEqual([]);
});

it("says it too when the person left and came back while working inside an app", async () => {
  // The browser tells only the app's frame then; the desktop tells the shell (menusCore.ts).
  const w: Parameters<typeof bindShellHooks>[0] = {};
  const hooks = bindShellHooks(w, () => {});
  hooks.windowBlur?.(); // this page still has the keyboard: nobody left
  front = false;
  hooks.windowBlur?.();
  served = [...served, note("2")];
  await refreshInbox();
  await later(CATCH_UP_AFTER_MS);
  expect(texts()).toEqual([]);
  front = true;
  hooks.windowFocus?.();
  await later(400);
  expect(texts()).toHaveLength(1);
  expect(texts()[0]).toContain("While you were away");
});

it("reads it out once after a moment, with no notice", async () => {
  go(false);
  served = [...served, note("2")];
  await refreshInbox();
  await later(20_000);
  go(true);
  await later(400);
  expect(texts()).toEqual([]);
  expect(spoken).toHaveBeenCalledTimes(1);
  expect(String(spoken.mock.calls[0][0])).toContain("Card 2");
});

it("does not call it away when another Mini window was in front", async () => {
  go(false);
  served = [...served, note("2")];
  await later(CATCH_UP_AFTER_MS * 2);
  localStorage.setItem("mini.inbox.here.v1", String(Date.now())); // the other window, left just now
  go(true);
  await later(400);
  expect(texts()).toEqual([]);
});

it("leaves it to the open inbox and to a focus block, and says nothing when nothing came", async () => {
  const away = async () => { go(false); await later(CATCH_UP_AFTER_MS); go(true); await later(400); };
  await away();
  served = [...served, note("2")]; inboxOpen.value = true;
  await away();
  inboxOpen.value = false; served = [...served, note("3")]; focusDimActive.value = true;
  await away();
  expect(texts()).toEqual([]);
});

it("brings up only what waits on the person when the bell counts only that", async () => {
  bellWaiting.value = true;
  go(false);
  served = [...served, note("4", { kind: "task", commentId: "c" })];
  await later(CATCH_UP_AFTER_MS);
  go(true);
  await later(400);
  expect(texts()).toEqual([]);
  go(false);
  served = [...served, note("5"), note("6", { kind: "task", commentId: "d" })];
  await later(CATCH_UP_AFTER_MS);
  go(true);
  await later(400);
  expect(texts()).toEqual(["While you were away, Ana assigned you Card 5."]);
  bellWaiting.value = false;
});
