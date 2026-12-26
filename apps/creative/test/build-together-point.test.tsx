// @vitest-environment happy-dom
// Build an app together (Labs), point at a part to change it, in a whole build session: pressing a part of the stage sketch opens
// the To build lane's add field holding that part, as Trail's sketch does in a review (Session's `startAbout`); the card keeps
// the part, shows its chip and pins the part on the stage. Creative's Trail lab is off here: Build an app together alone offers it.
import type { CollabStatus } from "@mini/sdk";
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Session } from "../src/Session";
import { aboutLane, writeAboutLabel } from "../src/aboutPart";
import { TO_BUILD } from "../src/together";

const fx = vi.hoisted(() => ({
  room: undefined as unknown,
  snap: undefined as unknown as Record<string, unknown>,
  listeners: new Set<() => void>(),
  settings: {} as Record<string, unknown>,
}));

vi.mock("@mini/sdk", async original => {
  const sdk = await original<typeof import("@mini/sdk")>();
  return {
    ...sdk,
    mini: {
      collab: {
        scope: () => ({ kind: "personal", key: "k", label: { workspace: "k" } }),
        onScope: () => () => {},
        room: async () => fx.room,
      },
      get settings() { return fx.settings; },
      on: () => () => {},
      ui: { setTitle: () => {} },
    },
    liveSession: () => ({
      snapshot: () => fx.snap,
      subscribe: (f: () => void) => { fx.listeners.add(f); return () => { fx.listeners.delete(f); }; },
      close() {},
      start: vi.fn(async () => ({ ok: true })),
      spotlight: vi.fn(async () => ({ ok: true })),
      lookAt: vi.fn(),
      end: vi.fn(async () => ({ ok: true })),
      takeOver: vi.fn(async () => ({ ok: true })),
      passHost: vi.fn(async () => ({ ok: true })),
      setTimer: vi.fn(async () => ({ ok: true })),
      clearTimer: vi.fn(async () => ({ ok: true })),
      raiseHand: vi.fn(() => true),
      react: vi.fn(() => true),
    }),
  };
});

const by = { id: "me", name: "Rico" };
const ana = { id: "ana", name: "Ana" };
const me = { id: "me", name: "Rico", hue: null, me: true, host: false, hand: null, reaction: null, focus: null };
const idle = (phase = "idle"): Record<string, unknown> => ({
  state: null, phase, people: [me], hands: [], bursts: [],
  me: { id: "me", name: "Rico", hand: false, host: false },
  hostHere: false, canStart: true, canControl: false, canTakeOver: false,
});
type Row = { id: string; value: unknown; pending?: boolean };
const cardRow = (id: string, text: string, lane = "todo", o: Record<string, unknown> = {}): Row => ({ id, value: { t: "card", text, lane, by, at: 1, ...o } });

function fakeRoom(entries: Row[], readOnly = false) {
  type Listener = (e: { status: CollabStatus }) => void;
  const watch = new Set<Listener>();
  const status: CollabStatus = "live";
  return {
    scope: { kind: "personal", key: "k", label: { workspace: "k" }, self: by },
    status, readOnly,
    capabilities: { canArrange: true, canRead: true },
    entries: () => [...entries], arrangement: () => ({}), presence: () => [],
    setPresence: vi.fn(), arrange: async () => {},
    subscribe(event: string, cb: Listener) {
      if (event !== "change") return () => {};
      watch.add(cb);
      return () => { watch.delete(cb); };
    },
    change: () => { for (const cb of watch) cb({ status }); },
    get: (id: string) => entries.find(e => e.id === id), close: vi.fn(),
    patch: vi.fn(async () => {}), batch: vi.fn(async () => {}),
    update: vi.fn(async (id: string, value: unknown) => { entries.push({ id, value }); }),
  };
}

const TURN = "abcDEF23456789xy";
const SCREEN = [{ k: "heading", t: "Packing list" }, { k: "field", t: "Item" }, { k: "button", t: "Save" }];
const stage = (): Row[] => [
  { id: "tg:bench", value: { t: "tg:bench", by: ana, app: "Packing list", at: 1 } },
  { id: "tg:wheel", value: { t: "tg:wheel", who: ana, by: ana, at: 1, turns: 0 } },
  { id: "tg:live", value: { t: "tg:live", phase: "done", turn: TURN, app: "Packing list", screen: SCREEN, by: ana, at: 2 } },
];

