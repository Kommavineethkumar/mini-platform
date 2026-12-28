// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ContextsTree } from "@mini/types";
import { resetCollab, setAppCollabMode } from "./collabScope";
import { apps, contexts, toasts } from "./store";
import { MESSAGES, afterReport, backWords, closedWords, goneWords, noteUnsent, parseUnsent, refusedWords, sentWords, unsentClosed, wireUnsent, type Unsent } from "./unsent";

const open = vi.hoisted(() => ({ apps: new Set<string>(), launched: [] as string[] }));
const host = vi.hoisted(() => ({ invoke: vi.fn() }));
vi.mock("../api/client", async (orig) => { const real = await orig<{ api: object }>(); return { ...real, api: { ...real.api, invoke: host.invoke } }; });
vi.mock("../frame/bridge", async (orig) => ({ ...(await orig<object>()), framesOf: (id: string) => (open.apps.has(id) ? [{}] : []) }));
vi.mock("./launcher", async (orig) => ({ ...(await orig<object>()), openApp: (a: { id: string }) => { open.launched.push(a.id); } }));

const CHORES = "dev.mini.chores", TEAM = "w:acc/org/ws", NOW = Date.now();
const tree = (over: { status?: "online" | "offline"; workspace?: string; role?: string } = {}): ContextsTree => ({
  local: [{ id: "home", name: "Home" }],
  accounts: [{
    id: "acc", portalUrl: "https://portal.example", status: over.status ?? "online", user: { id: "u1", email: "asha@example.com", name: "Asha" },
    orgs: [{ id: "org", name: "Acme", role: "member", workspaces: [{ id: "ws", name: "Home team", role: over.role ?? "member", projects: [] }, { id: "ws2", name: "Other", role: "member", projects: [] }] }],
  }],
  active: { account: "acc", org: "org", workspace: over.workspace ?? "ws" },
}) as ContextsTree;
const offline = (waiting: number, room = "chores") => ({ room, status: "offline" as const, readOnly: false, peers: [], waiting });
const live = (room = "chores", waiting?: number) => ({ room, status: "live" as const, readOnly: false, peers: [], waiting });
const said = () => toasts.value.map((t) => t.text);

describe("afterReport", () => {
  const one: Unsent[] = [{ appId: CHORES, scopeKey: TEAM, rooms: { chores: 2 }, at: 1 }];
  it("starts a record only offline, and only with something waiting", () => {
    expect(afterReport([], CHORES, TEAM, offline(2), 1)).toEqual(one);
    expect(afterReport([], CHORES, TEAM, live("chores", 2), 1)).toEqual([]);
    expect(afterReport([], CHORES, TEAM, offline(0), 1)).toEqual([]);
  });
  it("counts down as they go out, and ends at none", () => {
    expect(afterReport(one, CHORES, TEAM, live("chores", 1), 5)[0].rooms).toEqual({ chores: 1 });
    expect(afterReport(one, CHORES, TEAM, live(), 5)).toEqual([]);
  });
  it("keeps the count when the room closes or has not loaded: neither says that anything was sent", () => {
    expect(afterReport(one, CHORES, TEAM, { room: "chores", status: "closed" }, 5)).toBe(one);
    expect(afterReport(one, CHORES, TEAM, { room: "chores", status: "loading" }, 5)).toBe(one);
  });
  it("keeps rooms, apps and places apart", () => {
    const two = afterReport(one, CHORES, TEAM, offline(1, "later"), 5);
    expect(afterReport(two, CHORES, TEAM, live(), 6)[0].rooms).toEqual({ later: 1 });
    expect(afterReport(one, CHORES, "w:acc/org/ws2", live(), 6)).toBe(one);
    expect(afterReport(one, "dev.mini.notes", TEAM, live(), 6)).toBe(one);
  });
});

it("reads back only what is whole and recent", () => {
  const good = { appId: CHORES, scopeKey: TEAM, rooms: { chores: 2 }, at: NOW };
  expect(parseUnsent([good, { ...good, at: NOW - 31 * 86_400_000 }, { ...good, rooms: { chores: -1, b: "3" } }, null, 4], NOW)).toEqual([good]);
  expect(parseUnsent({}, NOW)).toEqual([]);
});

it("words one change and several", () => {
  expect(closedWords(1, "Chores")).toBe("1 change in Chores is not sent yet. It goes out when that work is open and you are online.");
  expect(backWords(3, "Chores")).toBe("3 changes in Chores wait to be sent. Open that work to send them.");
});

