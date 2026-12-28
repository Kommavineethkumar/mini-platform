// @vitest-environment happy-dom
// "Tell me what is new" on a shared record of a made app, as a person uses it: they choose the record, its changes come to their inbox,
// and they stop. Sara's Mini, with her team against the small stand-in for the Portal (state/recordPeople.fixture.ts).
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";

const kept = vi.hoisted(() => ({ settings: {} as Record<string, unknown>, refuse: false }));
vi.mock("../api/client", async (orig) => {
  const m = await orig<typeof import("../api/client")>(), w = await import("../state/recordPeople.fixture");
  return { ...m, req: w.req, api: { ...m.api,
    portal: async (by: string, method: string, path: string, body?: Record<string, unknown>) => (/notifications/.test(path) ? { notifications: [] } : w.portal(by, method, path, body)),
    actions: async () => w.world.apps, coreSettings: async () => kept.settings,
    saveCoreSettings: async (s: Record<string, unknown>) => { if (kept.refuse) throw new Error("no"); kept.settings = { ...kept.settings, ...s }; },
  } };
});

import { inboxItems, inboxOpen, inboxUnread, markInboxRead, wireInbox } from "../state/inbox";
import { appChoices, madeRead, setLevel } from "../state/inboxApps";
import { FOLLOWS_KEY, NO_FOLLOWS } from "../state/recordFollowLogic";
import { followed, follows } from "../state/recordFollows";
import { recordScope } from "../state/madeRecords";
import { scopeFor } from "../state/collabScope";
import { APP, KEY, newWorld, rest, TEAM, tree, world, write } from "../state/recordPeople.fixture";
import { apps, contexts, eventTaps, status, toasts } from "../state/store";
import { must } from "../testSupport";
import { InboxApps } from "../pages/settings/InboxApps";
import { InboxButton } from "./Inbox";
import { TellMe } from "./TellMe";

let root: HTMLElement;
const panel = () => must(document.querySelector<HTMLElement>('[role="dialog"][aria-label="Inbox"]'));
const text = () => panel().textContent ?? "";
const rows = () => [...panel().querySelectorAll<HTMLElement>("[data-inbox-row]")];
const button = (where: ParentNode, words: string) => must([...where.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent === words || b.getAttribute("aria-label") === words) ?? null);
const settle = async (ms = 0) => { await act(async () => { await rest(ms); }); };
const click = async (el: HTMLElement) => { act(() => el.click()); await settle(50); };
const emit = (ev: object) => { for (const t of eventTaps) t(ev as never); };
/** Everything that happened is told to Sara's window. */
const tell = async () => { const news = world.events.slice(world.seen.window ?? 0); world.seen.window = world.events.length; for (const { by, ev } of news) emit({ ...ev, account: "sara", mine: by === "sara" }); await settle(4000); };
const LEADS = `${TEAM}.t-leads`;
const lead = async (by: string, id: string, value: object) => { write(by, APP, LEADS, [{ op: "set", id, value: { name: "Acme", stage: "New", owner: "", createdAt: 1, addedBy: "Ben Ode", addedById: "ben", ...value } }]); await tell(); };
const share = (on: boolean) => write("ben", APP, `${TEAM}.sharing`, [{ op: "set", id: "sharing", value: { on, by: "ben" } }]);
const item = () => ({ scope: must(recordScope(scopeFor(contexts.peek(), "team"))), appId: APP, key: KEY, title: "Acme" });
const tellMe = () => button(root, "Tell me what is new");
const start = async () => { await click(tellMe()); await settle(100); vi.setSystemTime(Date.now() + 5000); };

beforeEach(async () => {
  vi.useFakeTimers({ now: Date.parse("2026-03-04T10:00:00Z") }); newWorld(); world.keeps = true; share(true); Object.assign(kept, { settings: {}, refuse: false });
  root = document.createElement("div"); document.body.appendChild(root);
  status.value = "online" as never; toasts.value = []; appChoices.value = []; madeRead.value = {}; follows.value = NO_FOLLOWS; inboxItems.value = [];
  apps.value = [{ id: APP, enabled: true, manifest: { id: APP, name: "Leads", views: [{ id: "main", title: "Leads", slots: ["pane"] }] } }] as never;
  contexts.value = tree();
  wireInbox();
  emit({ type: "apps.changed" });
  await lead("ben", "r1", {}); await lead("ben", "r2", { name: "Bolt" });
  act(() => render(h("div", {}, h(InboxButton, {}), h(TellMe, { item: item() }), h(InboxApps, {})), root));
  act(() => { inboxOpen.value = true; });
  await settle(700);
});
afterEach(async () => { act(() => { inboxOpen.value = false; render(null, root); }); root.remove(); follows.value = NO_FOLLOWS; contexts.value = null; inboxItems.value = []; await rest(5000); vi.useRealTimers(); });

