// @vitest-environment happy-dom
// Invite people to a session (Labs, InviteSheet.tsx) on the screen: a shared session shows Invite beside the people
// when the switch is on, and its sheet gives a QR code, the link and the message to copy. An invite link opens the
// session the list knows by that id, with the list's title, and never writes to the list.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const by = { id: "me", name: "Rico" };
const fx = vi.hoisted(() => ({
  rooms: new Map<string, unknown>(),
  settings: {} as Record<string, unknown>,
  kind: "workspace" as "workspace" | "personal",
  params: null as null | ((p: unknown) => unknown),
}));
vi.mock("@mini/sdk", async original => ({
  ...(await original<object>()),
  mini: {
    collab: {
      scope: () => ({ kind: fx.kind, key: "k", label: { workspace: "Studio" }, self: by, role: "member", capabilities: { canRead: true, canWrite: true, canArrange: true, isPersonal: fx.kind === "personal" } }),
      onScope: () => () => {},
      room: async (name: string) => fx.rooms.get(name) ?? fx.rooms.get("*"),
    },
    context: { workspace: "acct_1/ws_b" },
    onViewParams: (fn: (p: unknown) => unknown) => { fx.params = fn; return () => { fx.params = null; }; },
    activeInterval: () => () => {},
    get settings() { return fx.settings; },
    on: () => () => {},
    request: async () => [],
    kv: { get: async () => undefined, set: async () => {} },
    ui: { setTitle: () => {}, openView: () => {} },
  },
  liveSession: () => ({
    snapshot: () => ({ state: null, phase: "idle", people: [], hands: [], bursts: [], me: { id: "me", name: "Rico", hand: false, host: false }, hostHere: false, canStart: true, canControl: false, canTakeOver: false }),
    subscribe: () => () => {}, close() {}, lookAt: vi.fn(), setLive: vi.fn(),
  }),
}));
import { App } from "../src/App";
import { INVITE_GONE } from "../src/invite";

function room(initial: { id: string; value: unknown }[]) {
  const entries = [...initial];
  return {
    scope: { kind: fx.kind, key: "k", label: { workspace: "Studio" }, self: by, role: "member", capabilities: { canRead: true, canWrite: true, canArrange: true, isPersonal: fx.kind === "personal" } }, status: "live", readOnly: false,
    capabilities: { canArrange: true, canRead: true, canWrite: true },
    entries: () => [...entries], arrangement: () => ({}), presence: () => [], setPresence: vi.fn(),
    subscribe: () => () => {},
    get: (id: string) => entries.find(e => e.id === id), close: vi.fn(),
    update: vi.fn(async () => {}), patch: vi.fn(async () => {}),
  };
}

let root: HTMLDivElement;
let index: ReturnType<typeof room>;
const flush = async () => { await act(async () => { for (let i = 0; i < 8; i++) await Promise.resolve(); }); };
const route = async (p: unknown) => { await act(async () => { await fx.params?.(p); }); await flush(); };
const session = () => root.querySelector("main.session");
const invite = () => root.querySelector<HTMLButtonElement>(".invite-button");
const sheet = () => document.body.querySelector<HTMLElement>(".invite-sheet");
async function mount() {
  index = room([{ id: "s-plan", value: { title: "Plan the offsite", kind: "brainstorm", by, at: 1 } }]);
  fx.rooms.set("sessions", index); fx.rooms.set("*", room([]));
  await act(() => render(<App />, root));
  await flush();
}
beforeEach(() => {
  root = document.body.appendChild(document.createElement("div"));
  fx.rooms.clear(); fx.settings = {}; fx.kind = "workspace";
});
afterEach(async () => { await act(() => render(null, root)); root.remove(); document.body.innerHTML = ""; });

describe("an invite link", () => {
  it("opens the listed session with the list's own title, and writes nothing", async () => {
    await mount();
    await route({ session: "s-plan", ws: "acct_1/ws_b" });
    expect(session()).not.toBeNull();
    expect(session()?.textContent).toContain("Plan the offsite");
    expect(index.update).not.toHaveBeenCalled();
  });

  it("opens nothing for a session the list does not have, and says so on the list", async () => {
    await mount();
    await route({ session: "s-gone" });
    expect(session()).toBeNull();
    expect(root.textContent).toContain(INVITE_GONE);
    expect(index.update).not.toHaveBeenCalled();
  });

  it("leaves a hand-over that names a title to open and list as before", async () => {
    await mount();
    await route({ session: "s-new", title: "From Schedule", kind: "meeting" });
    expect(session()?.textContent).toContain("From Schedule");
    expect(index.update).toHaveBeenCalled();
  });
});

describe("the Invite button", () => {
  it("is not there while the switch is off", async () => {
    await mount();
    await route({ session: "s-plan" });
    expect(invite()).toBeNull();
  });

  it("is not there for a session on this device only", async () => {
    fx.settings = { labsInvite: true }; fx.kind = "personal";
    await mount();
    await route({ session: "s-plan" });
    expect(session()).not.toBeNull();
    expect(invite()).toBeNull();
  });

  it("opens the sheet with a QR code, who can join, and the link to copy", async () => {
    fx.settings = { labsInvite: true };
    const wrote = vi.fn(async () => {});
    Object.defineProperty(navigator, "clipboard", { value: { writeText: wrote }, configurable: true });
    await mount();
    await route({ session: "s-plan" });
    await act(() => invite()?.click());
    expect(sheet()).not.toBeNull();
    expect(sheet()?.querySelector("svg.invite-qr")).not.toBeNull();
    expect(sheet()?.querySelectorAll(".qr-eye")).toHaveLength(3);
    expect(sheet()?.textContent).toContain("Anyone in Studio can join with this link.");
    const link = "mini://open?app=dev.mini.creative&view=main&session=s-plan&ws=acct_1/ws_b";
    expect(sheet()?.querySelector(".invite-link-text")?.textContent).toBe(link);
    const copy = [...(sheet()?.querySelectorAll("button") ?? [])].find(b => b.textContent === "Copy link");
    await act(async () => { copy?.click(); await Promise.resolve(); });
    await flush();
    expect(wrote).toHaveBeenCalledWith(link);
    expect(sheet()?.textContent).toContain("Copied");
  });

  it("shows the code to the room across the window, and comes back to the sheet", async () => {
    fx.settings = { labsInvite: true };
    await mount();
    await route({ session: "s-plan" });
    await act(() => invite()?.click());
    const show = [...(sheet()?.querySelectorAll("button") ?? [])].find(b => b.textContent === "Show to the room");
    await act(() => show?.click());
    const card = document.body.querySelector(".invite-room");
    expect(card?.textContent).toContain("Plan the offsite");
    expect(card?.querySelector("svg.invite-qr.room")).not.toBeNull();
    const done = [...(card?.querySelectorAll("button") ?? [])].find(b => b.textContent === "Done");
    await act(() => done?.click());
    expect(document.body.querySelector(".invite-room")).toBeNull();
    expect(sheet()).not.toBeNull();
  });
});