let root: HTMLDivElement;
beforeEach(() => {
  root = document.body.appendChild(document.createElement("div"));
  fx.snap = idle();
  fx.listeners.clear();
  fx.settings = { labsTogether: true };
  localStorage.clear();
});
afterEach(async () => {
  await act(() => render(null, root));
  root.remove();
});

async function open(entries: Row[], o: { readOnly?: boolean } = {}) {
  const room = fakeRoom(entries, o.readOnly);
  fx.room = room;
  await act(async () => { render(<Session opening={{ session: "b1", title: "Packing", kind: "build" }} onBack={() => {}} />, root); });
  await act(async () => { await Promise.resolve(); await Promise.resolve(); });
  return room;
}
const lane = (title: string) => root.querySelector<HTMLElement>(`section.lane[aria-label="${title}"]`);
const field = (title: string) => lane(title)?.querySelector<HTMLTextAreaElement>(".lane-add textarea") ?? null;

describe("build together: point at a part, in a build session", () => {
  it("starts in To build", () => {
    expect(aboutLane("build")).toBe(TO_BUILD);
  });

  it("press a part on the stage: To build's field takes the focus holding the part; the card keeps it and pins the part", async () => {
    const room = await open([...stage(), cardRow("a", "Packing list")]);
    const save = root.querySelector<HTMLButtonElement>(`.tg-stage button[aria-label="${writeAboutLabel({ k: "button", t: "Save" })}"]`);
    expect(save).not.toBeNull();
    await act(() => { save?.click(); });
    const todo = lane("To build");
    expect(todo?.querySelector(".about-chip.draft")?.textContent).toBe("About: Button “Save”");
    const input = field("To build");
    expect(document.activeElement).toBe(input);
    expect(input?.getAttribute("aria-label")).toBe("Add something to build, about the button “Save”");
    // While it is being written, the part on the stage is outlined.
    expect(save?.classList.contains("pointed")).toBe(true);
    expect(room.update).not.toHaveBeenCalled();
    if (!input) throw new Error("no field");
    await act(() => { input.value = "Make it bigger"; input.dispatchEvent(new Event("input", { bubbles: true })); });
    await act(() => { input.form?.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })); });
    const [, value] = room.update.mock.calls[0] as unknown as [string, Record<string, unknown>];
    expect(value).toMatchObject({ t: "card", text: "Make it bigger", lane: "todo", about: { k: "button", t: "Save" } });
    await act(() => room.change());
    const card = [...root.querySelectorAll<HTMLElement>(".card")].find((c) => c.querySelector(".card-text")?.textContent === "Make it bigger");
    expect(card?.querySelector(".about-chip")?.textContent).toBe("About: Button “Save”");
    const pin = [...root.querySelectorAll(".tg-slot")].find((s) => s.textContent?.includes("Save"))?.querySelector(".tg-pin [aria-hidden]");
    expect(pin?.textContent).toBe("1");
    expect(root.querySelector(".tg-part.pointed")).toBeNull();
  });

  it("view only: the stage's parts are a picture", async () => {
    await open([...stage(), cardRow("a", "Bigger", "todo", { about: { k: "button", t: "Save" } })], { readOnly: true });
    expect(root.querySelector(".tg-sketch")).not.toBeNull();
    expect(root.querySelector(".tg-sketch button")).toBeNull();
    expect(root.querySelector<HTMLElement>(".tg-sketch")?.tabIndex).toBe(0);
    expect(root.querySelector(".tg-pin [aria-hidden]")?.textContent).toBe("1");
  });

  it("lab off: no stage, and a card keeps no part", async () => {
    fx.settings = {};
    const room = await open([...stage()]);
    expect(root.querySelector(".tg-sketch")).toBeNull();
    const input = field("To build");
    if (!input) throw new Error("no field");
    await act(() => { input.value = "Plain"; input.dispatchEvent(new Event("input", { bubbles: true })); });
    await act(() => { input.form?.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })); });
    const [, value] = room.update.mock.calls[0] as unknown as [string, Record<string, unknown>];
    expect(value.about).toBeUndefined();
  });
});
