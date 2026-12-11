// @vitest-environment happy-dom
// Customs (labs): while `labs.customs` is on, the Agent's frame hears which Room its window is in (`init.room`, then a
// `room` message on every change, the hallway when it leaves). Other apps never hear it, and with the lab off nothing is sent.
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import type { InstalledApp } from "@mini/types";

const HOST = "http://127.0.0.1:7410";
const appOf = (id: string): InstalledApp => ({
  id, version: "1.0.0", enabled: true, required: false, scope: { kind: "user" }, source: "test", sha256: "", installedAt: 0, dir: "",
  manifest: { schema: "mini.app/v1", id, name: id, version: "1.0.0", entry: { ui: "ui/index.html" }, views: [{ id: "main", title: id, slots: ["pane", "window"], default: "pane" }], capabilities: [] },
} as unknown as InstalledApp);
const AGENT = appOf("dev.mini.agent");
const OTHER = appOf("dev.test.app");

type Mods = {
  store: typeof import("../state/store");
  labs: typeof import("../state/labs");
  rooms: typeof import("../state/roomsStore");
  model: typeof import("../state/rooms");
  customs: typeof import("./customsRoom");
  AppFrame: typeof import("./AppFrame")["AppFrame"];
};
let m: Mods;

beforeAll(async () => {
  (window as unknown as { happyDOM: { setURL(u: string): void } }).happyDOM.setURL(`${HOST}/`);
  (window as unknown as Record<string, unknown>).__MINI__ = Object.freeze({ token: "shell-token", hostUrl: HOST });
  vi.stubGlobal("fetch", async () => new Response("{}", { status: 200, headers: { "content-type": "application/json" } }));
  const client = await import("../api/client");
  await client.bootstrap();
  vi.spyOn(client.api, "appToken").mockResolvedValue({ token: "app-token", expiresAt: Date.now() + 86_400_000 } as never);
  vi.spyOn(client.api, "settings").mockResolvedValue({} as never);
  const store = await import("../state/store");
  store.apps.value = [AGENT, OTHER];
  m = {
    store, labs: await import("../state/labs"), rooms: await import("../state/roomsStore"), model: await import("../state/rooms"),
    customs: await import("./customsRoom"), AppFrame: (await import("./AppFrame")).AppFrame,
  };
  Object.defineProperty(HTMLIFrameElement.prototype, "contentWindow", {
    configurable: true,
    get() {
      let p = proxies.get(this);
      if (!p) { const posted: Record<string, unknown>[] = []; p = { posted, postMessage: (d) => { posted.push(d as Record<string, unknown>); } }; proxies.set(this, p); }
      return p;
    },
  });
});

const proxies = new WeakMap<object, { postMessage: (d: unknown) => void; posted: Record<string, unknown>[] }>();
let root: HTMLElement | null = null;
afterEach(() => {
  if (root) { render(null, root); root.remove(); root = null; }
  m.labs.resetLabsForTest();
  m.rooms.__resetRoomsForTests();
});

/** Puts two Rooms in the store and the window in the first. */
function twoRooms() {
  const now = Date.now();
  const room = (id: string, name: string) => ({ ...m.model.emptyRooms().rooms[0], id, name, layout: { kind: "bundle" } as never, tabs: {}, members: [], focus: "c0", zoom: null, origin: "save", pinned: false, visitedAt: now, visits: [], createdAt: now, updatedAt: now }) as import("../state/rooms").Room;
  m.rooms.roomsState.value = { ...m.model.emptyRooms(), rooms: [room("rm_atlas001", "Client Atlas"), room("rm_birch001", "Client Birch")] };
  m.rooms.currentRoomId.value = "rm_atlas001";
}

const settle = async () => { for (let i = 0; i < 6; i++) await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); };
async function open(app: InstalledApp) {
  root = document.createElement("div");
  document.body.appendChild(root);
  render(h(m.AppFrame, { item: { id: `v_${app.id}`, appId: app.id, viewId: "main", slot: "pane" }, app, layered: true }), root);
  const win = root.querySelector("iframe")!.contentWindow!;
  const posted = (win as unknown as { posted: Record<string, unknown>[] }).posted;
  window.dispatchEvent(new MessageEvent("message", { data: { mini: 1, type: "hello" }, source: win as unknown as MessageEventSource, origin: "null" }));
  await settle();
  return posted;
}

