// @vitest-environment happy-dom
// Phone as a remote hand, the Mac's side (state/remoteHandStore.ts): a move from the paired phone places the person's own second
// cursor; a click is checked in the shell before anything is pressed. An approval card's Allow can never be pressed by the remote
// hand, in the shell's own document or inside an app frame; Don't allow can. With the lab off, or while Mini is locked, nothing is
// pressed; a leave takes the cursor away.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { ApprovalCard } from "@mini/kit";
import { HAND_PRESS_ATTR, describeTarget, handSignature } from "@mini/types/remoteHand";
import { REMOTEHAND_STATUS, type HandWire } from "../../../../apps/remote/src/remotehand";
import { markReady, registerFrame } from "../frame/bridge";
import { RemoteHandMount } from "../frame/RemoteHand";
import { labRemoteHand, resetLabsForTest } from "./labs";
import { protection } from "./lock";
import { FADE_MS, LOCKED_SAY } from "./remoteHand";
import { CLICK_GAP_MS, FRAME_WAIT_MS, STALE_MS, __resetRemoteHandForTests, claimFront, endHand, handClickAt, handCursor, handDigest, handLast, handTip, heardFront, isFront, takeHandFromPhone, wireRemoteHand } from "./remoteHandStore";
import { buildRemoteState } from "./remoteSyncModel";

vi.mock("../api/client", async (orig) => {
  const m = await orig<typeof import("../api/client")>();
  return { ...m, api: { ...m.api, saveCoreSettings: vi.fn(async () => ({})), coreSettings: vi.fn(async () => ({})) } };
});

function must<T>(x: T | null | undefined): T {
  if (x == null) throw new Error("expected a value");
  return x;
}
type Posted = { type: string; [k: string]: unknown };
const fakeWin = () => ({ postMessage: vi.fn() }) as unknown as Window & { postMessage: ReturnType<typeof vi.fn> };
const sent = (w: { postMessage: ReturnType<typeof vi.fn> }) => w.postMessage.mock.calls.map(([m]) => m as Posted);
const say = (source: Window, data: Record<string, unknown>) => { window.dispatchEvent(new MessageEvent("message", { data: { mini: 1, ...data }, source: source as unknown as MessageEventSource, origin: "null" })); };
const box = (el: Element, x: number, y: number, w: number, hh: number) => { el.getBoundingClientRect = () => ({ x, y, left: x, top: y, width: w, height: hh, right: x + w, bottom: y + hh, toJSON() {} }) as DOMRect; };
/** happy-dom does no layout: the element "at" the point is the one the test names. */
const at = (el: Element | null) => { document.elementFromPoint = vi.fn(() => el) as never; };
const flush = async () => { for (let i = 0; i < 8; i++) await vi.advanceTimersByTimeAsync(0); };
let seq = 0;
const wire = (kind: HandWire["kind"], patch: Partial<HandWire> = {}): HandWire => ({ hand: 1, kind, pad: "pad1", seq: ++seq, x: 0.5, y: 0.5, phone: "Your phone · Android Chrome", ...patch });

let root: HTMLElement;
let decide: ReturnType<typeof vi.fn>;

/** The kit's real approval card, asking to send, armed (past its click-through guard). */
async function card() {
  decide = vi.fn();
  act(() => { render(h(ApprovalCard, { who: "agent", source: "Mini", title: "Send 2 fares to priya@harbour.example", kind: "send", what: "2 fares", onDecide: decide }), root); });
  await act(async () => { await vi.advanceTimersByTimeAsync(600); });
}
const verb = (d: string) => must(root.querySelector<HTMLButtonElement>(`[data-decision="${d}"]`));

