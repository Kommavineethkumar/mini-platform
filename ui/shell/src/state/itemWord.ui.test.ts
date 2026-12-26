// @vitest-environment happy-dom
// What a screen reader is told of the teammates at the item in front (state/itemWord.ts), from real heartbeats and the real room of changes.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { batch } from "@preact/signals";
import { api } from "../api/client";
import { lockedNow, presenting } from "./audience";
import { resetCollab } from "./collabScope";
import { beatCoreRoom } from "./coreRooms";
import { screenShared } from "./glanceSafeStore";
import { __resetPeopleHereForTests, follow, peopleHere, wirePeopleHere } from "./peopleHere";
import { sharedForgot, sharedSaid, sharedViews } from "./sharedItems";
import { apps, contexts, eventTaps, focusedId, layout, toasts } from "./store";
import { __resetItemWordForTests, wireItemWord } from "./itemWord";
import { CHANGED_MS, JOIN_MS, LEAVE_MS } from "./itemWordLogic";
import { resetActivityForTests, wireActivity } from "./teamActivity";
import { activityId } from "./teamActivityLogic";
import { politeText, resetAnnouncements } from "./announce";
import { must } from "../testSupport";

vi.mock("./coreRooms", async (orig) => ({ ...(await orig<typeof import("./coreRooms")>()), beatCoreRoom: vi.fn(async () => {}), readCoreRoom: vi.fn(async () => ({ head: 3, entries: [], gone: [], whole: true })) }));
vi.mock("./audience", async (orig) => {
  const { signal } = await import("@preact/signals");
  return { ...(await orig<typeof import("./audience")>()), lockedNow: signal(false) };
});
const locked = lockedNow as unknown as { value: boolean };
const beats = vi.mocked(beatCoreRoom);

const CANVAS = "dev.mini.canvas", TERM = "dev.mini.terminal";
const team = { account: "acc", org: "org", workspace: "acc/ws" };
const tree = (active: object) => ({
  active, local: [{ id: "personal", name: "Personal" }],
  accounts: [{ id: "acc", user: { id: "u_me", name: "Ana" }, orgs: [{ id: "org", name: "Org", role: "member", workspaces: [{ id: "acc/ws", name: "Design", role: "member", projects: [] }, { id: "acc/ws2", name: "Two", role: "member", projects: [] }] }] }],
}) as never;
const app = (id: string, name: string) => ({ id, enabled: true, scope: { kind: "local" }, manifest: { id, name, capabilities: [], views: [{ id: "main", title: name, slots: ["pane"] }] } });
const pane = (id: string, appId: string) => ({ id, appId, viewId: "main", params: {}, slot: "pane", order: 0, title: "Secret plan.docx" });
const show = (id: string, appId = CANVAS) => { batch(() => { layout.value = { mode: 1, items: [pane(id, appId)] } as never; focusedId.value = id; }); };
const hear = (l: object | undefined, over: { bye?: true; id?: string; name?: string; ws?: string } = {}) => {
  const ev = { type: "portal.collab.presence", account: "acc", orgId: "org", mine: false, scope: { kind: "workspace", workspaceId: over.ws ?? "acc/ws", projectId: null }, target: { kind: "collab", id: "core/people" }, data: { session: "s1", ...(over.bye ? { bye: true } : {}), peer: { id: over.id ?? "priya", name: over.name ?? "Priya", live: l } } };
  for (const t of [...eventTaps]) t(ev as never);
};
const at = (key: string, over: object = {}) => ({ v: 1, app: CANVAS, view: "main", key, title: `The ${key}`, since: Date.now(), ...over });
const share = (id: string, key: string, over: object = {}) => sharedSaid(id, { appId: CANVAS, viewId: "main", key, title: `The ${key}`, bound: team as never, ...over });
/** A teammate's Mini says what they did. */
let seq = 3;
const change = (who: { id: string; name: string }, key = "plan", did: string[] = []) => {
  const id = activityId(CANVAS, key, who.id), value = { v: 1, app: CANVAS, view: "main", key, title: `The ${key}`, by: who.id, byName: who.name, ...(did.length ? { did } : {}) };
  const ev = { type: "portal.collab.ops", at: 1, account: "acc", orgId: "org", scope: { kind: "workspace", workspaceId: "ws" }, target: { kind: "room", id: "core/activity" }, data: { head: ++seq, ops: [{ op: "set", id, value, seq, by: who.id, at: Date.now() }] } };
  for (const t of [...eventTaps]) t(ev as never);
};
const wait = (ms: number) => vi.advanceTimersByTimeAsync(ms);
/** What was said since the last time this was asked. */
const said = async () => { await wait(0); const s = politeText.value; politeText.value = ""; return s; };
let hidden = false;
/** Wire it with the choice read, and let the first heartbeat go. */
const start = async (settings: Record<string, unknown> = {}) => {
  vi.spyOn(api, "coreSettings").mockResolvedValue(settings as never);
  wirePeopleHere(); wireActivity(); wireItemWord();
  await vi.advanceTimersByTimeAsync(1000);
};

