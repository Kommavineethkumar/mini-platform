// @vitest-environment happy-dom
// A link to a session, followed without a connection (live/crowd.ts): a session started since this device last read the list is not
// said to have gone. It opens once the list has been read, and only if the person has not gone somewhere else.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { CollabRoomOptions } from "@mini/sdk";
import type { SessionInfo } from "../src/model";
import { crowd, crowdScope, type Crowd, type Who } from "./live/crowd";

const fx = vi.hoisted(() => ({
  room: undefined as undefined | ((name: string, options?: unknown) => Promise<unknown>), scope: undefined as undefined | (() => unknown),
  params: null as null | ((p: unknown) => unknown),
}));
vi.mock("@mini/sdk", async (original) => ({
  ...(await original<object>()),
  mini: {
    collab: { scope: () => fx.scope?.(), onScope: () => () => {}, room: (name: string, options?: unknown) => fx.room?.(name, options) },
    onViewParams: (fn: (p: unknown) => unknown) => { fx.params = fn; return () => { fx.params = null; }; },
    activeInterval: () => () => {}, settings: {}, on: () => () => {}, request: async () => [],
    kv: { get: async () => undefined, set: async () => {} }, ui: { setTitle: () => {}, openView: () => {} },
  },
}));
const { App } = await import("../src/App");
const { INVITE_GONE, LINK_WAITS } = await import("../src/invite");

const amy: Who = { id: "amy", name: "Amy" }, bea: Who = { id: "bea", name: "Bea" };
const info = (title: string, by: Who): SessionInfo => ({ title, kind: "brainstorm", by, at: Date.now() });
let c: Crowd, root: HTMLDivElement;
const flush = () => act(async () => { for (let i = 0; i < 12; i++) await Promise.resolve(); });
const follow = async (session: string) => { await act(async () => { await fx.params?.({ session }); }); await flush(); };
const session = () => root.querySelector("main.session");
const start = async (id: string, title: string, by: Who) => { const list = await c.open<SessionInfo>(by, "sessions"); await list.update(id, info(title, by)); list.close(); };

beforeEach(async () => {
  c = crowd();
  fx.scope = () => crowdScope(amy);
  fx.room = (name, options) => c.open(amy, name, options as CollabRoomOptions<unknown>);
  Element.prototype.scrollIntoView = () => {};
  root = document.body.appendChild(document.createElement("div"));
  await start("s-old", "Old plans", amy);
  await act(async () => { render(<App />, root); });
  await flush();
  await vi.waitFor(() => expect(root.textContent).toContain("Old plans"));
  c.drop(amy);
  await flush();
});
afterEach(async () => { vi.useRealTimers(); await act(() => render(null, root)); root.remove(); document.body.innerHTML = ""; });

it("says that it waits, and opens the session once the connection is back", async () => {
  await start("s-new", "Offsite", bea);
  await follow("s-new");
  expect(session()).toBeNull();
  expect(root.textContent).toContain(LINK_WAITS);
  expect(root.textContent).not.toContain(INVITE_GONE);
  await act(async () => { await c.restore(amy); });
  await flush();
  await vi.waitFor(() => expect(session()?.textContent).toContain("Offsite"));
});

it("opens one this device has without a connection, and lets go of one that waits when the person opens another", async () => {
  await start("s-new", "Offsite", bea);
  await follow("s-new");
  await act(async () => { root.querySelector<HTMLButtonElement>('[data-session="s-old"] .session-open')?.click(); });
  await flush();
  expect(session()?.textContent).toContain("Old plans");
  await act(async () => { await c.restore(amy); });
  await flush();
  expect(session()?.textContent).toContain("Old plans");
  await act(() => root.querySelector<HTMLButtonElement>("header.bar button[aria-label='All sessions']")?.click());
  expect(root.textContent).not.toContain(LINK_WAITS);
});

it("says that a session has gone when the list, read again, does not have it", async () => {
  await follow("s-gone");
  expect(root.textContent).toContain(LINK_WAITS);
  vi.useFakeTimers();
  await act(async () => { await c.restore(amy); });
  await flush();
  await act(async () => { await vi.advanceTimersByTimeAsync(5000); });
  expect(root.textContent).toContain(INVITE_GONE);
  expect(root.textContent).not.toContain(LINK_WAITS);
});
