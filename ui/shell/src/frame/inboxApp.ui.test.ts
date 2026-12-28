// @vitest-environment happy-dom
// What a made app sends to the inbox, as a person chooses it: only what is for them, everything, or nothing. Sara's Mini, with
// her team against the small stand-in for the Portal (state/recordPeople.fixture.ts).
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import type { OrgNotification } from "@mini/types";

const kept = vi.hoisted(() => ({ settings: {} as Record<string, unknown>, served: [] as unknown[], reads: [] as string[], refuse: false }));
vi.mock("../api/client", async (orig) => {
  const m = await orig<typeof import("../api/client")>(), w = await import("../state/recordPeople.fixture");
  return { ...m, req: w.req, api: { ...m.api,
    portal: async (by: string, method: string, path: string, body?: Record<string, unknown>) => (/notifications/.test(path) ? (method === "GET" ? { notifications: kept.served } : (kept.reads.push(path), {})) : w.portal(by, method, path, body)),
    actions: async () => w.world.apps, coreSettings: async () => kept.settings,
    saveCoreSettings: async (s: Record<string, unknown>) => { if (kept.refuse) throw new Error("no"); kept.settings = { ...kept.settings, ...s }; },
  } };
});

import * as say from "../state/announce";
import { inboxItems, inboxOpen, inboxUnread, refreshInbox, wireInbox } from "../state/inbox";
import { appChoices, appReaches, chooseApp, choosingApp, madeRead, setLevel } from "../state/inboxApps";
import { APPS_KEY, APPS_READ_KEY } from "../state/inboxAppsLogic";
import { APP, KEY, newWorld, rest, TEAM, tree, world, write } from "../state/recordPeople.fixture";
import { apps, contexts, eventTaps, layout, status, toasts } from "../state/store";
import { must } from "../testSupport";
import { InboxButton } from "./Inbox";
import { InboxAppDialog } from "./InboxAppDialog";

const AT = { account: "sara", org: "org", app: APP, name: "Leads" };
let root: HTMLElement;
const panel = () => must(document.querySelector<HTMLElement>('[role="dialog"][aria-label="Inbox"]'));
const text = () => panel().textContent ?? "";
const rows = () => [...panel().querySelectorAll<HTMLElement>("[data-inbox-row]")];
const button = (where: ParentNode, words: string) => must([...where.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent === words || b.getAttribute("aria-label") === words) ?? null);
const settle = async (ms = 0) => { await act(async () => { await rest(ms); }); };
const click = async (el: HTMLElement) => { act(() => el.click()); await settle(50); };
/** Everything that happened is told to Sara's window. */
const tell = async () => { const news = world.events.slice(world.seen.window ?? 0); world.seen.window = world.events.length; for (const { by, ev } of news) for (const t of eventTaps) t({ ...ev, account: "sara", mine: by === "sara" } as never); await settle(700); };
const lead = async (by: string, id: string, name: string) => { write(by, APP, `${TEAM}.t-leads`, [{ op: "set", id, value: { name, stage: "New", createdAt: Date.now(), addedBy: world.names[by], addedById: by } }]); await tell(); };
const share = (on: boolean) => write("ben", APP, `${TEAM}.sharing`, [{ op: "set", id: "sharing", value: { on, by: "ben" } }]);
const comment = async (by: string, id: string, words: string) => { write(by, APP, `${TEAM}.comments`, [{ op: "set", id, value: { t: "leads", r: "r1", text: words, by: world.names[by] } }]); await tell(); };
const named = (id: string, over: object = {}) => ({ id, kind: "message", conversationId: "cnv_1", messageId: `m_${id}`, title: `comments:${APP}:${KEY}`, sender: "Ben Ode", body: "@{user:sara} can you call them?", workspaceId: "ws", projectId: null, createdAt: Date.now(), readAt: null, ...over }) as unknown as OrgNotification;
const serve = async (...n: OrgNotification[]) => { kept.served = n; await act(async () => { await refreshInbox(); await rest(); }); };
const dialog = () => must([...document.querySelectorAll<HTMLElement>('[role="dialog"]')].find((d) => d.textContent?.includes("What Leads sends you")) ?? null);

