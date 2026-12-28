// @vitest-environment happy-dom
// "Who is here" at work: what this window sends and when, who it shows, and following someone.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { batch, effect } from "@preact/signals";
import { COLLAB_LIMITS } from "@mini/types";
import { HostError, api } from "../api/client";
import { lockedNow } from "./audience";
import { resetCollab, setAppCollabMode } from "./collabScope";
import { beatCoreRoom } from "./coreRooms";
import { PRESENCE_TTL_MS } from "./inboxLogic";
import { FOLLOW_IDLE_MS } from "./peopleHereLogic";
import { SHOW_OPEN_KEY, __resetPeopleHereForTests, follow, followedPerson, followersHere, following, goToPerson, peopleHere, peopleReached, setShowOpen, showOpen, stopFollowing, wirePeopleHere } from "./peopleHere";
import { sharedForgot, sharedSaid, sharedViews } from "./sharedItems";
import { apps, connection, contexts, eventTaps, focused, focusedId, layout } from "./store";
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
const share = (id: string, key: string, title = key) => sharedSaid(id, { appId: CANVAS, viewId: "main", key, title, bound: must(contexts.peek()).active as never });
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
  wirePeopleHere();
  await vi.advanceTimersByTimeAsync(1000);
};

beforeEach(() => {
  vi.useFakeTimers({ now: 10_000_000 });
  vi.stubGlobal("fetch", vi.fn(async () => new Response("{}", { headers: { "content-type": "application/json" } })));
  Object.defineProperty(document, "visibilityState", { configurable: true, get: () => (hidden ? "hidden" : "visible") });
  hidden = false; locked.value = false; connection.value = "online";
  contexts.value = tree(team);
  apps.value = [app(CANVAS, "Canvas"), app(TERM, "Terminal"), app("dev.mini.vault", "Vault")] as never;
  show("p1");
  beats.mockReset(); beats.mockResolvedValue(undefined);
});
afterEach(() => {
  __resetPeopleHereForTests();
  for (const id of [...sharedViews.value.keys()]) sharedForgot(id);
  resetCollab(); contexts.value = null; layout.value = { mode: 1, items: [] }; apps.value = [];
  vi.restoreAllMocks(); vi.unstubAllGlobals(); vi.useRealTimers();
});

it("shows who was said to be here before anything listened, for as long as they count", async () => {
  hear(at("plan"), { id: "u_ben", name: "Ben" });
  hear(at("plan"), { id: "u_cy", name: "Cy" });
  hear(undefined, { id: "u_cy", name: "Cy", bye: true });
  await vi.advanceTimersByTimeAsync(20_000);
  await start();
  expect(peopleHere.value.map((p) => p.name)).toEqual(["Ben"]);
  await vi.advanceTimersByTimeAsync(PRESENCE_TTL_MS - 20_000 + 16_000);
  expect(peopleHere.value).toEqual([]);
});

it("keeps who was heard before this window knew where it is, and drops them for another organisation", async () => {
  contexts.value = null;
  await start();
  hear(at("plan"), { id: "u_ben", name: "Ben" });
  contexts.value = tree(team);
  expect(peopleHere.value.map((p) => p.name)).toEqual(["Ben"]);
  contexts.value = tree({ ...team, org: "other" });
  contexts.value = tree(team);
  expect(peopleHere.value).toEqual([]);
});

