// @vitest-environment happy-dom
// "Look at this with me" at work, over the real heartbeats: what an ask sends, what the asked person sees, and how the answer gets back.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { batch } from "@preact/signals";
import { COLLAB_LIMITS } from "@mini/types";
import { HostError, api } from "../api/client";
import { lockedNow, presenting } from "./audience";
import { resetCollab } from "./collabScope";
import { beatCoreRoom } from "./coreRooms";
import { __resetJoinMeForTests, acceptAsk, askToJoin, askedPeople, asksToMe, canAsk, canAskAll, declineAsk, joinItem, wireJoinMe } from "./joinMe";
import { ASKED_MS, ASK_MS } from "./joinMeLogic";
import { __resetPeopleHereForTests, follow, following, peopleHere, peopleOpen, wirePeopleHere } from "./peopleHere";
import { applyProactiveSettings } from "./proactive";
import { sharedForgot, sharedSaid, sharedViews } from "./sharedItems";
import { apps, contexts, dismissToast, eventTaps, focused, focusedId, layout, setToastGate, toasts } from "./store";
import { must } from "../testSupport";

vi.mock("./coreRooms", async (orig) => ({ ...(await orig<typeof import("./coreRooms")>()), beatCoreRoom: vi.fn(async () => {}) }));
vi.mock("./audience", async (orig) => {
  const { signal } = await import("@preact/signals");
  return { ...(await orig<typeof import("./audience")>()), lockedNow: signal(false) };
});
const locked = lockedNow as unknown as { value: boolean };
const beats = vi.mocked(beatCoreRoom);

const CANVAS = "dev.mini.canvas";
const team = { account: "acc", org: "org", workspace: "acc/ws" };
const tree = (active: object) => ({
  active, local: [{ id: "personal", name: "Personal" }],
  accounts: [{ id: "acc", user: { id: "u_me", name: "Ana" }, orgs: [{ id: "org", name: "Org", role: "member", workspaces: [{ id: "acc/ws", name: "Design", role: "member", projects: [] }, { id: "acc/ws2", name: "Two", role: "member", projects: [] }] }] }],
}) as never;
const app = (id: string, name: string, enabled = true) => ({ id, enabled, scope: { kind: "local" }, manifest: { id, name, capabilities: [], views: [{ id: "main", title: name, slots: ["pane"] }] } });
const pane = (id: string, appId: string) => ({ id, appId, viewId: "main", params: {}, slot: "pane", order: 0, title: "x" });
const show = (id: string, appId = CANVAS) => { batch(() => { layout.value = { mode: 1, items: [pane(id, appId)] } as never; focusedId.value = id; }); };
const share = (id: string, key: string, title = key, bound = must(contexts.peek()).active) => sharedSaid(id, { appId: CANVAS, viewId: "main", key, title, bound: bound as never });
const lastLive = () => must(beats.mock.calls.at(-1))[2].live as Record<string, unknown> | undefined;
const hear = (live: object | undefined, over: { id?: string; name?: string; mine?: boolean; ws?: string; session?: string } = {}) => {
  const ev = { type: "portal.collab.presence", account: "acc", orgId: "org", mine: over.mine ?? false, scope: { kind: "workspace", workspaceId: over.ws ?? "acc/ws", projectId: null }, target: { kind: "collab", id: "core/people" }, data: { session: over.session ?? "s1", peer: { id: over.id ?? "priya", name: over.name ?? "Priya", live } } };
  for (const t of [...eventTaps]) t(ev as never);
};
const wire = (id: string, over: object = {}) => ({ v: 1, since: 0, asks: [{ id, app: CANVAS, view: "main", key: "plan", title: "Launch plan", to: ["u_me"], ...over }] });
const texts = () => toasts.value.map((t) => t.text);
const card = (text: string) => must(toasts.value.find((t) => t.text.includes(text)), text);
let hidden = false;
const start = async (settings: Record<string, unknown> = {}) => {
  vi.spyOn(api, "coreSettings").mockResolvedValue(settings as never);
  wirePeopleHere(); wireJoinMe();
  await vi.advanceTimersByTimeAsync(1000);
};
const CARD = "Priya asks you to join them in Launch plan in Canvas.";

beforeEach(() => {
  vi.useFakeTimers({ now: 10_000_000 });
  vi.stubGlobal("fetch", vi.fn(async () => new Response("{}", { headers: { "content-type": "application/json" } })));
  Object.defineProperty(document, "visibilityState", { configurable: true, get: () => (hidden ? "hidden" : "visible") });
  hidden = false; locked.value = false;
  contexts.value = tree(team);
  apps.value = [app(CANVAS, "Canvas"), app("dev.mini.terminal", "Terminal"), app("dev.mini.notes", "Notes", false)] as never;
  show("p1");
  beats.mockReset(); beats.mockResolvedValue(undefined);
});
afterEach(() => {
  __resetJoinMeForTests(); __resetPeopleHereForTests();
  for (const id of [...sharedViews.value.keys()]) sharedForgot(id);
  resetCollab(); applyProactiveSettings({}); presenting.value = false; setToastGate(null, "test");
  contexts.value = null; layout.value = { mode: 1, items: [] }; apps.value = []; toasts.value = [];
  vi.restoreAllMocks(); vi.unstubAllGlobals(); vi.useRealTimers();
});

