// @vitest-environment happy-dom
// Customs (labs), the crossing (state/roomAsk.ts, frame/RoomAskCard.tsx): the Agent's `room.ask` makes the shell show its
// own card; only the person's press of "Go to <room> and ask" enters that Room and hands the question to the Agent there as
// an unsent draft. Any other app, the lab off, a hidden view, an unknown or the same Room: refused, and no card shows.
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";

const HOST = "http://127.0.0.1:7410";

// Entering a Room re-arranges the whole window (roomsStore's own tests cover that); here it only has to say where it went.
vi.mock("./roomsStore", async (orig) => {
  const m = await orig<typeof import("./roomsStore")>();
  return { ...m, enterRoom: vi.fn((id: string) => { if (id === "rm_locked01") return false; m.currentRoomId.value = id; return true; }) };
});
vi.mock("./store", async (orig) => ({ ...(await orig<typeof import("./store")>()), openView: vi.fn(() => "v_agent") }));

type Mods = {
  ask: typeof import("./roomAsk");
  msg: typeof import("./bridgeMsg");
  bridge: typeof import("../frame/bridge");
  labs: typeof import("./labs");
  rooms: typeof import("./roomsStore");
  model: typeof import("./rooms");
  frames: typeof import("./frames");
  store: typeof import("./store");
  Card: typeof import("../frame/RoomAskCard")["RoomAskCardMount"];
};
let m: Mods;

beforeAll(async () => {
  (window as unknown as { happyDOM: { setURL(u: string): void } }).happyDOM.setURL(`${HOST}/`);
  (window as unknown as Record<string, unknown>).__MINI__ = Object.freeze({ token: "shell-token", hostUrl: HOST });
  vi.stubGlobal("fetch", async () => new Response("{}", { status: 200, headers: { "content-type": "application/json" } }));
  await (await import("../api/client")).bootstrap();
  m = {
    ask: await import("./roomAsk"), msg: await import("./bridgeMsg"), bridge: await import("../frame/bridge"), labs: await import("./labs"),
    rooms: await import("./roomsStore"), model: await import("./rooms"), frames: await import("./frames"), store: await import("./store"),
    Card: (await import("../frame/RoomAskCard")).RoomAskCardMount,
  };
});

let root: HTMLElement | null = null;
const unregister: (() => void)[] = [];
afterEach(() => {
  if (root) { render(null, root); root.remove(); root = null; }
  m.ask.roomAskCard.value?.settle(false);
  m.ask.roomAskCard.value = null;
  unregister.splice(0).forEach((f) => f());
  m.labs.resetLabsForTest();
  m.rooms.__resetRoomsForTests();
  m.frames.visibleFrames.value = new Set();
  vi.mocked(m.store.openView).mockClear();
});

const ATLAS = { id: "rm_atlas001", name: "Client Atlas" };
const BIRCH = { id: "rm_birch001", name: "Client Birch" };
const Q = "What was the last quote we gave Birch, and for how many seats?";

function twoRooms() {
  const now = Date.now();
  const room = (id: string, name: string) => ({ id, name, layout: { kind: "bundle" } as never, tabs: {}, members: [], focus: "c0", zoom: null, origin: "save", pinned: false, visitedAt: now, visits: [], createdAt: now, updatedAt: now }) as unknown as import("./rooms").Room;
  m.rooms.roomsState.value = { ...m.model.emptyRooms(), rooms: [room(ATLAS.id, ATLAS.name), room(BIRCH.id, BIRCH.name), room("rm_locked01", "Locked")] };
  m.rooms.currentRoomId.value = ATLAS.id;
}

/** A registered frame of `appId`, on screen unless told otherwise; `send` posts as it, `posted` is what the shell told it. */
function frame(appId: string, o: { visible?: boolean } = {}) {
  const posted: Record<string, unknown>[] = [];
  const win = { postMessage: (d: unknown) => { posted.push(d as Record<string, unknown>); } } as unknown as Window;
  const itemId = `v_${appId}`;
  const reg = m.bridge.registerFrame({ itemId, appId, win, hostOrigin: HOST, handler: () => {} });
  unregister.push(reg.unregister);
  if (o.visible !== false) m.frames.visibleFrames.value = new Set([...m.frames.visibleFrames.peek(), itemId]);
  const send = (data: Record<string, unknown>) => window.dispatchEvent(new MessageEvent("message", { data: { mini: 1, ...data }, source: win as unknown as MessageEventSource, origin: "null" }));
  const results = () => posted.filter((p) => p.type === "room.ask.result");
  return { send, posted, results };
}

function on() { twoRooms(); m.labs.labCustoms.value = true; }