describe("what is sent", () => {
  it("is the app and the item it shared, never the pane's own title", async () => {
    await start();
    expect(last()).toMatchObject({ room: "people", body: { live: { v: 1, app: CANVAS } } });
    share("p1", "plan", "Sprint plan");
    await vi.advanceTimersByTimeAsync(1000);
    expect(last().body.live).toMatchObject({ app: CANVAS, view: "main", key: "plan", title: "Sprint plan" });
    expect(JSON.stringify(beats.mock.calls)).not.toContain("Secret");
  });
  it("gathers a burst of changes into one, then repeats every 20 s", async () => {
    await start();
    beats.mockClear();
    for (const k of ["a", "b", "c"]) share("p1", k);
    expect(beats).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1000);
    expect(beats).toHaveBeenCalledTimes(1);
    expect(last().body.live).toMatchObject({ key: "c" });
    beats.mockClear();
    await vi.advanceTimersByTimeAsync(COLLAB_LIMITS.presenceMs * 3);
    expect(beats).toHaveBeenCalledTimes(3);
  });
  it("sends nothing new when the panes are only laid out again", async () => {
    await start();
    beats.mockClear();
    show("p1");
    await vi.advanceTimersByTimeAsync(2000);
    expect(beats).not.toHaveBeenCalled();
  });
  it("takes a name back at once when a private app comes in front", async () => {
    await start();
    beats.mockClear();
    show("p2", "dev.mini.vault");
    expect(beats).toHaveBeenCalledTimes(1);
    expect(last().body.live).toEqual({ v: 1, since: Date.now() });
  });
  it("names no app that works in a personal copy", async () => {
    await start();
    setAppCollabMode(CANVAS, "personal");
    expect(last().body.live).not.toHaveProperty("app");
  });
  it("says goodbye when hidden, locked or going away, and hello again when shown", async () => {
    await start();
    setHidden(true);
    expect(last().body).toMatchObject({ bye: true });
    beats.mockClear();
    await vi.advanceTimersByTimeAsync(COLLAB_LIMITS.presenceMs * 3);
    expect(beats).not.toHaveBeenCalled();
    setHidden(false);
    await vi.advanceTimersByTimeAsync(1000);
    expect(last().body.live).toMatchObject({ app: CANVAS });
    locked.value = true;
    expect(last().body).toMatchObject({ bye: true });
    locked.value = false;
    await vi.advanceTimersByTimeAsync(1000);
    window.dispatchEvent(new Event("pagehide"));
    expect(last()).toMatchObject({ body: { bye: true }, last: true });
  });
  it("says goodbye to the old workspace, then goes to the new one", async () => {
    await start();
    const old = last().at;
    beats.mockClear();
    contexts.value = tree({ ...team, workspace: "acc/ws2" });
    expect(beats.mock.calls.map((c) => [c[0].key === old, !!c[2].bye])).toEqual([[true, true], [false, false]]);
    beats.mockClear();
    contexts.value = tree({ workspace: "personal" });
    expect(beats.mock.calls.map((c) => !!c[2].bye)).toEqual([true]);
    await vi.advanceTimersByTimeAsync(COLLAB_LIMITS.presenceMs * 2);
    expect(beats).toHaveBeenCalledTimes(1);
  });
  it("does not go on asking a Portal that refuses the room, and keeps on after one that is only away", async () => {
    beats.mockRejectedValue(new HostError(403, { code: "forbidden", message: "No" } as never));
    await start();
    await vi.advanceTimersByTimeAsync(COLLAB_LIMITS.presenceMs * 3);
    expect(beats).toHaveBeenCalledTimes(1);
    beats.mockRejectedValue(new HostError(503, { code: "offline", message: "Away" } as never));
    contexts.value = tree({ ...team, workspace: "acc/ws2" });
    beats.mockClear();
    await vi.advanceTimersByTimeAsync(COLLAB_LIMITS.presenceMs * 3);
    expect(beats.mock.calls.filter((c) => !c[2].bye).length).toBeGreaterThanOrEqual(3);
  });
});