describe("asking", () => {
  it("needs a shared item in front and someone in this place", async () => {
    await start();
    hear({ v: 1 }); hear({ v: 1 }, { id: "far", name: "Far", ws: "acc/ws2" });
    expect([joinItem.value, canAsk.value]).toEqual([null, []]);
    expect(askToJoin(["priya"])).toEqual([]);
    share("p1", "plan", "Launch plan");
    expect(canAsk.value.map((p) => p.id)).toEqual(["priya"]);
    expect(canAskAll.value).toBe(false);
    hear(undefined, { id: "bo", name: "Bo", session: "s2" });
    expect(canAskAll.value).toBe(true);
  });
  it("goes out at once in the heartbeat, again in each one after, and stops after a minute", async () => {
    await start();
    hear({ v: 1 });
    share("p1", "plan", "Launch plan");
    beats.mockClear();
    expect(askToJoin(["priya", "nobody"]).map((p) => p.name)).toEqual(["Priya"]);
    expect(beats).toHaveBeenCalledTimes(1);
    expect(lastLive()).toMatchObject({ v: 1, app: CANVAS, key: "plan", asks: [{ app: CANVAS, view: "main", key: "plan", title: "Launch plan", to: ["priya"] }] });
    await vi.advanceTimersByTimeAsync(COLLAB_LIMITS.presenceMs);
    expect(lastLive()).toHaveProperty("asks");
    hear({ v: 1 });
    expect(askToJoin(["priya"])).toEqual([]);
    await vi.advanceTimersByTimeAsync(ASK_MS);
    expect(lastLive()).not.toHaveProperty("asks");
    expect(askedPeople.value.size).toBe(0);
  });
  it("tells the person asked even when the rest of what is open is kept back, and nothing more", async () => {
    await start({ "privacy.showOpenToTeam": false });
    hear({ v: 1 });
    share("p1", "plan", "Launch plan");
    await vi.advanceTimersByTimeAsync(1000);
    expect(lastLive()).toBeUndefined();
    askToJoin(["priya"]);
    expect(Object.keys(must(lastLive())).sort()).toEqual(["asks", "since", "v"]);
  });
  it("is not said to another workspace when a pane of that one comes in front", async () => {
    await start();
    hear({ v: 1 });
    share("p1", "plan", "Launch plan");
    askToJoin(["priya"]);
    batch(() => { contexts.value = tree({ ...team, workspace: "acc/ws2" }); });
    await vi.advanceTimersByTimeAsync(1000);
    expect(JSON.stringify(lastLive() ?? {})).not.toContain("asks");
    expect(askedPeople.value.size).toBe(0);
  });
  it("offers nobody for an item of another workspace, or once the Portal refuses", async () => {
    await start();
    hear({ v: 1 });
    share("p1", "plan", "Launch plan", { ...team, workspace: "acc/ws2" } as never);
    expect(canAsk.value).toEqual([]);
    share("p1", "plan2", "Launch plan");
    expect(canAsk.value).toHaveLength(1);
    beats.mockRejectedValue(new HostError(403, { code: "forbidden", message: "no" }));
    askToJoin(["priya"]);
    await vi.advanceTimersByTimeAsync(0);
    expect([joinItem.value, canAsk.value, askedPeople.value.size]).toEqual([null, [], 0]);
    expect(texts()).toEqual(["Priya was not asked, because Mini could not reach your team just now."]);
  });
  it("hears the answer: in one notice, or quietly while the list is open", async () => {
    await start();
    hear({ v: 1 }); hear({ v: 1 }, { id: "bo", name: "Bo", session: "s2" });
    share("p1", "plan", "Launch plan");
    askToJoin(["priya", "bo"]);
    const id = must(askedPeople.value.get("priya")).id;
    expect(must(askedPeople.value.get("bo")).id).toBe(id);
    hear({ v: 1, answers: [{ id, say: "coming" }] });
    expect(texts()).toEqual(["Priya is coming."]);
    hear({ v: 1, answers: [{ id, say: "coming" }] });
    hear({ v: 1, answers: [{ id, say: "later" }] }, { id: "bo", name: "Bo", session: "s2" });
    expect(texts()).toEqual(["Priya is coming. Bo said not now."]);
    // An answer from someone who was not asked says nothing.
    hear({ v: 1, answers: [{ id, say: "coming" }] }, { id: "zed", name: "Zed", session: "s3" });
    expect(texts()).toHaveLength(1);
    toasts.value = []; peopleOpen.value = true;
    await vi.advanceTimersByTimeAsync(ASKED_MS);
    hear({ v: 1 });
    askToJoin(["priya"]);
    hear({ v: 1, answers: [{ id: must(askedPeople.value.get("priya")).id, say: "later" }] });
    expect(must(askedPeople.value.get("priya")).say).toBe("later");
    expect(texts()).toEqual([]);
  });
});

