// @vitest-environment happy-dom
// Customs (labs), a paste from another Room's pane (state/roomPaste.ts): the shell remembers what the person selects in a
// visible, focused pane while the window is in a Room, and answers the Agent's `room.paste` with that Room's id and name
// only, `here` for words selected in this Room or the hallway, and nothing for any other app, the lab off or a hidden view.
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { signal } from "@preact/signals";

const HOST = "http://127.0.0.1:7410";
const focus = signal<{ id: string } | null>(null);

vi.mock("./store", async (orig) => ({ ...(await orig<typeof import("./store")>()), focused: focus }));

type Mods = {
  paste: typeof import("./roomPaste");
  bridge: typeof import("../frame/bridge");
  labs: typeof import("./labs");
  rooms: typeof import("./roomsStore");
  model: typeof import("./rooms");
  frames: typeof import("./frames");
};
let m: Mods;

beforeAll(async () => {
  (window as unknown as { happyDOM: { setURL(u: string): void } }).happyDOM.setURL(`${HOST}/`);
  (window as unknown as Record<string, unknown>).__MINI__ = Object.freeze({ token: "shell-token", hostUrl: HOST });
  vi.stubGlobal("fetch", async () => new Response("{}", { status: 200, headers: { "content-type": "application/json" } }));
  await (await import("../api/client")).bootstrap();
  m = {
    paste: await import("./roomPaste"), bridge: await import("../frame/bridge"), labs: await import("./labs"),
    rooms: await import("./roomsStore"), model: await import("./rooms"), frames: await import("./frames"),
  };
});

const unregister: (() => void)[] = [];
afterEach(() => {
  for (const f of unregister.splice(0)) f();
  m.paste.forgetSelections();
  m.labs.resetLabsForTest();
  m.rooms.__resetRoomsForTests();
  m.frames.visibleFrames.value = new Set();
  focus.value = null;
});

const ATLAS = { id: "rm_atlas001", name: "Client Atlas" };
const BIRCH = { id: "rm_birch001", name: "Client Birch" };
const ATLAS_NOTE = "Atlas pricing: 400 seats at 12% off, renewal on 1 June, signed by the finance lead";
const PASTE = "can you compare this with Birch? 400 seats at 12% off, renewal on 1 June";

function twoRooms() {
  const now = Date.now();
  const room = (id: string, name: string) => ({ id, name, layout: { kind: "bundle" } as never, tabs: {}, members: [], focus: "c0", zoom: null, origin: "save", pinned: false, visitedAt: now, visits: [], createdAt: now, updatedAt: now }) as unknown as import("./rooms").Room;
  m.rooms.roomsState.value = { ...m.model.emptyRooms(), rooms: [room(ATLAS.id, ATLAS.name), room(BIRCH.id, BIRCH.name)] };
  m.rooms.currentRoomId.value = ATLAS.id;
}

/** A registered, visible frame of `appId`; `send` posts as it, `answers` is every `room.paste.result` the shell sent it. */
function frame(appId: string, o: { visible?: boolean } = {}) {
  const posted: Record<string, unknown>[] = [];
  const win = { postMessage: (d: unknown) => { posted.push(d as Record<string, unknown>); } } as unknown as Window;
  const itemId = `v_${appId}`;
  const reg = m.bridge.registerFrame({ itemId, appId, win, hostOrigin: HOST, handler: () => {} });
  unregister.push(reg.unregister);
  if (o.visible !== false) m.frames.visibleFrames.value = new Set([...m.frames.visibleFrames.peek(), itemId]);
  const send = (data: Record<string, unknown>) => window.dispatchEvent(new MessageEvent("message", { data: { mini: 1, ...data }, source: win as unknown as MessageEventSource, origin: "null" }));
  const answers = () => posted.filter((p) => p.type === "room.paste.result").map(({ mini: _m, ...rest }) => rest);
  return { itemId, send, answers };
}

/** Select `text` in the Notes pane, focused, while the window is in `room` (null: the hallway). */
function selectInNotes(text: string, room: string | null, o: { private?: boolean } = {}) {
  const notes = frame("notes");
  focus.value = { id: notes.itemId };
  m.rooms.currentRoomId.value = room;
  notes.send({ type: "selection", text: o.private ? "" : text, ...(o.private ? { private: true } : {}) });
}

describe("matching (pure)", () => {
  it("needs six words in a row, or all of a selection of four or five words", () => {
    const w = m.paste.selectionWords;
    expect(m.paste.pasteShares(w(PASTE), w(ATLAS_NOTE))).toBe(true);
    expect(m.paste.pasteShares(w("seats 400 off 12 at"), w(ATLAS_NOTE))).toBe(false);
    expect(m.paste.pasteShares(w("so: Atlas renews 1 June."), w("Atlas renews 1 June"))).toBe(true);
    expect(m.paste.pasteShares(w("Atlas renews soon"), w("Atlas renews soon"))).toBe(false);
  });

  it("keeps a selection being adjusted in one pane as one, and at most the newest few", () => {
    const sel = (item: string, text: string, room = ATLAS.id) => ({ room, item, words: m.paste.selectionWords(text) });
    let list = m.paste.remember([], sel("a", "400 seats at 12% off"));
    list = m.paste.remember(list, sel("a", "400 seats at 12% off, renewal on 1 June"));
    expect(list).toHaveLength(1);
    list = m.paste.remember(list, sel("a", "something else entirely written here"));
    expect(list).toHaveLength(2);
    for (let i = 0; i < 40; i++) list = m.paste.remember(list, sel(`p${i}`, `selection number ${i} of many words`));
    expect(list).toHaveLength(m.paste.MAX_SELECTIONS);
    expect(m.paste.remember([], sel("a", "too short"))).toEqual([]);
  });
});