beforeEach(async () => {
  vi.useFakeTimers({ now: Date.parse("2026-03-04T10:00:00Z") }); newWorld(); share(true); Object.assign(kept, { settings: {}, served: [], reads: [], refuse: false });
  root = document.createElement("div"); document.body.appendChild(root);
  status.value = "online" as never; toasts.value = []; appChoices.value = []; madeRead.value = {}; inboxItems.value = [];
  apps.value = [{ id: APP, enabled: true, manifest: { id: APP, name: "Leads", views: [{ id: "main", title: "Leads", slots: ["pane"] }] } }] as never;
  contexts.value = tree();
  wireInbox();
  for (const t of eventTaps) t({ type: "apps.changed" } as never); // what an earlier test's apps share is forgotten
  act(() => render(h("div", {}, h(InboxButton, {}), h(InboxAppDialog, {})), root));
  act(() => { inboxOpen.value = true; });
  await settle(700);
});
afterEach(async () => { act(() => { inboxOpen.value = false; choosingApp.value = null; render(null, root); }); root.remove(); appChoices.value = []; contexts.value = null; inboxItems.value = []; await rest(1000); vi.restoreAllMocks(); vi.useRealTimers(); });

it("sends only what is for the person until they choose: a teammate's new record makes no row", async () => {
  await lead("ben", "r1", "Acme");
  expect(rows()).toHaveLength(0);
  expect(inboxUnread.value).toBe(0);
});

it("everything: a new record and a comment of a teammate are one row about it, counted, read here, and read again after a restart", async () => {
  await setLevel(AT, "all"); await settle(100);
  vi.setSystemTime(Date.now() + 5000);
  const heard = vi.spyOn(say, "announce");
  act(() => { inboxOpen.value = false; });
  await lead("ben", "r1", "Acme");
  await lead("sara", "r2", "Mine");
  expect(inboxUnread.value).toBe(1);
  expect(heard.mock.calls.map(([words]) => words).join(" ")).toContain("Acme");
  await comment("priya", "c-1", "They want a discount");
  act(() => { inboxOpen.value = true; });
  await settle();
  expect(rows()).toHaveLength(1);
  expect(text()).toContain("Priya Shah");
  expect(text()).toContain("They want a discount");
  // Nothing to reply to here, and the Portal is not asked to mark what it does not have.
  expect(rows()[0].querySelector("textarea")).toBeNull();
  await click(button(rows()[0], "Mark read"));
  expect(inboxUnread.value).toBe(0);
  expect(kept.reads).toEqual([]);
  expect(Object.values(kept.settings[APPS_READ_KEY] as Record<string, string[]>)[0]).toHaveLength(2);
  await serve();
  expect(inboxUnread.value).toBe(0);
});

it("everything: ends when the team stops sharing the app's records, and is back when it shares them again", async () => {
  await setLevel(AT, "all"); await settle(100);
  vi.setSystemTime(Date.now() + 5000);
  await lead("ben", "r1", "Acme");
  expect(rows()).toHaveLength(1);
  share(false); await tell();
  expect(rows()).toHaveLength(0);
  expect(inboxUnread.value).toBe(0);
  share(true); await tell();
  expect(rows()).toHaveLength(1);
});

it("everything: a look that starts while another is still reading waits for the same answer", async () => {
  await lead("ben", "r0", "Before");
  await setLevel(AT, "all"); await settle(100);
  vi.setSystemTime(Date.now() + 5000);
  write("ben", APP, `${TEAM}.t-leads`, [{ op: "set", id: "r1", value: { name: "Acme", stage: "New", createdAt: Date.now(), addedBy: "Ben Ode", addedById: "ben" } }]);
  for (const t of eventTaps) t({ type: "portal.resync" } as never);
  await vi.advanceTimersByTimeAsync(600);
  // The choice is written again (the app's tables have a new name, say) in the middle of it.
  appChoices.value = appChoices.value.map((c) => ({ ...c }));
  await settle(700);
  expect(rows()).toHaveLength(1);
});

it("everything: a comment that names the person is the Portal's row alone, and can be answered", async () => {
  await setLevel(AT, "all"); await settle(100);
  vi.setSystemTime(Date.now() + 5000);
  await lead("ben", "r1", "Acme");
  await comment("ben", "c-1", "@Sara can you call them?");
  await serve(named("n1"));
  expect(rows()).toHaveLength(1);
  expect(inboxItems.value.filter((i) => i.note.readAt === null)).toHaveLength(2); // the record that was added, and the Portal's
  expect(text()).toContain("Can you call them?");
});