describe("room.ask on the wire", () => {
  const win = {} as Window;
  const ev = (data: unknown) => ({ data, source: win, origin: "null" });
  it("takes fresh: true only, and nothing else in its place", () => {
    expect(m.msg.parseAppMessage(ev({ mini: 1, type: "room.ask", id: "a1", room: "rm_birch001", text: "", fresh: true }), win)).toEqual({ type: "room.ask", id: "a1", room: "rm_birch001", text: "", fresh: true });
    expect(m.msg.parseAppMessage(ev({ mini: 1, type: "room.ask", id: "a1", room: "rm_birch001", text: "", fresh: "yes" }), win)).toBeNull();
    expect(m.msg.parseAppMessage(ev({ mini: 1, type: "room.ask", id: "a1", room: "rm_birch001", text: "", fresh: false }), win)).toBeNull();
  });

  it("needs an id, a Room id and a question, each bounded", () => {
    expect(m.msg.parseAppMessage(ev({ mini: 1, type: "room.ask", id: "a1", room: "rm_birch001", text: Q }), win)).toEqual({ type: "room.ask", id: "a1", room: "rm_birch001", text: Q });
    expect(m.msg.parseAppMessage(ev({ mini: 1, type: "room.ask", room: "rm_birch001", text: Q }), win)).toBeNull();
    expect(m.msg.parseAppMessage(ev({ mini: 1, type: "room.ask", id: "a1", text: Q }), win)).toBeNull();
    expect(m.msg.parseAppMessage(ev({ mini: 1, type: "room.ask", id: "a1", room: "x".repeat(65), text: Q }), win)).toBeNull();
    expect(m.msg.parseAppMessage(ev({ mini: 1, type: "room.ask", id: "a1", room: "rm_birch001", text: "x".repeat(4001) }), win)).toBeNull();
    expect(m.msg.parseAppMessage(ev({ mini: 1, type: "room.ask", id: "a1", room: "rm_birch001", text: 7 }), win)).toBeNull();
  });
});

describe("decideRoomAsk (pure)", () => {
  const world = { lab: true, visible: true, current: ATLAS.id, rooms: [ATLAS, BIRCH], busy: false };
  it("says yes only to the Agent, with the lab on, from a view on screen, for another known Room, with words to ask", () => {
    expect(m.ask.decideRoomAsk("dev.mini.agent", { room: BIRCH.id, text: `  ${Q}\u0007 ` }, world)).toEqual({ ok: true, room: BIRCH, text: `${Q}` });
    expect(m.ask.decideRoomAsk("dev.test.app", { room: BIRCH.id, text: Q }, world)).toEqual({ ok: false, reason: "refused" });
    expect(m.ask.decideRoomAsk("dev.mini.browser", { room: BIRCH.id, text: Q }, world)).toEqual({ ok: false, reason: "refused" });
    expect(m.ask.decideRoomAsk("dev.mini.agent", { room: BIRCH.id, text: Q }, { ...world, lab: false })).toEqual({ ok: false, reason: "refused" });
    expect(m.ask.decideRoomAsk("dev.mini.agent", { room: BIRCH.id, text: Q }, { ...world, visible: false })).toEqual({ ok: false, reason: "refused" });
    expect(m.ask.decideRoomAsk("dev.mini.agent", { room: "rm_nowhere1", text: Q }, world)).toEqual({ ok: false, reason: "refused" });
    expect(m.ask.decideRoomAsk("dev.mini.agent", { room: ATLAS.id, text: Q }, world)).toEqual({ ok: false, reason: "refused" });
    expect(m.ask.decideRoomAsk("dev.mini.agent", { room: BIRCH.id, text: " \n\t" }, world)).toEqual({ ok: false, reason: "refused" });
    expect(m.ask.decideRoomAsk("dev.mini.agent", { room: BIRCH.id, text: Q }, { ...world, busy: true })).toEqual({ ok: false, reason: "busy" });
  });

  it("a fresh start carries no words: with words it is refused, so it is never half of each", () => {
    expect(m.ask.decideRoomAsk("dev.mini.agent", { room: BIRCH.id, text: "", fresh: true }, world)).toEqual({ ok: true, room: BIRCH, text: "", fresh: true });
    expect(m.ask.decideRoomAsk("dev.mini.agent", { room: BIRCH.id, text: " \u0007 ", fresh: true }, world)).toEqual({ ok: true, room: BIRCH, text: "", fresh: true });
    expect(m.ask.decideRoomAsk("dev.mini.agent", { room: BIRCH.id, text: Q, fresh: true }, world)).toEqual({ ok: false, reason: "refused" });
    expect(m.ask.decideRoomAsk("dev.test.app", { room: BIRCH.id, text: "", fresh: true }, world)).toEqual({ ok: false, reason: "refused" });
    expect(m.ask.decideRoomAsk("dev.mini.agent", { room: ATLAS.id, text: "", fresh: true }, world)).toEqual({ ok: false, reason: "refused" });
    expect(m.ask.decideRoomAsk("dev.mini.agent", { room: BIRCH.id, text: "", fresh: true }, { ...world, lab: false })).toEqual({ ok: false, reason: "refused" });
  });

  it("each press gets its own crossing id", () => {
    const a = m.ask.crossingParams("q", undefined, false), b = m.ask.crossingParams("q", undefined, false);
    expect(a.crossing).not.toBe(b.crossing);
    expect(a).not.toHaveProperty("from");
  });

  it("cleans the question: line breaks kept, control and direction marks dropped", () => {
    expect(m.ask.cleanRoomAskText("a\r\nb‮c\td")).toBe("a\nb c\td");
  });
});