describe("what it costs", () => {
  const MIN = 60_000, tick = COLLAB_LIMITS.presenceMs;
  const signedIn = (status: string) => { const t = tree(team) as unknown as { accounts: { status?: string }[] }; must(t.accounts[0]).status = status; return t as never; };
  it("sends nothing while Mini is offline, and says where the person is once it is back", async () => {
    await start();
    for (const [off, on] of [[() => { connection.value = "reconnecting"; }, () => { connection.value = "online"; }], [() => { contexts.value = signedIn("offline"); }, () => { contexts.value = signedIn("online"); }]] as const) {
      off(); beats.mockClear();
      await vi.advanceTimersByTimeAsync(10 * MIN);
      share("p1", `at-${beats.mock.calls.length}`);
      await vi.advanceTimersByTimeAsync(10 * MIN);
      expect(beats).not.toHaveBeenCalled();
      on();
      await vi.advanceTimersByTimeAsync(1000);
      expect(beats).toHaveBeenCalledTimes(1);
      expect(last().body.live).toMatchObject({ app: CANVAS });
    }
  });
  it("comes back by itself after an answer that said nothing about the room", async () => {
    await start();
    for (const status of [401, 413]) {
      beats.mockRejectedValue(new HostError(status, { code: "x", message: "No" } as never));
      await vi.advanceTimersByTimeAsync(tick);
      beats.mockClear(); beats.mockResolvedValue(undefined);
      await vi.advanceTimersByTimeAsync(tick * 2);
      expect(beats, String(status)).toHaveBeenCalledTimes(2);
    }
  });
  it("asks a room that was closed again once the Portal was away and is back", async () => {
    beats.mockRejectedValue(new HostError(404, { code: "not_found", message: "No" } as never));
    await start();
    beats.mockClear(); beats.mockResolvedValue(undefined);
    for (const t of [...eventTaps]) t({ type: "portal.resync", account: "acc" } as never);
    await vi.advanceTimersByTimeAsync(1000);
    expect(beats).toHaveBeenCalledTimes(1);
  });
  it("an app that changes its title every second does not send every second", async () => {
    await start();
    beats.mockClear();
    for (let i = 0; i < 300; i++) { share("p1", "clock", `12:0${i}`); await vi.advanceTimersByTimeAsync(1000); }
    expect(beats.mock.calls.length).toBeLessThanOrEqual(5 * 20);
    // Left alone for a while, the next change is told within a second again.
    await vi.advanceTimersByTimeAsync(MIN); beats.mockClear();
    share("p1", "plan"); await vi.advanceTimersByTimeAsync(1000);
    expect(last().body.live).toMatchObject({ key: "plan" });
  });
  it("25 people who stay where they are draw nothing again, and one who moves draws once", async () => {
    await start();
    const say = (key = "plan") => { for (let i = 0; i < 25; i++) hear(at(key, { since: 5, with: "u_me" }), { id: `p${i}`, name: `Person ${i}` }); };
    say();
    let drawn = 0;
    const stop = effect(() => { peopleHere.value; peopleReached.value; followersHere.value; drawn++; });
    drawn = 0;
    for (let i = 0; i < 9; i++) { await vi.advanceTimersByTimeAsync(tick); say(); }
    expect(drawn).toBe(0);
    hear(at("budget", { since: 9, with: "u_me" }), { id: "p3", name: "Person 3" });
    expect(drawn).toBe(1);
    hear(undefined, { id: "p3", bye: true });
    expect(peopleHere.value).toHaveLength(24);
    stop();
  });
});

describe("Show teammates what I have open", () => {
  it("off, says online and nothing else", async () => {
    share("p1", "plan");
    await start({ [SHOW_OPEN_KEY]: false });
    expect(beats).toHaveBeenCalled();
    for (const c of beats.mock.calls) expect(c[2]).toEqual({ session: expect.any(String) });
  });
  it("says nothing about the window until the choice is known", async () => {
    vi.spyOn(api, "coreSettings").mockRejectedValue(new Error("away"));
    wirePeopleHere();
    await vi.advanceTimersByTimeAsync(1000);
    expect(showOpen.value).toBeNull();
    expect(last().body).not.toHaveProperty("live");
  });
  it("takes back what was shown as soon as it is turned off, and goes back when it cannot be saved", async () => {
    await start();
    const save = vi.spyOn(api, "saveCoreSettings").mockResolvedValue({} as never);
    beats.mockClear();
    setShowOpen(false);
    expect(save).toHaveBeenCalledWith({ [SHOW_OPEN_KEY]: false });
    expect(last().body).not.toHaveProperty("live");
    save.mockRejectedValue(new Error("disk"));
    setShowOpen(true);
    await vi.advanceTimersByTimeAsync(0);
    expect(showOpen.value).toBe(false);
  });
});