it("hears nothing before the person chooses, then what a teammate changes in that record, by its fields, counted once", async () => {
  await lead("ben", "r1", { stage: "Approved" });
  expect(rows()).toHaveLength(0);
  await start();
  expect(tellMe().getAttribute("aria-pressed")).toBe("true");
  expect(toasts.value.at(-1)?.text).toBe("What teammates change in Acme now comes to your inbox");
  await lead("priya", "r1", { stage: "Needs changes", owner: "Priya" });
  await lead("priya", "r2", { name: "Bolt", stage: "Approved" });
  await lead("sara", "r1", { stage: "New", owner: "Priya" });
  expect(rows()).toHaveLength(1);
  expect(text()).toMatch(/Priya Shah changed ?Acme in Leads/);
  expect(text()).toContain("Stage: Needs changes; Owner: Priya");
  expect(inboxUnread.value).toBe(1);
});

it("tells what is said of it, that it was removed, and that it is back, in one row", async () => {
  await start();
  write("ben", APP, `${TEAM}.comments`, [{ op: "set", id: "c1", value: { t: "leads", r: "r1", text: "They called", by: "Ben Ode" } }]); await tell();
  expect(text()).toContain("They called");
  vi.setSystemTime(Date.now() + 5000);
  write("priya", APP, LEADS, [{ op: "del", id: "r1" }]); await tell();
  expect(rows()).toHaveLength(1);
  expect(text()).toMatch(/Priya Shah removed ?Acme in Leads/);
  expect(followed(item())).toBe(true);
});

it("stops from the button, from the row in the inbox and from Settings, and its rows go", async () => {
  await start(); await lead("ben", "r1", { stage: "Approved" });
  expect(rows()).toHaveLength(1);
  await click(tellMe()); await settle(1000);
  expect(rows()).toHaveLength(0);
  expect(kept.settings[FOLLOWS_KEY]).toEqual(NO_FOLLOWS);
  await start(); await lead("ben", "r1", { stage: "New" });
  await click(must(panel().querySelector<HTMLElement>('[aria-label^="Snooze or mute"]')));
  await click(button(panel(), "Stop telling me what is new in Acme")); await settle(1000);
  expect(rows()).toHaveLength(0);
  expect(followed(item())).toBe(false);
  await start();
  expect(root.textContent).toContain("Records you hear about");
  await click(button(root, "Stop telling me what is new in Acme"));
  expect(followed(item())).toBe(false);
  expect(root.textContent).toContain("None yet.");
});

it("what was read stays read, also after a restart", async () => {
  await start(); await lead("ben", "r1", { stage: "Approved" });
  await act(async () => { await markInboxRead(rows()[0]?.dataset.inboxRow ?? inboxItems.peek()[0]?.key ?? ""); });
  expect(inboxUnread.value).toBe(0);
  emit({ type: "settings.changed", keys: [FOLLOWS_KEY] }); emit({ type: "events.lagged" }); await settle(5000);
  expect(inboxUnread.value).toBe(0);
  await lead("priya", "r1", { stage: "Approved", owner: "Priya" });
  expect(inboxUnread.value).toBe(1);
});

it("ends when the record is closed to the person, and says nothing more of it", async () => {
  await start(); await lead("ben", "r1", { stage: "Approved" });
  world.shut.add(`sara ${APP}/${LEADS}`); share(true); await tell();
  expect(followed(item())).toBe(false);
  expect(rows()).toHaveLength(0);
  expect(kept.settings[FOLLOWS_KEY]).toEqual(NO_FOLLOWS);
});

it("ends when the app stops sharing, and when the person is no longer in the workspace", async () => {
  await start(); share(false); await tell();
  expect(followed(item())).toBe(false);
  share(true); await tell(); await start();
  expect(followed(item())).toBe(true);
  const was = item();
  const out = structuredClone(tree() as unknown as { accounts: { id: string; orgs: { workspaces: unknown[] }[] }[] });
  for (const a of out.accounts) if (a.id === "sara") for (const o of a.orgs) o.workspaces = [];
  act(() => { contexts.value = out as never; }); emit({ type: "contexts.changed" }); await settle(5000);
  expect(followed(was)).toBe(false);
});

/** Sara's account without her workspaces, or without the organisation too, and Mini back in her own workspace, as the host has it then. */
const takenOut = (left: "org" | "nothing", st = "online") => {
  const out = structuredClone(tree() as unknown as { active: object; accounts: { id: string; status: string; orgs: { workspaces: unknown[] }[] }[] });
  for (const a of out.accounts) if (a.id === "sara") { a.status = st; if (left === "org") for (const o of a.orgs) o.workspaces = []; else a.orgs = []; }
  out.active = { workspace: "ws_own", account: null, org: null, project: null };
  act(() => { contexts.value = out as never; }); emit({ type: "contexts.changed" });
};

