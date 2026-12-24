// @vitest-environment happy-dom
// "With you" in the island (state/withYou.ts): who follows this person, going on alone, and hearing that from the one followed.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { batch } from "@preact/signals";
import { api } from "../api/client";
import { lockedNow, presenting } from "./audience";
import { resetCollab } from "./collabScope";
import { beatCoreRoom } from "./coreRooms";
import { screenShared } from "./glanceSafeStore";
import { PRESENCE_TTL_MS } from "./inboxLogic";
import { activityState, routeAct, withoutShellActivities, type RouteEnv } from "./islandActivities";
import { __resetPeopleHereForTests, follow, following, peopleHere, wirePeopleHere } from "./peopleHere";
import { sharedForgot, sharedViews } from "./sharedItems";
import { apps, contexts, eventTaps, focusedId, layout, toasts } from "./store";
import { __resetWithYouForTests, wireWithYou } from "./withYou";
import { ALONE_MS, WITH_KEY, followersSay } from "./withYouLogic";
import { must } from "../testSupport";

vi.mock("./coreRooms", async (orig) => ({ ...(await orig<typeof import("./coreRooms")>()), beatCoreRoom: vi.fn(async () => {}) }));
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
const last = () => { const c = must(beats.mock.calls.at(-1)); return { at: c[0].key, room: c[1], body: c[2], last: c[3] }; };
const hear = (l: object | undefined, over: { bye?: true; id?: string; name?: string; ws?: string } = {}) => {
  const ev = { type: "portal.collab.presence", account: "acc", orgId: "org", mine: false, scope: { kind: "workspace", workspaceId: over.ws ?? "acc/ws", projectId: null }, target: { kind: "collab", id: "core/people" }, data: { session: "s1", ...(over.bye ? { bye: true } : {}), peer: { id: over.id ?? "priya", name: over.name ?? "Priya", live: l } } };
  for (const t of [...eventTaps]) t(ev as never);
};
const at = (key: string, over: object = {}) => ({ v: 1, app: CANVAS, view: "main", key, title: `The ${key}`, since: Date.now(), ...over });
let hidden = false;
const setHidden = (h: boolean) => { hidden = h; document.dispatchEvent(new Event("visibilitychange")); };
/** Wire it with the choice read, and let the first heartbeat go. */
const start = async (settings: Record<string, unknown> = {}) => {
  vi.spyOn(api, "coreSettings").mockResolvedValue(settings as never);
  wirePeopleHere(); wireWithYou();
  await vi.advanceTimersByTimeAsync(1000);
};

beforeEach(() => {
  vi.useFakeTimers({ now: 10_000_000 });
  vi.stubGlobal("fetch", vi.fn(async () => new Response("{}", { headers: { "content-type": "application/json" } })));
  Object.defineProperty(document, "visibilityState", { configurable: true, get: () => (hidden ? "hidden" : "visible") });
  hidden = false; locked.value = false;
  contexts.value = tree(team);
  apps.value = [app(CANVAS, "Canvas"), app(TERM, "Terminal"), app("dev.mini.vault", "Vault")] as never;
  show("p1");
  beats.mockReset(); beats.mockResolvedValue(undefined);
});
afterEach(() => {
  __resetWithYouForTests(); __resetPeopleHereForTests();
  batch(() => { presenting.value = false; screenShared.value = false; toasts.value = []; });
  for (const id of [...sharedViews.value.keys()]) sharedForgot(id);
  resetCollab(); contexts.value = null; layout.value = { mode: 1, items: [] }; apps.value = [];
  vi.restoreAllMocks(); vi.unstubAllGlobals(); vi.useRealTimers();
});