it("nothing: what names the person leaves the count, waits under Muted, and comes back with one press", async () => {
  await serve(named("n1"));
  expect(inboxUnread.value).toBe(1);
  await click(button(rows()[0], [...rows()[0].querySelectorAll("button")].map((b) => b.getAttribute("aria-label") ?? "").find((l) => l.startsWith("Snooze or mute")) ?? ""));
  await click(button(rows()[0], "Choose what Leads sends you…"));
  expect(inboxOpen.value).toBe(false);
  await settle(50);
  const radios = [...dialog().querySelectorAll<HTMLInputElement>('input[type="radio"]')];
  expect(radios.map((r) => r.checked)).toEqual([true, false, false]);
  await click(radios[2]);
  await click(button(dialog(), "Save"));
  expect(choosingApp.value).toBeNull();
  expect((kept.settings[APPS_KEY] as { level: string }[]).map((c) => c.level)).toEqual(["none"]);
  expect(inboxUnread.value).toBe(0);
  expect(appReaches({ account: "sara", orgId: "org" }, APP)).toBe(false);
  expect(appReaches({ account: "sara", orgId: "org" }, "local.other")).toBe(true);
  act(() => { inboxOpen.value = true; });
  await settle(50);
  expect(rows()).toHaveLength(0);
  expect(text()).toContain("Muted · 1 update");
  await click(must(document.querySelector<HTMLElement>("#inbox-muted")?.closest(".inbox-aside")?.querySelector("button") ?? null));
  expect(text()).toContain("App · 1 update");
  await click(button(panel(), "Change what Leads sends you"));
  await settle(50);
  await click([...dialog().querySelectorAll<HTMLInputElement>('input[type="radio"]')][0]);
  await click(button(dialog(), "Save"));
  expect(inboxUnread.value).toBe(1);
  expect(kept.settings[APPS_KEY]).toEqual([]);
});

it("keeps the choice as it was, and the window open, when it could not be saved", async () => {
  act(() => chooseApp(AT));
  await settle(50);
  kept.refuse = true;
  await click([...dialog().querySelectorAll<HTMLInputElement>('input[type="radio"]')][2]);
  await click(button(dialog(), "Save"));
  expect(dialog()).toBeTruthy();
  expect(appChoices.value).toEqual([]);
  expect(toasts.value.at(-1)?.text).toContain("Could not change what the app sends you.");
});

it("offers no Everything for an app that shares nothing", async () => {
  world.apps = [];
  for (const t of eventTaps) t({ type: "apps.changed" } as never);
  act(() => chooseApp({ ...AT, app: "local.alone" }));
  await settle(50);
  expect([...dialog().querySelectorAll<HTMLInputElement>('input[type="radio"]')].map((r) => r.disabled)).toEqual([false, true, false]);
  expect(dialog().textContent).toContain("This app shares nothing with your team yet.");
});

it("everything: opening a row opens the record in its app, for somebody who may only look too", async () => {
  world.viewers.add("sara"); contexts.value = tree();
  await setLevel(AT, "all"); await settle(700);
  vi.setSystemTime(Date.now() + 5000);
  await lead("ben", "r1", "Acme");
  expect(rows()).toHaveLength(1);
  await click(button(rows()[0], "Open in Leads"));
  expect(inboxOpen.value).toBe(false);
  expect(JSON.stringify(layout.value)).toContain(KEY);
  expect(inboxUnread.value).toBe(0);
});

it("everything: a team that writes without a pause is heard while it writes", async () => {
  await setLevel(AT, "all"); await settle(100);
  vi.setSystemTime(Date.now() + 5000);
  // Each comes sooner than the wait for what comes together.
  for (let i = 0; i < 6; i++) {
    write("ben", APP, `${TEAM}.t-leads`, [{ op: "set", id: `r${i}`, value: { name: `Lead ${i}`, stage: "New", createdAt: Date.now(), addedBy: world.names.ben, addedById: "ben" } }]);
    const news = world.events.slice(world.seen.window ?? 0); world.seen.window = world.events.length;
    for (const { ev } of news) for (const t of eventTaps) t({ ...ev, account: "sara", mine: false } as never);
    await settle(300);
  }
  expect(rows().length).toBeGreaterThan(0);
  await settle(700);
  expect(text()).toContain("6 leads in Leads");
});
