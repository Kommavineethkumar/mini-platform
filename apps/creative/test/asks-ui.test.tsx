// @vitest-environment happy-dom
// Open asks (Labs) on the screen: off by default; on, Home shows the open asks above the sessions, a person can post one,
// another can hop in, and the asker starts a session with the people who answered.
import type { CollabRoomState } from "@mini/kit";
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { inId, newAskId } from "../src/asks";
import { Home } from "../src/Home";
import type { SessionInfo } from "../src/model";
import type { Room } from "../src/rooms";

const TEAM = { kind: "team", key: "k", label: { workspace: "k" }, capabilities: { isPersonal: false, canWrite: true, canRead: true, canInvite: false } };
const fx = vi.hoisted(() => ({ room: undefined as unknown, settings: {} as Record<string, unknown> }));

vi.mock("@mini/sdk", async original => {
  const sdk = await original<typeof import("@mini/sdk")>();
  return {
    ...sdk,
    mini: {
      collab: { scope: () => ({ kind: "team", key: "k", label: { workspace: "k" }, capabilities: { isPersonal: false, canWrite: true, canRead: true, canInvite: false } }), onScope: () => () => {}, room: async () => { if (fx.room instanceof Error) throw fx.room; return fx.room; } },
      get settings() { return fx.settings; },
      on: () => () => {},
      ui: { setTitle: () => {} },
    },
  };
});

const NOW = Date.now();
const me = { id: "me", name: "Rico" };
const ana = { id: "ana", name: "Ana" };
type Row = { id: string; value: unknown };

function fakeRoom(list: Row[]) {
  const watch = new Set<() => void>();
  const change = () => { for (const cb of watch) cb(); };
  const room = {
    scope: { ...TEAM, self: me }, status: "live", readOnly: false,
    capabilities: { canArrange: true, canRead: true },
    entries: () => [...list], arrangement: () => ({}), presence: () => [], setPresence: vi.fn(), arrange: async () => {},
    subscribe(event: string, cb: () => void) {
      if (event !== "change") return () => {};
      watch.add(cb);
      return () => { watch.delete(cb); };
    },
    get: (id: string) => list.find(e => e.id === id), close: vi.fn(),
    update: vi.fn(async (id: string, value: unknown) => {
      const at = list.findIndex(e => e.id === id);
      if (at >= 0) list[at] = { id, value }; else list.push({ id, value });
      change();
    }),
    remove: vi.fn(async (id: string) => {
      const at = list.findIndex(e => e.id === id);
      if (at >= 0) list.splice(at, 1);
      change();
    }),
  };
  return room;
}

let root: HTMLDivElement;
beforeEach(() => { root = document.body.appendChild(document.createElement("div")); });
afterEach(async () => {
  await act(() => render(null, root));
  root.remove();
  fx.settings = {};
  localStorage.clear();
  vi.restoreAllMocks();
});

const listRoom = { scope: { ...TEAM, self: me }, status: "ready", update: vi.fn(async () => {}), remove: vi.fn(async () => {}) } as unknown as Room<SessionInfo>;
const state = { entries: [], peers: [], status: "ready", readOnly: false } as unknown as CollabRoomState<SessionInfo, unknown>;
const settle = () => act(async () => { for (let i = 0; i < 6; i++) await Promise.resolve(); });
async function home(rows: Row[], onOpen = vi.fn()) {
  fx.room = fakeRoom(rows);
  await act(() => render(<Home room={listRoom} state={state} error={null} now={NOW} onOpen={onOpen} />, root));
  await settle();
  return { asks: fx.room as ReturnType<typeof fakeRoom>, onOpen };
}
const button = (text: string) => [...root.querySelectorAll("button")].find(b => b.textContent?.trim() === text) as HTMLButtonElement | undefined;
const A = newAskId("11111111-aaaa");
const anaAsk = { t: "ask", text: "Name the new onboarding flow", help: "ideas", by: ana, at: NOW - 60_000 };