describe("who is shown", () => {
  it("comes and goes with the heartbeats, and is kept to the workspace in front", async () => {
    await start();
    hear(at("plan"));
    hear(undefined, { id: "zed", name: "Zed", ws: "acc/ws2" });
    expect(peopleHere.value).toMatchObject([{ name: "Priya", item: { key: "plan" } }]);
    contexts.value = tree({ ...team, workspace: "acc/ws2" });
    expect(peopleHere.value.map((p) => p.name)).toEqual(["Zed"]);
    contexts.value = tree(team);
    await vi.advanceTimersByTimeAsync(PRESENCE_TTL_MS + 20_000);
    expect(peopleHere.value).toEqual([]);
    contexts.value = tree({ workspace: "personal" });
    hear(at("plan"));
    expect(peopleHere.value).toEqual([]);
  });
});

describe("following", () => {
  const priya = () => must(peopleHere.value.find((p) => p.id === "priya"));
  const front = () => focused.value;
  /** The app in front says it shows what it was asked to open. */
  const arrive = (key: string) => share(must(front()).id, key);
  const begin = async (key = "a") => { await start(); hear(at(key)); follow(priya()); };

  it("goes to their item at once, then to each next one after a pause in typing", async () => {
    await begin();
    expect(front()).toMatchObject({ appId: CANVAS, params: { sharedItem: "a" } });
    arrive("a");
    expect(following.value).toMatchObject({ name: "Priya", landed: true });
    window.dispatchEvent(new Event("pointerdown"));
    hear(at("b"));
    expect(following.value?.key).toBe("a");
    await vi.advanceTimersByTimeAsync(FOLLOW_IDLE_MS - 500);
    window.dispatchEvent(new Event("keydown"));
    await vi.advanceTimersByTimeAsync(FOLLOW_IDLE_MS - 500);
    expect(following.value?.key).toBe("a");
    await vi.advanceTimersByTimeAsync(600);
    expect(following.value?.key).toBe("b");
    arrive("b");
    expect(following.value).not.toBeNull();
  });
  it("tells teammates it was led there, without counting as the person's own move", async () => {
    await start();
    const since = (last().body.live as { since: number }).since;
    await vi.advanceTimersByTimeAsync(5000);
    hear(at("a"));
    follow(priya());
    arrive("a");
    await vi.advanceTimersByTimeAsync(1000);
    expect(last().body.live).toMatchObject({ key: "a", via: "follow", since });
  });
  it("never follows someone who was led there, so two who follow each other stay put", async () => {
    await begin();
    arrive("a");
    hear(at("c", { via: "follow" }));
    await vi.advanceTimersByTimeAsync(FOLLOW_IDLE_MS * 2);
    expect(following.value).toMatchObject({ key: "a" });
  });
  it("stays put while they are at something that is not shared", async () => {
    await begin();
    arrive("a");
    const here = front()?.id;
    hear({ v: 1, app: TERM, since: Date.now() });
    await vi.advanceTimersByTimeAsync(FOLLOW_IDLE_MS * 2);
    expect(front()?.id).toBe(here);
    expect(followedPerson.value?.app?.name).toBe("Terminal");
  });
  it("ends when the person goes to another pane, or opens another item in this one", async () => {
    await begin();
    arrive("a");
    show("p9", TERM);
    expect(following.value).toBeNull();
    show("p1");
    follow(priya());
    arrive("a");
    expect(following.value).not.toBeNull();
    arrive("mine");
    expect(following.value).toBeNull();
  });
  it("ends when they leave, on Stop, and in another workspace", async () => {
    await begin();
    hear(undefined, { bye: true });
    expect(following.value).toBeNull();
    hear(at("a")); follow(priya()); stopFollowing();
    expect(following.value).toBeNull();
    follow(priya());
    contexts.value = tree({ ...team, workspace: "acc/ws2" });
    expect(following.value).toBeNull();
  });
  it("goes there once, without following", async () => {
    await start();
    hear(at("a"));
    expect(goToPerson(priya())).toBe(true);
    expect(front()?.params).toMatchObject({ sharedItem: "a" });
    hear(at("b"));
    await vi.advanceTimersByTimeAsync(FOLLOW_IDLE_MS * 2);
    expect(front()?.params).toMatchObject({ sharedItem: "a" });
  });
});