describe("being asked", () => {
  it("shows a card that opens nothing by itself, once, for about a minute", async () => {
    await start();
    hear(wire("a1"));
    expect(texts()).toEqual([CARD]);
    expect([card(CARD).action, card(CARD).second?.label, card(CARD).private]).toEqual(["Go there", "Not now", true]);
    expect(must(focused.value).id).toBe("p1");
    hear(wire("a1"));
    expect(toasts.value).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(ASK_MS);
    expect([toasts.value.length, asksToMe.value.size]).toEqual([0, 0]);
    hear(wire("a1"));
    expect(toasts.value).toHaveLength(0);
  });
  it("Go there opens the item by its key alone and says so to the asker", async () => {
    await start();
    hear({ v: 1, app: "dev.mini.terminal" }, { id: "bo", name: "Bo", session: "s2" });
    follow(must(peopleHere.value.find((p) => p.id === "bo")));
    hear(wire("a1", { params: { path: "/etc" } }));
    beats.mockClear();
    must(card(CARD).onAction)();
    expect(must(focused.value)).toMatchObject({ appId: CANVAS, params: { sharedItem: "plan" } });
    expect(following.value).toBeNull();
    expect(lastLive()).toMatchObject({ answers: [{ id: "a1", say: "coming" }] });
    expect([texts(), asksToMe.value.size]).toEqual([[], 0]);
  });
  it("Not now says only that, also from the list", async () => {
    await start({ "privacy.showOpenToTeam": false });
    hear(wire("a1"));
    declineAsk(must(asksToMe.value.get("priya")));
    expect(lastLive()).toEqual({ v: 1, since: 0, answers: [{ id: "a1", say: "later" }] });
    expect(texts()).toEqual([]);
  });
  it("is dropped when it is for someone else, for an app that is not on here, from another place, or while locked", async () => {
    await start();
    hear(wire("a1", { to: ["bo"] })); hear(wire("a2", { app: "dev.mini.gone" })); hear(wire("a3", { app: "dev.mini.notes" })); hear(wire("a4"), { ws: "acc/ws2" });
    locked.value = true;
    hear(wire("a5"));
    expect([texts(), asksToMe.value.size]).toEqual([[], 0]);
    // It stands in the next heartbeat, so it is there when the person comes back.
    locked.value = false;
    hear(wire("a5"));
    expect(texts()).toEqual([CARD]);
  });
  it("a newer ask from the same person takes the card's place; after Not now there is no new card for a minute", async () => {
    await start();
    hear(wire("a1"));
    await vi.advanceTimersByTimeAsync(20_000);
    hear(wire("a2", { key: "b", title: "Budget" }));
    expect(texts()).toEqual(["Priya asks you to join them in Budget in Canvas."]);
    must(card("Budget").second).run();
    await vi.advanceTimersByTimeAsync(20_000);
    hear(wire("a3"));
    expect([texts(), must(asksToMe.value.get("priya")).id]).toEqual([[], "a3"]);
  });
  it("several at once: two cards, the others when there is room, and never over Mini's other notices", async () => {
    await start();
    for (const n of ["Ann", "Bo", "Cy", "Di"]) hear(wire(`a_${n}`), { id: n, name: n, session: n });
    expect(texts().map((t) => t.split(" ")[0])).toEqual(["Ann", "Bo"]);
    expect(asksToMe.value.size).toBe(4);
    dismissToast(card("Ann").id);
    expect(texts().map((t) => t.split(" ")[0])).toEqual(["Bo", "Cy"]);
    declineAsk(must(asksToMe.value.get("Di")));
    dismissToast(card("Bo").id);
    expect(texts().map((t) => t.split(" ")[0])).toEqual(["Cy"]);
  });
  it("with Do Not Disturb or Presenting on, there is no card: the ask waits in the list", async () => {
    await start();
    applyProactiveSettings({ "dnd.enabled": true });
    hear(wire("a1"));
    expect([texts(), asksToMe.value.size]).toEqual([[], 1]);
    applyProactiveSettings({}); presenting.value = true;
    hear(wire("b1"), { id: "bo", name: "Bo", session: "s2" });
    expect([texts(), asksToMe.value.size]).toEqual([[], 2]);
    expect(acceptAsk(must(asksToMe.value.get("bo")))).toBe(true);
  });
  it("a quiet hour or focus block takes the card like any notice", async () => {
    await start();
    const took: string[] = [];
    setToastGate({ notice: (t) => { took.push(t.text); return true; }, missed: () => false }, "test");
    hear(wire("a1"));
    expect([took, texts(), asksToMe.value.size]).toEqual([[CARD], [], 1]);
  });
  it("answered in another window of this person, the card goes here too", async () => {
    await start();
    hear(wire("a1"));
    hear({ v: 1, answers: [{ id: "a1", say: "later" }] }, { id: "u_me", name: "Ana", mine: true, session: "mine2" });
    expect([texts(), asksToMe.value.size]).toEqual([[], 0]);
  });
  it("goes when the person changes workspace", async () => {
    await start();
    hear(wire("a1"));
    contexts.value = tree({ ...team, workspace: "acc/ws2" });
    expect([texts(), asksToMe.value.size]).toEqual([[], 0]);
  });
});