describe("the shell's card", () => {
  it("shows for the Agent's ask, and only the person's press goes there and hands the question over as an unsent draft", async () => {
    on();
    const agent = frame("dev.mini.agent");
    agent.send({ type: "room.ask", id: "a1", room: BIRCH.id, text: Q });
    // Nothing moved yet: the card waits for the person.
    expect(m.ask.roomAskCard.value).toMatchObject({ roomId: BIRCH.id, roomName: "Client Birch", text: Q });
    expect(m.rooms.currentRoomId.value).toBe(ATLAS.id);
    expect(m.store.openView).not.toHaveBeenCalled();
    expect(agent.results()).toEqual([]);

    root = document.createElement("div");
    document.body.appendChild(root);
    await act(() => render(h(m.Card, {}), root!));
    const dlg = document.querySelector("[role=dialog]")!;
    expect(dlg.textContent).toContain("Ask in Client Birch?");
    expect(document.querySelector("[data-testid=room-ask-question]")!.textContent).toBe(Q);
    const buttons = [...dlg.querySelectorAll(".df button")].map((b) => b.textContent);
    expect(buttons).toEqual(["Cancel", "Go to Client Birch and ask"]);

    await act(() => ([...dlg.querySelectorAll(".df button")].find((b) => b.textContent === "Go to Client Birch and ask") as HTMLButtonElement).click());
    expect(m.rooms.currentRoomId.value).toBe(BIRCH.id);
    expect(m.store.openView).toHaveBeenCalledTimes(1);
    // Round fifty-nine: a one-time crossing id, and the shell's own name for the Room it left.
    expect(m.store.openView).toHaveBeenCalledWith({ appId: "dev.mini.agent", viewId: "main", params: { prefill: Q, source: "customs", crossing: expect.stringMatching(/^cx_[a-z0-9]{16}$/), from: "Client Atlas" } });
    const params = vi.mocked(m.store.openView).mock.calls[0][0].params as Record<string, unknown>;
    expect(params).not.toHaveProperty("send");
    expect(params).not.toHaveProperty("fresh");
    expect(agent.results()).toEqual([{ mini: 1, type: "room.ask.result", re: "a1", ok: true }]);
    expect(m.ask.roomAskCard.value).toBeNull();
    expect(document.querySelector("[role=dialog]")).toBeNull();
  });

  it("lets the keyboard scroll a long question, and is no stop for a short one", async () => {
    on();
    const agent = frame("dev.mini.agent");
    root = document.createElement("div");
    document.body.appendChild(root);
    const stop = async (id: string, text: string) => {
      agent.send({ type: "room.ask", id, room: BIRCH.id, text });
      await act(() => render(h(m.Card, {}), root as HTMLElement));
      const at = document.querySelector("[data-testid=room-ask-question]")?.getAttribute("tabindex");
      await act(() => m.ask.roomAskCard.value?.settle(false));
      return at;
    };
    expect(await stop("l1", Q)).toBeNull();
    expect(await stop("l2", "Why? ".repeat(200))).toBe("0");
  });

  it("Cancel changes nothing and answers declined", async () => {
    on();
    const agent = frame("dev.mini.agent");
    agent.send({ type: "room.ask", id: "a2", room: BIRCH.id, text: Q });
    root = document.createElement("div");
    document.body.appendChild(root);
    await act(() => render(h(m.Card, {}), root!));
    await act(() => ([...document.querySelectorAll("[role=dialog] .df button")].find((b) => b.textContent === "Cancel") as HTMLButtonElement).click());
    expect(m.rooms.currentRoomId.value).toBe(ATLAS.id);
    expect(m.store.openView).not.toHaveBeenCalled();
    expect(agent.results()).toEqual([{ mini: 1, type: "room.ask.result", re: "a2", ok: false, reason: "declined" }]);
    // A late second answer counts for nothing.
    expect(m.ask.roomAskCard.value).toBeNull();
  });

  it("start fresh: the card shows no question, and only the press opens an empty new chat there", async () => {
    on();
    const agent = frame("dev.mini.agent");
    agent.send({ type: "room.ask", id: "f1", room: BIRCH.id, text: "", fresh: true });
    expect(m.ask.roomAskCard.value).toMatchObject({ roomId: BIRCH.id, text: "", fresh: true });
    expect(m.store.openView).not.toHaveBeenCalled();
    root = document.createElement("div");
    document.body.appendChild(root);
    await act(() => render(h(m.Card, {}), root as HTMLElement));
    const dlg = document.querySelector("[role=dialog]") as Element;
    expect(dlg.textContent).toContain("Start fresh in Client Birch?");
    expect(dlg.textContent).toContain("Nothing crosses, not even your question.");
    expect(document.querySelector("[data-testid=room-ask-question]")).toBeNull();
    const buttons = [...dlg.querySelectorAll(".df button")].map((b) => b.textContent);
    expect(buttons).toEqual(["Cancel", "Go to Client Birch and start fresh"]);
    await act(() => ([...dlg.querySelectorAll(".df button")].find((b) => b.textContent === "Go to Client Birch and start fresh") as HTMLButtonElement).click());
    expect(m.rooms.currentRoomId.value).toBe(BIRCH.id);
    expect(m.store.openView).toHaveBeenCalledWith({ appId: "dev.mini.agent", viewId: "main", params: { source: "customs", crossing: expect.stringMatching(/^cx_/), from: "Client Atlas", fresh: true } });
    expect(agent.results()).toEqual([{ mini: 1, type: "room.ask.result", re: "f1", ok: true }]);
  });

  it("from the hallway the hand-off names no Room it came from", () => {
    on();
    m.rooms.currentRoomId.value = null;
    const agent = frame("dev.mini.agent");
    agent.send({ type: "room.ask", id: "w1", room: BIRCH.id, text: Q });
    m.ask.roomAskCard.value?.settle(true);
    const call = vi.mocked(m.store.openView).mock.calls[0];
    const params = call?.[0].params as Record<string, unknown>;
    expect(params).toMatchObject({ prefill: Q, source: "customs" });
    expect(params).not.toHaveProperty("from");
  });

  it("refuses every other app, a hidden Agent view and the lab off, with no card", () => {
    on();
    const other = frame("dev.test.app");
    other.send({ type: "room.ask", id: "o1", room: BIRCH.id, text: Q });
    expect(other.results()).toEqual([{ mini: 1, type: "room.ask.result", re: "o1", ok: false, reason: "refused" }]);
    const hidden = frame("dev.mini.agent", { visible: false });
    hidden.send({ type: "room.ask", id: "h1", room: BIRCH.id, text: Q });
    expect(hidden.results()).toEqual([{ mini: 1, type: "room.ask.result", re: "h1", ok: false, reason: "refused" }]);
    m.labs.labCustoms.value = false;
    m.frames.visibleFrames.value = new Set(["v_dev.mini.agent"]);
    hidden.send({ type: "room.ask", id: "h2", room: BIRCH.id, text: Q });
    expect(hidden.results().at(-1)).toEqual({ mini: 1, type: "room.ask.result", re: "h2", ok: false, reason: "refused" });
    expect(m.ask.roomAskCard.value).toBeNull();
    expect(m.rooms.currentRoomId.value).toBe(ATLAS.id);
    expect(m.store.openView).not.toHaveBeenCalled();
  });

  it("asks one thing at a time, and says failed when the Room cannot be opened or the lab went off meanwhile", () => {
    on();
    const agent = frame("dev.mini.agent");
    agent.send({ type: "room.ask", id: "b1", room: "rm_locked01", text: Q });
    agent.send({ type: "room.ask", id: "b2", room: BIRCH.id, text: Q });
    expect(agent.results()).toEqual([{ mini: 1, type: "room.ask.result", re: "b2", ok: false, reason: "busy" }]);
    m.ask.roomAskCard.value!.settle(true);
    expect(agent.results().at(-1)).toEqual({ mini: 1, type: "room.ask.result", re: "b1", ok: false, reason: "failed" });
    expect(m.store.openView).not.toHaveBeenCalled();

    agent.send({ type: "room.ask", id: "b3", room: BIRCH.id, text: Q });
    m.labs.labCustoms.value = false;
    m.ask.roomAskCard.value!.settle(true);
    expect(agent.results().at(-1)).toEqual({ mini: 1, type: "room.ask.result", re: "b3", ok: false, reason: "refused" });
    expect(m.rooms.currentRoomId.value).toBe(ATLAS.id);
    expect(m.store.openView).not.toHaveBeenCalled();
  });
});
