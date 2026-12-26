// @vitest-environment happy-dom
// Keeping the session in step (Trail, Labs): a card Builder's update wrote arrives like any card someone else adds, says it is
// from Builder rather than naming a person, fades in gently (not with reduced motion, not in a hidden frame), arrives again when
// its words are written again, and the person here can take the step back with Undo.
import type { CollabStatus } from "@mini/sdk";
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { Session } from "../src/Session";
import { sayTold } from "../src/sessionInStep";
import { markLooked } from "../src/peekSince";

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
const me = { id: "me", name: "Rico", hue: null, me: true, host: false, hand: null, reaction: null, focus: null };
const idle = (): Record<string, unknown> => ({
  state: null, phase: "idle", people: [me], hands: [], bursts: [],
  me: { id: "me", name: "Rico", hand: false, host: false },
  hostHere: false, canStart: true, canControl: false, canTakeOver: false,
});
type Row = { id: string; value: unknown; pending?: boolean };
const cardRow = (id: string, text: string, lane = "ideas", at = 1): Row => ({ id, value: { t: "card", text, lane, by, at } });

function fakeRoom(entries: Row[]) {
  type Listener = (e: { status: CollabStatus }) => void;
  const watch = new Set<Listener>();
  const status: CollabStatus = "live";
  return {
    scope: { kind: "personal", key: "k", label: { workspace: "k" }, self: by },
    status, readOnly: false,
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
    patch: vi.fn(async () => {}), batch: vi.fn(async () => {}), update: vi.fn(async () => {}),
  };
}

let root: HTMLDivElement;
beforeEach(() => {
  root = document.body.appendChild(document.createElement("div"));
  fx.snap = idle();
  fx.listeners.clear();
  fx.settings = {};
  localStorage.clear();
});
afterEach(async () => {
  vi.useRealTimers();
  document.documentElement.removeAttribute("data-motion");
  await act(() => render(null, root));
  root.remove();
  for (const n of document.body.querySelectorAll("[role=menu]")) n.remove();
});

async function open(entries: Row[], kind: "brainstorm" | "review" = "brainstorm") {
  const room = fakeRoom(entries);
  fx.room = room;
  await act(async () => { render(<Session opening={{ session: "x1", title: "Offsite ideas", kind }} onBack={() => {}} />, root); });
  await act(async () => { await Promise.resolve(); await Promise.resolve(); });
  return room;
}

const card = (text: string) => [...root.querySelectorAll<HTMLElement>(".card")].find(c => c.querySelector(".card-text")?.textContent?.startsWith(text));
const fromBuilder = (id: string, text: string, at: number): Row => ({ id, value: { t: "card", text, lane: "ideas", at, fromApp: { app: "builder", at } } });

it("an app card says it is from Builder, arrives as New and fades in; with reduced motion it simply appears", async () => {
  for (const reduced of [false, true]) {
    if (reduced) document.documentElement.setAttribute("data-motion", "reduced");
    await act(() => render(null, root));
    const rows = [cardRow("a", "Hack week")];
    const room = await open(rows);
    rows.push(fromBuilder("b", "What changed in Tally\nNew: Sign up", 5));
    await act(() => room.change());
    const added = card("What changed in Tally");
    expect(added?.querySelector(".by")?.textContent).toBe("From Builder");
    // One calm line: it names its app the way a Trail chip does, with Builder's icon.
    expect(added?.querySelector(".by.from-app svg")).toBeTruthy();
    expect(added?.querySelector(".new-mark")?.getAttribute("title")).toBe("Just added by Builder");
    expect(added?.classList.contains("arrived")).toBe(true);
    expect(added?.classList.contains("told")).toBe(!reduced);
    expect(added?.textContent).not.toContain("Rico");
  }
});

it("a hidden frame gets no motion; words written again arrive again", async () => {
  document.documentElement.setAttribute("data-frame-hidden", "");
  try {
    const rows = [cardRow("a", "Hack week"), fromBuilder("b", "What changed in Tally\nNew: Sign up", 5)];
    const room = await open(rows);
    expect(card("What changed")?.classList.contains("arrived")).toBe(false);
    rows[1] = fromBuilder("b", "What changed in Tally\nNew: Sign up, Export", 9);
    await act(() => room.change());
    expect(card("What changed")?.classList.contains("arrived")).toBe(true);
    expect(card("What changed")?.classList.contains("told")).toBe(false);
  } finally {
    document.documentElement.removeAttribute("data-frame-hidden");
  }
});