describe("open asks", () => {
  it("shows nothing while the switch is off", async () => {
    await home([{ id: A, value: anaAsk }]);
    expect(root.querySelector(".asks")).toBeNull();
  });

  it("lets a person post an ask", async () => {
    fx.settings = { labsAsks: true };
    const { asks } = await home([]);
    expect(root.querySelector(".asks-hint")?.textContent).toContain("Stuck on something?");
    await act(() => { button("Ask for help")?.click(); });
    const field = root.querySelector<HTMLInputElement>(".ask-form input, .ask-form textarea");
    if (!field) throw new Error("no ask field");
    await act(() => { field.value = "Look over my pitch"; field.dispatchEvent(new Event("input", { bubbles: true })); });
    await act(() => { root.querySelector<HTMLFormElement>(".ask-form")?.requestSubmit(); });
    await settle();
    const [id, value] = asks.update.mock.calls[0] ?? [];
    expect(id).toMatch(/^a:/);
    expect(value).toMatchObject({ t: "ask", text: "Look over my pitch", by: me });
    expect(root.querySelector(".ask-card .ask-text")?.textContent).toBe("Look over my pitch");
  });

  it("lets someone else hop in, and step back", async () => {
    fx.settings = { labsAsks: true };
    const { asks } = await home([{ id: A, value: anaAsk }]);
    await act(() => { button("I have ideas")?.click(); });
    await settle();
    expect(asks.update).toHaveBeenCalledWith(inId(A, "me"), expect.objectContaining({ t: "in", ask: A, by: me }));
    expect(root.querySelector(".ask-stand")?.textContent).toBe("You're in");
    await act(() => { button("You're in")?.click(); });
    await settle();
    expect(asks.remove).toHaveBeenCalledWith(inId(A, "me"));
  });

  it("says in the new session that the ask is not on its board, where the person is by then", async () => {
    fx.settings = { labsAsks: true };
    const { asks, onOpen } = await home([{ id: A, value: { ...anaAsk, by: me } }, { id: inId(A, "ana"), value: { t: "in", ask: A, by: ana, at: NOW - 1_000 } }]);
    asks.update.mockImplementationOnce(async () => { throw new Error("offline"); });
    await act(() => { button("Start with Ana")?.click(); });
    await settle();
    expect(onOpen).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ session: expect.any(String) }), undefined, undefined, "This session is new, but your ask could not be put on its board. Add it as the first card.");
  });

  it("starts a session with the people who answered", async () => {
    fx.settings = { labsAsks: true };
    const mine = { ...anaAsk, by: me, help: "look" };
    const { asks, onOpen } = await home([{ id: A, value: mine }, { id: inId(A, "ana"), value: { t: "in", ask: A, by: ana, at: NOW - 1_000 } }]);
    await act(() => { button("Start with Ana")?.click(); });
    await settle();
    expect(listRoom.update).toHaveBeenCalledWith(expect.any(String), expect.objectContaining({ title: mine.text, kind: "review", by: me }));
    const session = (listRoom.update as ReturnType<typeof vi.fn>).mock.calls[0]?.[0] as string;
    expect(asks.update).toHaveBeenCalledWith(expect.any(String), expect.objectContaining({ t: "card", label: "question", text: mine.text }));
    expect(asks.update).toHaveBeenCalledWith(A, expect.objectContaining({ session }));
    expect(onOpen).toHaveBeenCalledWith(expect.objectContaining({ session }));
    expect(root.querySelector(".ask-card.live")).not.toBeNull();
  });

  it("says out loud when the asks could not be opened", async () => {
    fx.settings = { labsAsks: true };
    fx.room = new Error("offline");
    await act(() => render(<Home room={listRoom} state={state} error={null} now={NOW} onOpen={vi.fn()} />, root));
    await settle();
    expect(root.querySelector('.asks [role="alert"]')?.textContent).toBeTruthy();
    expect(root.querySelector(".asks")?.textContent).not.toContain("Opening…");
  });
});
