// @vitest-environment happy-dom
// The open session as one of the team's shared items: Creative names it while the team's list has it, follows a teammate's rename,
// names nothing for a session on this device or once it is closed or removed, and opens a teammate's key from the list only.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const by = { id: "asha", name: "Asha" };
const fx = vi.hoisted(() => ({
  rooms: new Map<string, unknown>(), kind: "workspace" as "workspace" | "personal", canWrite: true,
  shown: [] as unknown[], did: [] as string[], open: undefined as ((key: string) => unknown) | undefined,
}));
const scope = vi.hoisted(() => () => ({
  kind: fx.kind, key: "k", label: { workspace: "Studio" }, self: { id: "me", name: "Priya" }, role: fx.canWrite ? "member" : "viewer",
  capabilities: { canRead: true, canWrite: fx.canWrite, canArrange: fx.canWrite, isPersonal: fx.kind === "personal" },
}));
vi.mock("@mini/sdk", async original => ({
  ...(await original<object>()),
  mini: {
    collab: { scope, onScope: () => () => {}, room: async (name: string) => fx.rooms.get(name) ?? fx.rooms.get("*") },
    shared: { show: (item: unknown) => { fx.shown.push(item); }, did: (words: string) => { fx.did.push(words); }, onOpen: (cb: (key: string) => unknown) => { fx.open = cb; return () => { fx.open = undefined; }; } },
    onViewParams: () => () => {}, activeInterval: () => () => {}, settings: {}, on: () => () => {}, request: async () => [],
    kv: { get: async () => undefined, set: async () => {} }, ui: { setTitle: () => {}, openView: () => {} },
  },
}));
import { App } from "../src/App";
import { SHARED_GONE, sharedSessionOf } from "../src/sharedSession";

type Row = { id: string; value: { title: string; kind: string; by: typeof by; at: number }; pending?: true };
function room(initial: Row[]) {
  let rows = initial;
  const heard = new Set<() => void>();
  return {
    scope: scope(), status: "live", readOnly: !fx.canWrite, capabilities: scope().capabilities,
    entries: () => [...rows], arrangement: () => ({}), presence: () => [], setPresence: vi.fn(),
    subscribe: (type: string, cb: () => void) => { if (type === "change") heard.add(cb); return () => { heard.delete(cb); }; },
    get: (id: string) => rows.find((e) => e.id === id), close: vi.fn(), update: vi.fn(async () => {}), patch: vi.fn(async () => {}),
    /** What a teammate wrote to the list. */
    now(next: Row[]) { rows = next; for (const cb of heard) cb(); },
  };
}
const row = (id: string, title: string): Row => ({ id, value: { title, kind: "brainstorm", by, at: 1 } });

let root: HTMLDivElement;
let list: ReturnType<typeof room>;
const flush = async () => { await act(async () => { for (let i = 0; i < 10; i++) await Promise.resolve(); }); };
const mount = async () => {
  list = room([row("s-plan", "Plan the offsite"), row("s-names", "Names")]);
  fx.rooms.set("sessions", list); fx.rooms.set("*", room([]));
  await act(() => render(<App />, root));
  await flush();
};
const send = async (key: string) => { await act(async () => { await fx.open?.(key); }); await flush(); };
const session = () => root.querySelector("main.session");
const named = () => fx.shown.at(-1);
beforeEach(() => { root = document.body.appendChild(document.createElement("div")); fx.rooms.clear(); fx.shown.length = 0; fx.did.length = 0; fx.kind = "workspace"; fx.canWrite = true; });
afterEach(async () => { await act(() => render(null, root)); root.remove(); document.body.innerHTML = ""; });

it("opens a teammate's session from the list, names it, and follows a rename", async () => {
  await mount();
  expect(named()).toBeNull();
  await send("s-plan");
  expect(session()?.textContent).toContain("Plan the offsite");
  expect(named()).toEqual({ key: "s-plan", title: "Plan the offsite" });
  await act(() => list.now([row("s-plan", "Plan the summer offsite"), row("s-names", "Names")]));
  expect(named()).toEqual({ key: "s-plan", title: "Plan the summer offsite" });
  await send("s-names");
  expect(named()).toEqual({ key: "s-names", title: "Names" });
  expect(list.update).not.toHaveBeenCalled();
});