it.each(["org", "nothing"] as const)("ends when Mini goes back to the person's own workspace because they were taken out, and does not go on when they are let in again (%s left)", async (left) => {
  await start(); const was = item(); await lead("ben", "r1", { stage: "Approved" });
  takenOut(left); await settle(5000);
  expect(followed(was)).toBe(false);
  expect(kept.settings[FOLLOWS_KEY]).toEqual(NO_FOLLOWS);
  act(() => { contexts.value = tree(); inboxOpen.value = true; }); emit({ type: "contexts.changed" }); await settle(5000);
  await lead("priya", "r1", { stage: "Won" });
  expect(rows()).toHaveLength(0);
});

it("ends a choice made before Mini was closed, when the person was taken out meanwhile, once the account is connected", async () => {
  await start(); const was = item(), chosen = kept.settings[FOLLOWS_KEY];
  act(() => { follows.value = NO_FOLLOWS; }); takenOut("org", "offline"); await settle(5000);
  kept.settings[FOLLOWS_KEY] = chosen; emit({ type: "settings.changed", keys: [FOLLOWS_KEY] }); await settle(1000);
  expect(followed(was)).toBe(true);
  takenOut("org"); await settle(1000);
  expect(kept.settings[FOLLOWS_KEY]).toEqual(NO_FOLLOWS);
});

it("asks to let go of a choice once, not over and over, while that can't be kept", async () => {
  await start(); const was = item(), said = toasts.value.length;
  kept.refuse = true; takenOut("org"); await settle(20_000);
  expect(toasts.value.length).toBeLessThanOrEqual(said + 1);
  kept.refuse = false; takenOut("org"); await settle(1000);
  expect(followed(was)).toBe(false);
});

it("keeps the choice and the rows while the team can't be reached, or the account is not connected", async () => {
  await start(); await lead("ben", "r1", { stage: "Approved" });
  world.out = true; emit({ type: "events.lagged" }); await settle(5000);
  expect(followed(item())).toBe(true);
  expect(rows()).toHaveLength(1);
  const was = item(), off = structuredClone(tree() as unknown as { accounts: { id: string; status: string; orgs: unknown[] }[] });
  for (const a of off.accounts) if (a.id === "sara") a.status = "offline";
  act(() => { contexts.value = off as never; }); emit({ type: "contexts.changed" }); await settle(5000);
  expect(followed(was)).toBe(true);
});

it("works with a team server that keeps no changes, and one that says only that something was written", async () => {
  world.keeps = false; world.levels = true;
  await start(); await lead("ben", "r1", { stage: "Approved" });
  expect(text()).toMatch(/Ben Ode changed ?Acme in Leads/);
});

it("an app that sends nothing keeps its records' news under Muted, and says so", async () => {
  await setLevel({ account: "sara", org: "org", app: APP, name: "Leads" }, "none"); await start();
  expect(toasts.value.at(-1)?.text).toContain("under Muted");
  await lead("ben", "r1", { stage: "Approved" });
  expect(inboxUnread.value).toBe(0);
});

it("puts the choice back when it could not be kept", async () => {
  kept.refuse = true; await click(tellMe()); await settle(100);
  expect(followed(item())).toBe(false);
});

it("goes on with the record it was joined into, says nothing twice, and is itself again when that is undone", async () => {
  const r2 = { name: "Bolt", stage: "New", owner: "", createdAt: 1, addedBy: "Ben Ode", addedById: "ben" }, says = () => rows().map((r) => r.textContent ?? "").join(" | ");
  await start();
  // Of the other one this was never asked for, so what happened to it before is no news.
  await lead("priya", "r2", { ...r2, owner: "Priya" }); vi.setSystemTime(Date.now() + 5000);
  write("ben", APP, LEADS, [{ op: "set", id: "r2", value: { ...r2, owner: "Priya", "~:joined": ["r1"] } }, { op: "del", id: "r1" }]); await tell();
  expect(says()).toBe("");
  expect(followed(item())).toBe(true); vi.setSystemTime(Date.now() + 5000);
  await lead("priya", "r2", { ...r2, owner: "Priya", stage: "Approved", "~:joined": ["r1"] });
  expect(says()).toMatch(/Priya Shah changed ?Bolt in Leads/); expect(says()).toContain("Stage: Approved"); vi.setSystemTime(Date.now() + 5000);
  write("ben", APP, `${TEAM}.comments`, [{ op: "set", id: "c1", value: { t: "leads", r: "r2", text: "They called", by: "Ben Ode" } }]); await tell();
  expect(rows()).toHaveLength(1); expect(says()).toContain("They called"); expect(says()).not.toContain("removed"); expect(says()).not.toContain("Owner");
  vi.setSystemTime(Date.now() + 5000);
  write("ben", APP, LEADS, [{ op: "set", id: "r1", value: { ...r2, name: "Acme" } }, { op: "set", id: "r2", value: r2 }]); await tell();
  await lead("priya", "r2", { ...r2, owner: "Kim" }); await lead("priya", "r1", { owner: "Priya" });
  expect(says()).toMatch(/Priya Shah changed ?Acme in Leads/); expect(says()).not.toContain("Kim");
});