describe("what is said", () => {
  let stop: (() => void) | undefined;
  beforeEach(() => {
    vi.useFakeTimers();
    localStorage.clear(); open.apps.clear(); open.launched.length = 0; toasts.value = [];
    apps.value = [{ id: CHORES, enabled: true, manifest: { id: CHORES, name: "Chores", views: [{ id: "main" }] } }] as never;
    contexts.value = tree();
  });
  afterEach(() => { stop?.(); stop = undefined; resetCollab(); contexts.value = null; apps.value = []; vi.useRealTimers(); });

  it("says it when the last view closes, and not when the view only moved or another is open", () => {
    noteUnsent(CHORES, TEAM, offline(2));
    open.apps.add(CHORES);
    unsentClosed(CHORES, TEAM); vi.advanceTimersByTime(2000);
    expect(said()).toEqual([]);
    open.apps.clear();
    unsentClosed(CHORES, TEAM); vi.advanceTimersByTime(2000);
    expect(said()).toEqual([closedWords(2, "Chores")]);
  });
  it("calls messages by their name, and changes when both wait", () => {
    noteUnsent(CHORES, TEAM, offline(1, MESSAGES));
    unsentClosed(CHORES, TEAM); vi.advanceTimersByTime(2000);
    expect(said()).toEqual(["1 message in Chores is not sent yet. It goes out when Chores is open and you are online."]);
    toasts.value = [];
    stop = wireUnsent(); vi.advanceTimersByTime(10_000);
    expect(said()).toEqual(["1 message in Chores waits to be sent. Open Chores to send it."]);
    toasts.value = [];
    noteUnsent(CHORES, TEAM, offline(2));
    unsentClosed(CHORES, TEAM); vi.advanceTimersByTime(2000);
    expect(said()).toEqual([closedWords(3, "Chores")]);
  });
  it("says nothing when all was sent before closing", () => {
    noteUnsent(CHORES, TEAM, offline(2)); noteUnsent(CHORES, TEAM, live());
    unsentClosed(CHORES, TEAM); vi.advanceTimersByTime(2000);
    expect(said()).toEqual([]);
    expect(localStorage.length).toBe(0);
  });
  it("has no messages left to tell of in a project once the app sent them from elsewhere in the workspace", () => {
    const P1 = "j:acc/org/ws/p1";
    noteUnsent(CHORES, P1, offline(1, MESSAGES)); noteUnsent(CHORES, P1, offline(2));
    noteUnsent(CHORES, "w:acc/org/ws2", offline(1, MESSAGES)); noteUnsent("dev.mini.notes", P1, offline(1, MESSAGES));
    // One queue for the whole workspace: opened in another of its projects, or in all of it, the app sends what waits.
    noteUnsent(CHORES, TEAM, live(MESSAGES));
    const kept = JSON.parse(localStorage.getItem("mini.unsentTeamChanges.v1") ?? "[]") as Unsent[];
    expect(kept.map((u) => [u.appId, u.scopeKey, u.rooms])).toEqual([[CHORES, "w:acc/org/ws2", { [MESSAGES]: 1 }], ["dev.mini.notes", P1, { [MESSAGES]: 1 }], [CHORES, P1, { chores: 2 }]]);
    // Two workspaces whose ids begin with their account are two.
    noteUnsent(CHORES, "j:acc/org/acc/ws/p1", offline(3, MESSAGES)); noteUnsent(CHORES, "w:acc/org/acc/ws2", live(MESSAGES));
    expect(localStorage.getItem("mini.unsentTeamChanges.v1")).toContain("j:acc/org/acc/ws/p1");
    noteUnsent(CHORES, "w:acc/org/acc/ws", live(MESSAGES));
    expect(localStorage.getItem("mini.unsentTeamChanges.v1")).not.toContain("j:acc/org/acc/ws/p1");
    // Offline again elsewhere, the same messages are counted there, once.
    localStorage.clear();
    noteUnsent(CHORES, P1, offline(1, MESSAGES)); noteUnsent(CHORES, TEAM, offline(1, MESSAGES)); noteUnsent(CHORES, TEAM, live(MESSAGES));
    expect(localStorage.length).toBe(0);
  });
  it("says it once each time the account comes back, with a way to open the app", () => {
    noteUnsent(CHORES, TEAM, offline(2));
    contexts.value = tree({ status: "offline" });
    stop = wireUnsent(); vi.advanceTimersByTime(10_000);
    expect(said()).toEqual([]);
    contexts.value = tree(); vi.advanceTimersByTime(8500);
    expect(said()).toEqual([backWords(2, "Chores")]);
    toasts.value[0].onAction!();
    toasts.value = [];
    contexts.value = tree(); vi.advanceTimersByTime(10_000); // a refreshed tree is no news
    expect(said()).toEqual([]);
    expect(open.launched).toEqual([CHORES]);
  });
  it("says what is held for a project that was taken from its person, once, and only when the Portal said so", () => {
    const P = "j:acc/org/ws/p1", withProject = (status?: "online" | "offline", has = true) => {
      const t = tree({ status });
      (t.accounts[0].orgs[0].workspaces[0].projects as unknown[]) = has ? [{ id: "p1", name: "Launch", role: "member" }] : [];
      return t;
    };
    contexts.value = withProject("offline");
    noteUnsent(CHORES, P, offline(2)); noteUnsent(CHORES, TEAM, offline(1));
    stop = wireUnsent();
    contexts.value = withProject("online"); vi.advanceTimersByTime(1000);
    expect(said()).toEqual([]);
    contexts.value = withProject("online", false);
    expect(said()).toEqual([goneWords(2, "Chores", "Launch")]);
    expect(said()[0]).toBe("2 changes you made offline in Chores were not sent: Launch is no longer open to you. They are kept on this device and go out if you get Launch back.");
    contexts.value = withProject("online", false); vi.advanceTimersByTime(1000);
    expect(said()).toHaveLength(1);
    // Signed out of the account: no word from the Portal about the place.
    toasts.value = []; contexts.value = withProject("online"); contexts.value = { ...tree(), accounts: [] };
    expect(said()).toEqual([]);
  });
  it("is quiet where opening the app would not send them: another workspace, a personal copy, a viewer, an open app", () => {
    noteUnsent(CHORES, TEAM, offline(2));
    const back = () => { toasts.value = []; stop?.(); stop = wireUnsent(); vi.advanceTimersByTime(10_000); return said(); };
    contexts.value = tree({ workspace: "ws2" }); expect(back()).toEqual([]);
    contexts.value = tree({ role: "viewer" }); expect(back()).toEqual([]);
    contexts.value = tree();
    setAppCollabMode(CHORES, "personal"); expect(back()).toEqual([]);
    setAppCollabMode(CHORES, "team");
    open.apps.add(CHORES); expect(back()).toEqual([]);
    open.apps.clear(); expect(back()).toEqual([backWords(2, "Chores")]);
  });
  it("finds the team changes of Notes from its personal copy too, since Notes holds both", () => {
    apps.value = [{ id: "dev.mini.notes", enabled: true, manifest: { id: "dev.mini.notes", name: "Notes", views: [{ id: "main" }] } }] as never;
    noteUnsent("dev.mini.notes", TEAM, offline(1));
    setAppCollabMode("dev.mini.notes", "personal");
    stop = wireUnsent(); vi.advanceTimersByTime(10_000);
    expect(said()).toEqual([backWords(1, "Notes")]);
  });
  describe("an app that can send without being opened", () => {
    const BOARD = "dev.mini.teamboard", SEND = "teamboard.waiting.send.v1";
    beforeEach(() => {
      host.invoke.mockReset();
      apps.value = [{ id: BOARD, enabled: true, manifest: { id: BOARD, name: "Team Board", views: [{ id: "main" }], actions: [{ id: SEND }] } }] as never;
    });
    const back = async (output: unknown) => { host.invoke.mockResolvedValue({ status: "ok", output, invocation: "i" }); stop = wireUnsent(); await vi.advanceTimersByTimeAsync(10_000); return said(); };
    it("is asked to once, in the place in front, and what went out is not waited for any more", async () => {
      noteUnsent(BOARD, TEAM, offline(3, "~tasks"));
      expect(await back({ room: "tasks", sent: 3, refused: 0, left: 0 })).toEqual([sentWords(3, "Team Board")]);
      expect(host.invoke).toHaveBeenCalledExactlyOnceWith({ action: SEND, input: {}, context: tree().active });
      expect(localStorage.length).toBe(0);
    });
    it("says what is left, and what was not taken", async () => {
      noteUnsent(BOARD, TEAM, offline(3, "~tasks"));
      expect(await back({ room: "tasks", sent: 1, refused: 1, left: 1 })).toEqual([refusedWords(1, "Team Board"), backWords(1, "Team Board")]);
    });
    it("leaves it to an open view, and says what waits as before when it did not answer", async () => {
      noteUnsent(BOARD, TEAM, offline(2, "~tasks"));
      open.apps.add(BOARD);
      expect(await back({ room: "tasks", sent: 2, refused: 0, left: 0 })).toEqual([]);
      expect(host.invoke).not.toHaveBeenCalled();
      open.apps.clear(); stop?.();
      host.invoke.mockRejectedValue(new Error("no")); stop = wireUnsent(); await vi.advanceTimersByTimeAsync(10_000);
      expect(said()).toEqual([backWords(2, "Team Board")]);
    });
  });
  it("leaves an app that is gone alone", () => {
    noteUnsent(CHORES, TEAM, offline(2));
    apps.value = [];
    stop = wireUnsent(); vi.advanceTimersByTime(10_000);
    expect(said()).toEqual([]);
  });
});