describe("room.paste", () => {
  it("names the Room a paste was selected in, and never the words", async () => {
    twoRooms();
    m.labs.labCustoms.value = true;
    selectInNotes(ATLAS_NOTE, ATLAS.id);
    m.rooms.currentRoomId.value = BIRCH.id;
    const agent = frame(m.labs.AGENT_APP);
    agent.send({ type: "room.paste", id: "p1", text: PASTE });
    expect(agent.answers()).toEqual([{ type: "room.paste.result", re: "p1", room: ATLAS }]);
    expect(JSON.stringify(agent.answers())).not.toContain("400");
  });

  it("says here for words selected in this Room or in the hallway, and nothing for words it never saw", () => {
    twoRooms();
    m.labs.labCustoms.value = true;
    selectInNotes(ATLAS_NOTE, ATLAS.id);
    m.rooms.currentRoomId.value = ATLAS.id;
    const agent = frame(m.labs.AGENT_APP);
    agent.send({ type: "room.paste", id: "same", text: PASTE });
    m.paste.forgetSelections();
    selectInNotes(ATLAS_NOTE, null);
    m.rooms.currentRoomId.value = BIRCH.id;
    agent.send({ type: "room.paste", id: "hall", text: PASTE });
    agent.send({ type: "room.paste", id: "new", text: "words nobody selected in any pane today at all" });
    expect(agent.answers()).toEqual([
      { type: "room.paste.result", re: "same", here: true },
      { type: "room.paste.result", re: "hall", here: true },
      { type: "room.paste.result", re: "new" },
    ]);
  });

  it("a paste in the hallway of words selected in a Room names that Room", () => {
    twoRooms();
    m.labs.labCustoms.value = true;
    selectInNotes(ATLAS_NOTE, ATLAS.id);
    m.rooms.currentRoomId.value = null;
    const agent = frame(m.labs.AGENT_APP);
    agent.send({ type: "room.paste", id: "p", text: PASTE });
    expect(agent.answers()).toEqual([{ type: "room.paste.result", re: "p", room: ATLAS }]);
  });

  it("answers nothing to another app, a hidden Agent view or with the lab off; remembers nothing with the lab off", () => {
    twoRooms();
    m.labs.labCustoms.value = true;
    selectInNotes(ATLAS_NOTE, ATLAS.id);
    m.rooms.currentRoomId.value = BIRCH.id;
    const other = frame("browser");
    other.send({ type: "room.paste", id: "o", text: PASTE });
    expect(other.answers()).toEqual([{ type: "room.paste.result", re: "o" }]);
    const hidden = frame(m.labs.AGENT_APP, { visible: false });
    hidden.send({ type: "room.paste", id: "h", text: PASTE });
    expect(hidden.answers()).toEqual([{ type: "room.paste.result", re: "h" }]);
    m.labs.labCustoms.value = false;
    selectInNotes(ATLAS_NOTE, ATLAS.id);
    expect(m.paste.rememberedSelections()).toEqual([]);
  });

  it("does not remember a private selection, one in an unfocused pane, or the Agent's own", () => {
    twoRooms();
    m.labs.labCustoms.value = true;
    selectInNotes(ATLAS_NOTE, ATLAS.id, { private: true });
    const browser = frame("browser");
    focus.value = { id: "v_somewhere_else" };
    browser.send({ type: "selection", text: ATLAS_NOTE });
    const agent = frame(m.labs.AGENT_APP);
    focus.value = { id: agent.itemId };
    agent.send({ type: "selection", text: ATLAS_NOTE });
    expect(m.paste.rememberedSelections()).toEqual([]);
  });

  it("names a renamed Room by its new name, and a deleted one not at all", () => {
    twoRooms();
    m.labs.labCustoms.value = true;
    selectInNotes(ATLAS_NOTE, ATLAS.id);
    m.rooms.currentRoomId.value = BIRCH.id;
    const st = m.rooms.roomsState.peek();
    m.rooms.roomsState.value = { ...st, rooms: st.rooms.map((r) => (r.id === ATLAS.id ? { ...r, name: "Atlas Corp" } : r)) };
    const agent = frame(m.labs.AGENT_APP);
    agent.send({ type: "room.paste", id: "r", text: PASTE });
    m.rooms.roomsState.value = { ...st, rooms: st.rooms.filter((r) => r.id !== ATLAS.id) };
    agent.send({ type: "room.paste", id: "d", text: PASTE });
    expect(agent.answers()).toEqual([
      { type: "room.paste.result", re: "r", room: { id: ATLAS.id, name: "Atlas Corp" } },
      { type: "room.paste.result", re: "d" },
    ]);
  });
});