it("the person here is offered the step back with Undo, for this session's room only", async () => {
  const room = await open([cardRow("a", "Hack week")]);
  const undo = vi.fn(async () => true);
  // A word about another session, or another room, is not offered here.
  await act(() => { sayTold({ session: "other", room, said: "Builder added what changed in Tally.", undo }); });
  expect(root.querySelector(".creative-undo")).toBeNull();
  await act(() => { sayTold({ session: "x1", room: {}, said: "Builder added what changed in Tally.", undo }); });
  expect(root.querySelector(".creative-undo")).toBeNull();
  await act(() => { sayTold({ session: "x1", room, said: "Builder added what changed in Tally.", undo }); });
  const notice = root.querySelector(".creative-undo");
  expect(notice?.textContent).toContain("Builder added what changed in Tally.");
  const button = [...(notice?.querySelectorAll("button") ?? [])].find((b) => b.textContent === "Undo");
  await act(async () => { button?.click(); await Promise.resolve(); });
  expect(undo).toHaveBeenCalledTimes(1);
  expect(root.querySelector(".creative-undo")).toBeNull();
});

it("ask the session: Builder's question says it is a question from Builder, fades in once, and offers its Undo as \"Builder asked: …\"", async () => {
  for (const reduced of [false, true]) {
    if (reduced) document.documentElement.setAttribute("data-motion", "reduced");
    await act(() => render(null, root));
    const rows = [cardRow("a", "Hack week")];
    const room = await open(rows);
    rows.push({ id: "q", value: { t: "card", text: "Should sign-up come before the tour?", lane: "ideas", at: 5, fromApp: { app: "builder", at: 5, ask: true } } });
    await act(() => room.change());
    const q = card("Should sign-up come before the tour?");
    expect(q?.querySelector(".by")?.textContent).toBe("Question from Builder");
    expect(q?.querySelector(".by.from-app svg")).toBeTruthy();
    expect(q?.classList.contains("told")).toBe(!reduced);
    expect(q?.textContent).not.toContain("Rico");
    if (reduced) continue;
    await act(() => { sayTold({ session: "x1", room, said: "Builder asked: Should sign-up come before the tour?", undo: async () => true }); });
    expect(root.querySelector(".creative-undo")?.textContent).toContain("Builder asked: Should sign-up come before the tour?");
  }
});

it("the screen in the session: a review session Builder sent the app's screen to offers a sketch of it, and follows Builder's Update", async () => {
  const outline = { title: "Tally", groups: [{ title: "Buttons", items: ["Add one"] }] };
  const told = (screen: { k: string; t: string }[], o: Record<string, unknown> = {}): Row => ({ id: "o:builder", value: { t: "outline", app: "builder", outline, at: 1, screen, ...o } });
  // Lab off: the session is as before.
  let rows: Row[] = [cardRow("a", "Hack week", "good"), told([{ k: "heading", t: "Tally" }, { k: "button", t: "Add one" }])];
  await open(rows, "review");
  expect(root.querySelector(".screen-peek")).toBeNull();
  await act(() => render(null, root));
  fx.settings = { labsTrail: true };
  rows = [cardRow("a", "Hack week", "good"), told([{ k: "heading", t: "Tally" }, { k: "button", t: "Add one" }])];
  const room = await open(rows, "review");
  // It sits under the session's title, collapsed: one quiet control.
  const peek = root.querySelector(".bar .heading .screen-peek");
  const toggle = peek?.querySelector<HTMLButtonElement>("button");
  expect(toggle?.textContent).toBe("The app's screen");
  expect(toggle?.getAttribute("aria-expanded")).toBe("false");
  await act(() => { toggle?.click(); });
  const words = () => [...root.querySelectorAll(".screen-peek-part .screen-peek-words")].map((p) => p.textContent);
  expect(words()).toEqual(["Tally", "Add one"]);
  // The person has looked at it (Since you last looked).
  markLooked("x1", [{ k: "heading", t: "Tally" }, { k: "button", t: "Add one" }]);
  // Builder's Update wrote a new screen: the open sketch shows it, the part new since the person looked marked.
  rows[1] = told([{ k: "heading", t: "Tally" }, { k: "button", t: "Add one" }, { k: "field", t: "Name" }], { outline: { title: "Tally", groups: [{ title: "Buttons", items: ["Add one"] }, { title: "Fields", items: ["Name"] }] }, base: outline });
  await act(() => room.change());
  expect(words()).toEqual(["Tally", "Add one", "Name"]);
  expect([...root.querySelectorAll(".screen-peek-part")].map((p) => p.querySelector(".screen-peek-new")?.textContent ?? "")).toEqual(["", "", "New"]);
  // Not a review session: no sketch.
  await act(() => render(null, root));
  await open([cardRow("a", "Hack week"), told([{ k: "button", t: "Add one" }])], "brainstorm");
  expect(root.querySelector(".screen-peek")).toBeNull();
});