describe("the Room the Agent hears (Customs)", () => {
  it("is nothing with the lab off, and only ever the Agent's", () => {
    twoRooms();
    expect(m.customs.customsRoom.value).toBeNull();
    m.labs.labCustoms.value = true;
    expect(m.customs.customsRoom.value).toEqual({ id: "rm_atlas001", name: "Client Atlas" });
    expect(m.customs.roomFor("dev.mini.agent")).toEqual({ id: "rm_atlas001", name: "Client Atlas" });
    expect(m.customs.roomFor("dev.test.app")).toBeNull();
    // Outside every Room the Agent hears the hallway (it then reads only what belongs to no Room); no other app does.
    m.rooms.currentRoomId.value = null;
    expect(m.customs.roomFor("dev.mini.agent")).toEqual({ id: "", name: "", hallway: true });
    expect(m.customs.roomFor("dev.test.app")).toBeNull();
    m.labs.labCustoms.value = false;
    expect(m.customs.roomFor("dev.mini.agent")).toBeNull();
  });

  it("tells the Agent when the window steps out into the hallway and back, and nothing once the lab goes off", async () => {
    twoRooms();
    m.rooms.currentRoomId.value = null;
    m.labs.labCustoms.value = true;
    const posted = await open(AGENT);
    expect(posted.find((p) => p.type === "init")).toMatchObject({ room: { id: "", name: "", hallway: true } });
    await act(() => { m.rooms.currentRoomId.value = "rm_atlas001"; });
    await act(() => { m.rooms.currentRoomId.value = null; });
    await act(() => { m.rooms.currentRoomId.value = null; }); // a repeat says nothing
    await act(() => { m.labs.labCustoms.value = false; });
    expect(posted.filter((p) => p.type === "room").map((p) => p.room)).toEqual([{ id: "rm_atlas001", name: "Client Atlas" }, { id: "", name: "", hallway: true }, null]);
  });

  it("goes to the Agent in init and on every change, and null once the lab goes off", async () => {
    twoRooms();
    m.labs.labCustoms.value = true;
    const posted = await open(AGENT);
    expect(posted.find((p) => p.type === "init")).toMatchObject({ room: { id: "rm_atlas001", name: "Client Atlas" } });
    await act(() => { m.rooms.currentRoomId.value = "rm_birch001"; });
    await act(() => { m.rooms.currentRoomId.value = "rm_birch001"; }); // a repeat says nothing
    await act(() => { m.labs.labCustoms.value = false; });
    expect(posted.filter((p) => p.type === "room").map((p) => p.room)).toEqual([{ id: "rm_birch001", name: "Client Birch" }, null]);
  });

  it("is never sent while the lab stays off, nor to another app", async () => {
    twoRooms();
    const agent = await open(AGENT);
    await act(() => { m.rooms.currentRoomId.value = "rm_birch001"; });
    expect(agent.find((p) => p.type === "init")).not.toHaveProperty("room");
    expect(agent.some((p) => p.type === "room")).toBe(false);
    render(null, root!); root!.remove(); root = null;
    m.labs.labCustoms.value = true;
    const other = await open(OTHER);
    await act(() => { m.rooms.currentRoomId.value = "rm_atlas001"; });
    expect(other.find((p) => p.type === "init")).not.toHaveProperty("room");
    expect(other.some((p) => p.type === "room")).toBe(false);
  });

  it("lists what the person put in each Room, by app and entry id, and tells the Agent again when a pane moves (walls on panes)", async () => {
    twoRooms();
    const tab = (id: string) => ({ appId: "dev.mini.browser", id, title: "Atlas portal", url: "https://atlas.example/portal" });
    m.rooms.roomsState.value = {
      ...m.rooms.roomsState.value,
      rooms: m.rooms.roomsState.value.rooms.map((r) => r.id === "rm_atlas001"
        ? { ...r, tabs: { c0: { active: tab("t_portal"), recent: [] } }, members: [{ appId: "dev.mini.notes", id: "n_pricing" }] }
        : r),
    };
    m.labs.labCustoms.value = true;
    const atlas = { id: "rm_atlas001", name: "Client Atlas", items: [{ app: "dev.mini.browser", id: "t_portal" }, { app: "dev.mini.notes", id: "n_pricing" }] };
    // Every Room is listed (the window's own too); a Room holding nothing is left out. Never a title or an address.
    expect(m.customs.roomFor("dev.mini.agent")).toEqual({ id: "rm_atlas001", name: "Client Atlas", panes: [atlas] });
    expect(JSON.stringify(m.customs.customsRoom.value)).not.toContain("atlas.example");
    expect(JSON.stringify(m.customs.customsRoom.value)).not.toContain("Atlas portal");
    m.rooms.currentRoomId.value = "rm_birch001";
    const posted = await open(AGENT);
    expect(posted.find((p) => p.type === "init")).toMatchObject({ room: { id: "rm_birch001", name: "Client Birch", panes: [atlas] } });
    // The note moved out to the hallway: the Agent hears the smaller list.
    await act(() => { m.rooms.roomsState.value = { ...m.rooms.roomsState.value, rooms: m.rooms.roomsState.value.rooms.map((r) => ({ ...r, members: [] })) }; });
    expect(posted.filter((p) => p.type === "room").map((p) => p.room)).toEqual([{ id: "rm_birch001", name: "Client Birch", panes: [{ ...atlas, items: [atlas.items[0]] }] }]);
    // Private rows are never listed.
    expect(m.customs.panesOf(m.rooms.roomsState.value.rooms, [{ appId: "dev.mini.browser", id: "t_portal", private: true }])).toEqual([]);
  });
});