beforeEach(() => {
  vi.useFakeTimers();
  root = document.createElement("div");
  document.body.appendChild(root);
  labRemoteHand.value = true;
  protection.value = null;
  wireRemoteHand();
});
afterEach(() => {
  act(() => { render(null, root); __resetRemoteHandForTests(); resetLabsForTest(); });
  protection.value = null;
  root.remove();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("an approval card in the shell", () => {
  it("a remote click on Allow once presses nothing and says so on the phone and by the cursor", async () => {
    await card();
    at(verb("once"));
    takeHandFromPhone(wire("click"));
    await flush();
    expect(decide).not.toHaveBeenCalled();
    expect(handLast.value).toMatchObject({ pad: "pad1", state: "refused", say: "“Allow once” needs your hand on your computer." });
    expect(handTip.value?.text).toBe("“Allow once” needs your hand on your computer.");
    // The same button pressed by the person's own hand works: the refusal is the remote hand's alone.
    act(() => { verb("once").click(); });
    expect(decide).toHaveBeenCalledWith("once");
  });

  it("a remote click on Don't allow refuses the request", async () => {
    await card();
    at(verb("deny"));
    takeHandFromPhone(wire("click"));
    await flush();
    expect(decide).toHaveBeenCalledWith("deny");
    expect(handLast.value).toMatchObject({ state: "clicked" });
  });

  it("refuses every grant verb the card offers, never only the first", async () => {
    decide = vi.fn();
    act(() => { render(h(ApprovalCard, { who: "agent", source: "Mini", title: "Edit the plan", kind: "change", alwaysScope: "this note", onDecide: decide }), root); });
    await act(async () => { await vi.advanceTimersByTimeAsync(600); });
    const grants = [...root.querySelectorAll<HTMLElement>("[data-decision]")].filter((b) => b.dataset.decision !== "deny");
    expect(grants.length).toBeGreaterThanOrEqual(2);
    for (const b of grants) {
      at(b);
      expect(await handClickAt(document, 5, 5)).toMatchObject({ state: "refused" });
    }
    expect(decide).not.toHaveBeenCalled();
  });

  it("the card itself ignores a grant dispatched while a remote press is under way (its own check of where a click came from)", async () => {
    await card();
    document.documentElement.setAttribute(HAND_PRESS_ATTR, "");
    act(() => { verb("once").click(); });
    expect(decide).not.toHaveBeenCalled();
    act(() => { verb("deny").click(); });
    expect(decide).toHaveBeenCalledWith("deny");
    document.documentElement.removeAttribute(HAND_PRESS_ATTR);
  });

  it("presses an ordinary control and places a caret in a field", async () => {
    root.innerHTML = '<button type="button">Open notes</button><input type="text" value="Line 14">';
    const click = vi.fn();
    must(root.querySelector("button")).addEventListener("click", click);
    at(root.querySelector("button"));
    expect(await handClickAt(document, 1, 1)).toEqual({ state: "clicked", say: "" });
    expect(click).toHaveBeenCalledTimes(1);
    at(root.querySelector("input"));
    expect(await handClickAt(document, 1, 1)).toEqual({ state: "caret", say: "" });
    expect(document.activeElement).toBe(root.querySelector("input"));
  });
});

describe("an approval card inside an app frame", () => {
  let win: ReturnType<typeof fakeWin>;
  let frame: HTMLIFrameElement;
  let reg: ReturnType<typeof registerFrame>;
  beforeEach(() => {
    const quiet = console.error;
    vi.spyOn(console, "error").mockImplementation((...a: unknown[]) => { if (!String(a[0]).includes("Iframe page loading is disabled")) quiet(...a); });
    frame = document.createElement("iframe");
    frame.dataset.item = "p1";
    document.body.appendChild(frame);
    box(frame, 300, 100, 800, 600);
    win = fakeWin();
    reg = registerFrame({ itemId: "p1", appId: "dev.mini.agent", win, hostOrigin: "http://127.0.0.1:7410", handler: vi.fn() });
    markReady(reg.ctx);
    at(frame);
  });
  afterEach(() => { reg.unregister(); frame.remove(); });

  /** What the frame's SDK would say is at the point: here, the agent's own approval card verbs. */
  function targetOf(html: string, sel: string) {
    const host = document.createElement("div");
    host.innerHTML = html;
    return describeTarget(must(host.querySelector(sel)));
  }
  const CARD = '<section class="mini-approval"><button type="button" data-decision="deny">Don\'t allow</button><button type="button" data-decision="once">Allow once</button></section>';

  it("asks the frame what is there, in the frame's own coordinates, and never sends a press for Allow once", async () => {
    const out = handClickAt(document, 340, 160);
    const ask = must(sent(win).find((m) => m.type === "hand.at"));
    expect(ask).toMatchObject({ x: 40, y: 60 });
    say(win, { type: "hand.target", seq: ask.seq, target: targetOf(CARD, '[data-decision="once"]') });
    expect(await out).toEqual({ state: "refused", say: "“Allow once” needs your hand on your computer." });
    expect(sent(win).some((m) => m.type === "hand.press")).toBe(false);
  });

  it("lets the frame press Don't allow, with the signature of what the shell decided on", async () => {
    const out = handClickAt(document, 340, 160);
    const ask = must(sent(win).find((m) => m.type === "hand.at"));
    const deny = targetOf(CARD, '[data-decision="deny"]');
    say(win, { type: "hand.target", seq: ask.seq, target: deny });
    await flush();
    const press = must(sent(win).find((m) => m.type === "hand.press"));
    expect(press).toMatchObject({ x: 40, y: 60, seq: ask.seq, expect: handSignature(deny) });
    say(win, { type: "hand.done", seq: ask.seq, done: true, act: "click" });
    expect(await out).toEqual({ state: "clicked", say: "" });
  });

  it("presses nothing when the frame answers nothing, or answers out of turn", async () => {
    const out = handClickAt(document, 340, 160);
    const ask = must(sent(win).find((m) => m.type === "hand.at"));
    say(win, { type: "hand.target", seq: (ask.seq as number) + 5, target: targetOf(CARD, '[data-decision="deny"]') });
    await vi.advanceTimersByTimeAsync(FRAME_WAIT_MS + 10);
    expect(await out).toMatchObject({ state: "missed" });
    expect(sent(win).some((m) => m.type === "hand.press")).toBe(false);
  });
});

describe("the cursor", () => {
  it("is placed by moves, drops stale ones, and goes on a leave", () => {
    takeHandFromPhone(wire("move", { x: 0.2, y: 0.3, seq: 10 }));
    expect(handCursor.value).toMatchObject({ pad: "pad1", x: 0.2, y: 0.3, label: "Your phone · Android Chrome" });
    takeHandFromPhone(wire("move", { x: 0.9, seq: 9 }));
    expect(handCursor.value?.x).toBe(0.2);
    takeHandFromPhone(wire("leave", { pad: "other", seq: 11 }));
    expect(handCursor.value).not.toBeNull();
    takeHandFromPhone(wire("leave", { seq: 12 }));
    expect(handCursor.value).toBeNull();
  });

  it("is drawn in the person's colour, labelled with the phone, and fades after five seconds still", async () => {
    act(() => { render(h(RemoteHandMount, {}), root); });
    expect(root.querySelector(".rhand")).toBeNull();
    act(() => { takeHandFromPhone(wire("move", { x: 0.5, y: 0.5 })); });
    const c = must(root.querySelector<HTMLElement>(".rhand"));
    expect(c.textContent).toContain("Your phone · Android Chrome");
    expect(c.getAttribute("aria-hidden")).toBe("true");
    expect(c.hasAttribute("data-faded")).toBe(false);
    await act(async () => { await vi.advanceTimersByTimeAsync(FADE_MS + 50); });
    expect(must(root.querySelector(".rhand")).hasAttribute("data-faded")).toBe(true);
  });

  it("with the lab off: no cursor, no click, nothing published", async () => {
    await card();
    labRemoteHand.value = false;
    at(verb("deny"));
    takeHandFromPhone(wire("click"));
    await flush();
    expect(handCursor.value).toBeNull();
    expect(decide).not.toHaveBeenCalled();
    expect(handDigest.value).toBeNull();
  });

  it("while Mini is locked: no cursor and nothing pressed, and the phone is told why", async () => {
    await card();
    act(() => { takeHandFromPhone(wire("move")); });
    protection.value = { state: "locked" } as never;
    await flush();
    expect(handCursor.value).toBeNull();
    at(verb("deny"));
    takeHandFromPhone(wire("click"));
    await flush();
    expect(decide).not.toHaveBeenCalled();
    expect(handLast.value).toMatchObject({ state: "refused", say: LOCKED_SAY });
    expect(handDigest.value).toMatchObject({ v: 1, paused: LOCKED_SAY });
  });

  it("publishes the last click's outcome to the phone as one status item", async () => {
    root.innerHTML = '<button type="button">Open notes</button>';
    at(root.querySelector("button"));
    const w = wire("click");
    takeHandFromPhone(w);
    await flush();
    expect(handDigest.value).toEqual({ v: 1, last: { pad: "pad1", seq: w.seq, state: "clicked", say: "" } });
    const state = buildRemoteState({
      items: [], focused: null, focusedItemId: null, titles: {}, activities: [], statusItems: [], nameOf: (id) => id,
      locked: false, widgetsWhenLocked: "show" as never, presenting: false, remotehand: handDigest.value,
    }, null);
    expect(state.statusItems).toEqual([expect.objectContaining({ appId: REMOTEHAND_STATUS, remotehand: handDigest.value })]);
  });
});

describe("two Mini windows", () => {
  it("only the window used last draws the cursor and presses; the other gives its cursor up at once", async () => {
    const pressed = vi.fn();
    root.innerHTML = `<button type="button">Open notes</button>`;
    root.querySelector("button")?.addEventListener("click", pressed);
    at(root.querySelector("button"));
    takeHandFromPhone(wire("move"));
    expect(handCursor.value).not.toBeNull();
    // Another window was used after this one: this one is no longer in front.
    heardFront({ id: "other-window", at: Date.now() + 5000 });
    expect(isFront()).toBe(false);
    expect(handCursor.value).toBeNull();
    takeHandFromPhone(wire("move"));
    takeHandFromPhone(wire("click"));
    await flush();
    expect(handCursor.value).toBeNull();
    expect(pressed).not.toHaveBeenCalled();
    expect(handLast.value).toBeNull();
    // The person comes back to this window.
    claimFront(Date.now() + 10000);
    expect(isFront()).toBe(true);
    takeHandFromPhone(wire("click"));
    await flush();
    expect(pressed).toHaveBeenCalledTimes(1);
  });

  it("listens for which window is in front only while the lab is on", () => {
    const add = vi.spyOn(globalThis, "addEventListener");
    const remove = vi.spyOn(globalThis, "removeEventListener");
    const kinds = (spy: typeof add | typeof remove) => spy.mock.calls.map((c) => c[0]).filter((k) => k === "focus" || k === "pointerdown" || k === "keydown").sort();
    labRemoteHand.value = false;
    add.mockClear();
    remove.mockClear();
    labRemoteHand.value = true;
    expect(kinds(add)).toEqual(["focus", "keydown", "pointerdown"]);
    labRemoteHand.value = false;
    expect(kinds(remove)).toEqual(["focus", "keydown", "pointerdown"]);
    add.mockRestore();
    remove.mockRestore();
  });
});

describe("the cursor going away while it is on screen", () => {
  it("the lab turned off, the pairing ended, or a phone gone quiet takes it off at once", async () => {
    act(() => { takeHandFromPhone(wire("move")); });
    expect(handCursor.value).not.toBeNull();
    labRemoteHand.value = false;
    await flush();
    expect(handCursor.value).toBeNull();
    labRemoteHand.value = true;
    await flush();

    act(() => { takeHandFromPhone(wire("move")); });
    expect(handCursor.value).not.toBeNull();
    endHand();
    expect(handCursor.value).toBeNull();
    expect(handTip.value).toBeNull();

    act(() => { takeHandFromPhone(wire("move")); });
    await vi.advanceTimersByTimeAsync(STALE_MS - 1000);
    expect(handCursor.value).not.toBeNull();
    await vi.advanceTimersByTimeAsync(STALE_MS + 1000);
    expect(handCursor.value).toBeNull();
  });

  it("a second pad cannot take a live cursor over, and can once it has faded", async () => {
    takeHandFromPhone(wire("move", { x: 0.2 }));
    takeHandFromPhone(wire("move", { pad: "pad2", x: 0.8, seq: 1 }));
    expect(handCursor.value).toMatchObject({ pad: "pad1", x: 0.2 });
    await vi.advanceTimersByTimeAsync(FADE_MS + 10);
    takeHandFromPhone(wire("move", { pad: "pad2", x: 0.8, seq: 2 }));
    expect(handCursor.value).toMatchObject({ pad: "pad2", x: 0.8 });
  });

  it("a flood of clicks presses once per gap", async () => {
    const b = document.createElement("button");
    b.type = "button";
    b.textContent = "Open notes";
    root.appendChild(b);
    const pressed = vi.fn();
    b.addEventListener("click", pressed);
    at(b);
    for (let i = 0; i < 20; i++) takeHandFromPhone(wire("click"));
    await flush();
    expect(pressed).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(CLICK_GAP_MS + 5);
    takeHandFromPhone(wire("click"));
    await flush();
    expect(pressed).toHaveBeenCalledTimes(2);
  });
});

describe("a click already on its way into an app frame", () => {
  let win: ReturnType<typeof fakeWin>;
  let frame: HTMLIFrameElement;
  let reg: ReturnType<typeof registerFrame>;
  const OPEN = { tag: "button", role: "", type: "button", name: "Open notes", decision: "", interactive: true, editable: false, approval: false, marked: false, danger: false, submit: false, file: false, choice: false, away: false, nested: false, disabled: false };
  beforeEach(() => {
    const quiet = console.error;
    vi.spyOn(console, "error").mockImplementation((...a: unknown[]) => { if (!String(a[0]).includes("Iframe page loading is disabled")) quiet(...a); });
    frame = document.createElement("iframe");
    frame.dataset.item = "p1";
    document.body.appendChild(frame);
    box(frame, 0, 0, 1024, 768);
    win = fakeWin();
    reg = registerFrame({ itemId: "p1", appId: "dev.mini.notes", win, hostOrigin: "http://127.0.0.1:7410", handler: vi.fn() });
    markReady(reg.ctx);
    at(frame);
  });
  afterEach(() => { reg.unregister(); frame.remove(); });

  const tapThenAnswer = async (between: () => void) => {
    takeHandFromPhone(wire("click"));
    await flush();
    const ask = must(sent(win).find((m) => m.type === "hand.at"));
    between();
    say(win, { type: "hand.target", seq: ask.seq, target: OPEN });
    await flush();
    return sent(win).some((m) => m.type === "hand.press");
  };

  it("is pressed when nothing changed", async () => {
    expect(await tapThenAnswer(() => {})).toBe(true);
  });
  it("presses nothing once the lab is turned off", async () => {
    expect(await tapThenAnswer(() => { labRemoteHand.value = false; })).toBe(false);
  });
  it("presses nothing once the pairing has ended", async () => {
    expect(await tapThenAnswer(() => { endHand(); })).toBe(false);
  });
  it("presses nothing once Mini is locked", async () => {
    expect(await tapThenAnswer(() => { protection.value = { state: "locked" } as never; })).toBe(false);
  });
});