it("names nothing once the session is closed, or removed from the list by a teammate", async () => {
  await mount();
  await send("s-plan");
  await act(() => list.now([row("s-names", "Names")]));
  expect(named()).toBeNull();
  await send("s-names");
  expect(named()).toMatchObject({ key: "s-names" });
  await act(() => root.querySelector<HTMLButtonElement>("header.bar button[aria-label='All sessions']")?.click());
  expect(named()).toBeNull();
});

it("works for a person who can only view", async () => {
  fx.canWrite = false;
  await mount();
  await send("s-plan");
  expect(named()).toEqual({ key: "s-plan", title: "Plan the offsite" });
});

it("never names a session on this device only", async () => {
  fx.kind = "personal";
  await mount();
  await send("s-plan");
  expect(session()).not.toBeNull();
  expect(fx.shown.every((item) => item === null)).toBe(true);
});

it("says so for a session the list does not have, and for a key that is no session's", async () => {
  await mount();
  for (const key of ["s-gone", "../../etc", "Not A Session"]) {
    await send(key);
    expect(session()).toBeNull();
    expect(root.textContent).toContain(SHARED_GONE);
  }
  await send("s-plan");
  expect(root.textContent).not.toContain(SHARED_GONE);
});

it("waits for the list to take a new session, and keeps the name while a rename is on its way", () => {
  const taken = { current: null as string | null };
  const at = (title: string, pending?: true) => ({ ...row("s-new", title), ...(pending ? { pending } : {}) }) as Parameters<typeof sharedSessionOf>[0];
  expect(sharedSessionOf(at("New", true), true, taken)).toBeNull();
  expect(sharedSessionOf(at("New"), true, taken)).toEqual({ key: "s-new", title: "New" });
  expect(sharedSessionOf(at("Newer", true), true, taken)).toEqual({ key: "s-new", title: "Newer" });
});

it("tells the team that cards were added, once the board has them and never what they say", async () => {
  await mount();
  await send("s-plan");
  const board = fx.rooms.get("*") as ReturnType<typeof room>;
  const field = root.querySelector<HTMLTextAreaElement>(".lane-add textarea");
  if (!field) throw new Error("no field for a card");
  const put = async (words: string) => {
    await act(async () => { field.value = words; field.dispatchEvent(new Event("input", { bubbles: true })); });
    await act(async () => { field.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true })); });
    await flush();
  };
  board.update.mockRejectedValueOnce(new Error("no answer"));
  await put("Not kept");
  expect(fx.did).toEqual([]);
  await put("Somewhere by the sea");
  expect(board.update).toHaveBeenCalledTimes(2);
  expect(fx.did).toEqual(["added cards"]);
});

it("lands on the card that waits for this person's look, once: coming back from the list does not", async () => {
  await mount();
  const me = { id: "me", name: "Priya" };
  fx.rooms.set("*", room([
    { id: "a", value: { t: "card", text: "Somewhere by the sea", lane: "ideas", by, at: 1 } },
    { id: "look:a:me", value: { t: "asklook", card: "a", to: me, by, at: 2 } },
  ] as unknown as Row[]));
  const card = () => root.querySelector<HTMLElement>('[data-card="a"]');
  const settle = () => act(async () => { await new Promise((r) => setTimeout(r, 20)); });
  await send("s-plan"); await settle();
  expect(card()).not.toBeNull();
  expect(document.activeElement).toBe(card());
  await act(() => root.querySelector<HTMLButtonElement>("header.bar button[aria-label='All sessions']")?.click());
  await flush();
  await act(() => root.querySelector<HTMLButtonElement>(".session-open")?.click());
  await flush(); await settle();
  expect(session()).not.toBeNull();
  expect(document.activeElement?.closest("[data-card]") ?? null).toBeNull();
});