beforeEach(() => {
  vi.useFakeTimers({ now: 10_000_000 });
  vi.stubGlobal("fetch", vi.fn(async () => new Response("{}", { headers: { "content-type": "application/json" } })));
  Object.defineProperty(document, "visibilityState", { configurable: true, get: () => (hidden ? "hidden" : "visible") });
  Object.defineProperty(document, "hidden", { configurable: true, get: () => hidden });
  hidden = false; locked.value = false; seq = 3;
  contexts.value = tree(team);
  apps.value = [app(CANVAS, "Canvas"), app(TERM, "Terminal"), app("dev.mini.vault", "Vault")] as never;
  show("p1"); share("p1", "plan");
  beats.mockReset(); beats.mockResolvedValue(undefined);
});
afterEach(() => {
  __resetItemWordForTests(); __resetPeopleHereForTests(); resetActivityForTests(); resetAnnouncements();
  batch(() => { presenting.value = false; screenShared.value = false; toasts.value = []; });
  for (const id of [...sharedViews.value.keys()]) sharedForgot(id);
  resetCollab(); contexts.value = null; layout.value = { mode: 1, items: [] }; apps.value = [];
  vi.restoreAllMocks(); vi.unstubAllGlobals(); vi.useRealTimers();
});

const ben = { id: "u_ben", name: "Ben" }, cy = { id: "u_cy", name: "Cy" };

it("says who has the item in front open, once they stay, and who no longer has", async () => {
  await start();
  hear(at("plan"), ben);
  expect(await said()).toBe("");
  await wait(JOIN_MS);
  expect(await said()).toBe("Ben has this open.");
  hear(at("plan"), cy); await wait(JOIN_MS);
  expect(await said()).toBe("Cy has this open.");
  hear(at("other"), ben); await wait(LEAVE_MS + 1000);
  expect(await said()).toBe("Ben no longer has this open.");
});
it("says it of the item that comes to the front, and nothing of the one before", async () => {
  share("p2", "other");
  await start();
  hear(at("plan"), ben); hear(at("other"), cy); await wait(JOIN_MS);
  expect(await said()).toBe("Ben has this open.");
  show("p2"); await wait(JOIN_MS);
  expect(await said()).toBe("Cy has this open.");
  await wait(LEAVE_MS);
  expect(await said()).toBe("");
});
it("says nothing of somebody who keeps to themselves what they have open, of one with no item, or in an app that draws the people itself", async () => {
  await start();
  hear({ v: 1, since: 0 }, ben); hear({ v: 1, app: CANVAS, since: 0 }, cy); await wait(JOIN_MS + 1000);
  expect(await said()).toBe("");
  sharedForgot("p1"); share("p1", "plan", { ownPresence: true });
  hear(at("plan"), ben); await wait(JOIN_MS + 1000); change(ben); await wait(100);
  expect(peopleHere.value.some((p) => p.item?.key === "plan")).toBe(true);
  expect(await said()).toBe("");
});
it("leaves following to the words it has already", async () => {
  await start();
  hear(at("plan", { with: "u_me" }), ben); hear(at("plan"), cy); await wait(100);
  follow(must(peopleHere.value.find((p) => p.id === cy.id))); await said();
  await wait(JOIN_MS + 1000);
  expect(await said()).toBe("");
});
it("waits while others may see the screen, or nobody looks at the window", async () => {
  await start();
  const look = (h: boolean) => { hidden = h; document.dispatchEvent(new Event("visibilitychange")); };
  const flips: [(on: boolean) => void, string][] = [[(on) => { locked.value = on; }, "a"], [(on) => { presenting.value = on; }, "b"], [(on) => { screenShared.value = on; }, "c"], [look, "d"]];
  for (const [set, id] of flips) {
    set(true);
    hear(at("plan"), { id: `u_${id}`, name: `Kim ${id}` }); await wait(JOIN_MS + 1000);
    change({ id: `u_${id}`, name: `Kim ${id}` }); await wait(100);
    expect(await said()).toBe("");
    set(false);
    expect(await said()).toBe(`Kim ${id} has this open.`);
  }
});
it("says what a teammate did to it, in the app's words, and one person's not again for a while", async () => {
  await start();
  change(ben); expect(await said()).toBe("Ben changed this.");
  change(cy, "plan", ["added a card"]); expect(await said()).toBe("Cy added a card.");
  change(ben); expect(await said()).toBe("");
  change({ id: "u_me", name: "Ana" }); expect(await said()).toBe("");
  change(cy, "other"); expect(await said()).toBe("");
  await wait(CHANGED_MS);
  change(ben); expect(await said()).toBe("Ben changed this.");
});
it("says nothing of what was done before it was opened", async () => {
  share("p2", "other");
  await start();
  change(ben, "other"); change(cy, "other", ["renamed it"]);
  show("p2"); await wait(100);
  expect(await said()).toBe("");
  change(ben, "other"); expect(await said()).toBe("Ben changed this.");
});