const card = () => activityState.value.items[WITH_KEY];
const env = { command: vi.fn(), openRequest: vi.fn(), openRequests: vi.fn(), openApp: vi.fn(), dropLegacy: vi.fn(), toast: vi.fn() } as unknown as RouteEnv;
const act = (op: string, action?: string) => routeAct(env, op, WITH_KEY, action, activityState.peek());
const ben = { id: "u_ben", name: "Ben" }, cy = { id: "u_cy", name: "Cy" };
const leads = { with: "u_me" };

it("says who follows, in this window only, and goes when they stop or are not heard from", async () => {
  await start();
  hear(at("plan"), ben);
  expect(card()).toBeUndefined();
  hear(at("plan", { with: "u_else" }), cy);
  expect(card()).toBeUndefined();
  hear(at("plan", leads), ben);
  expect(card()).toMatchObject({ title: "Ben is following you", priority: "low", compact: { text: "Ben" }, actions: [{ id: "alone", label: "Go on alone" }] });
  expect(withoutShellActivities(activityState.value).items).toEqual({});
  hear(at("plan", leads), cy);
  expect(card()?.title).toBe("Ben and Cy are following you");
  hear(at("plan"), cy);
  expect(card()?.title).toBe("Ben is following you");
  await vi.advanceTimersByTimeAsync(PRESENCE_TTL_MS + 16_000);
  expect(card()).toBeUndefined();
});
it("counts nobody of another workspace, and nothing that is not a name", async () => {
  await start();
  hear(at("plan", leads), { ...ben, ws: "acc/ws2" });
  hear(at("plan", { with: { id: "u_me" } }), cy);
  expect(card()).toBeUndefined();
});
it("waits while others may see the screen", async () => {
  await start();
  hear({ v: 1, since: 0, ...leads }, ben);
  for (const s of [presenting, screenShared, locked]) {
    s.value = true;
    expect(card()).toBeUndefined();
    s.value = false;
    expect(card()).toBeDefined();
  }
});
it("put away, it is back only when somebody else follows", async () => {
  await start();
  hear(at("plan", leads), ben);
  act("dismiss");
  expect(card()).toBeUndefined();
  hear(at("notes", leads), ben);
  expect(card()).toBeUndefined();
  hear(at("plan", leads), cy);
  expect(card()?.title).toBe("Ben and Cy are following you");
  expect(last().body.live).not.toHaveProperty("alone");
});
it("goes on alone with one press: named for a minute, also when nothing else is shown to teammates", async () => {
  await start({ "privacy.showOpenToTeam": false });
  hear(at("plan", leads), ben);
  act("action", "alone");
  expect(card()).toBeUndefined();
  expect(last().body.live).toEqual({ v: 1, since: 0, alone: ["u_ben"] });
  await vi.advanceTimersByTimeAsync(ALONE_MS + 21_000);
  expect(last().body.live).toBeUndefined();
});
it("tells the one who is followed, and stops when they go on alone", async () => {
  await start();
  hear(at("plan"), ben);
  follow(must(peopleHere.peek()[0]));
  await vi.advanceTimersByTimeAsync(1000);
  expect(last().body.live).toMatchObject({ with: "u_ben" });
  hear(at("plan", { alone: ["u_else"] }), ben);
  expect(following.value?.id).toBe("u_ben");
  hear(at("plan", { alone: ["u_me"] }), cy);
  expect(following.value?.id).toBe("u_ben");
  hear(at("plan", { alone: ["u_me"] }), ben);
  expect(following.value).toBeNull();
  expect(toasts.value.map((t) => t.text)).toEqual(["Ben goes on alone, so you no longer follow."]);
  await vi.advanceTimersByTimeAsync(1000);
  expect(last().body.live).not.toHaveProperty("with");
});
it("names two and counts the rest", () => {
  const n = (...names: string[]) => followersSay(names.map((name) => ({ id: name, name })));
  expect([n("Ben"), n("Ben", "Cy"), n("Ben", "Cy", "Di", "Ed")]).toEqual(["Ben is following you", "Ben and Cy are following you", "Ben and 3 more are following you"]);
});
