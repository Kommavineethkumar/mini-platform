// @vitest-environment happy-dom
// Phone as a remote hand (labs.remotehand): the pure wire both ends share (src/remotehand.ts) and the phone's pad (ui/Hand.tsx).
// The pad only says where the person's cursor is and that it clicked; the Mac decides what a click may press.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import type { RemoteCommandResult } from "../src/protocol";
import {
  FAR, GAIN, MOVE_MS, REMOTEHAND_STATUS, STEP, dragBy, handCommand, handItem, isTap, lastLine, padKey, parseHandDigest, parseHandWire,
  phoneLabel, takeHandDigest, type HandDigest, type HandWire,
} from "../src/remotehand";
import { normalizeSnapshot } from "../src/model";
import { Hand } from "../src/ui/Hand";

describe("the wire", () => {
  it("reads only a well-formed move, click or leave, inside the window", () => {
    const w = { hand: 1, kind: "click", pad: "p1", seq: 3, x: 0.25, y: 1, phone: "Your phone · Mobile Safari" };
    expect(parseHandWire(w)).toEqual(w);
    expect(parseHandWire({ ...w, x: 1.2 })).toBeNull();
    expect(parseHandWire({ ...w, kind: "type" })).toBeNull();
    expect(parseHandWire({ ...w, pad: "../x" })).toBeNull();
    expect(parseHandWire({ ...w, seq: -1 })).toBeNull();
    expect(parseHandWire({ hand: 1, kind: "leave", pad: "p1", seq: 4 })).toMatchObject({ kind: "leave" });
    expect(parseHandWire({ ...w, phone: "x‮".repeat(40) })?.phone.length).toBeLessThanOrEqual(32);
    expect(parseHandWire({ ...w, phone: 7 })?.phone).toBe("Your phone");
  });

  it("goes as a core focus that opens nothing, over the existing link", () => {
    const w: HandWire = { hand: 1, kind: "move", pad: "p1", seq: 1, x: 0.5, y: 0.5, phone: "Your phone" };
    expect(handCommand(w)).toEqual({ op: "focus_app", appId: "core", viewId: "remotehand", openIfClosed: false, target: "host", params: w });
  });

  it("reads your computer's answer out of its status items, so the top bar never shows it", () => {
    const d: HandDigest = { v: 1, last: { pad: "p1", seq: 2, state: "refused", say: "“Allow” needs your hand on your computer." } };
    const other = { appId: "dev.mini.notes", text: "2" };
    expect(takeHandDigest([other, handItem(d)])).toEqual({ digest: d, rest: [other] });
    expect(parseHandDigest({ v: 1, last: { pad: "p1", seq: 2, state: "approved", say: "" } })).toEqual({ v: 1, last: null });
    expect(parseHandDigest({ v: 1, last: null, paused: "Mini is locked." })).toEqual({ v: 1, last: null, paused: "Mini is locked." });
    expect(parseHandDigest({ v: 2 })).toBeNull();
    const snap = normalizeSnapshot({ shell: { statusItems: [other, { appId: REMOTEHAND_STATUS, remotehand: d }] } });
    expect(snap.remotehand).toEqual(d);
    expect(snap.shell.statusItems).toEqual([other]);
    expect(normalizeSnapshot({}).remotehand).toBeNull();
  });

  it("moves the cursor by the drag, keeps it in the window, and steps with the arrow keys", () => {
    expect(dragBy({ x: 0.5, y: 0.5 }, 100, -50, 400, 200)).toEqual({ x: 0.5 + 0.25 * GAIN, y: 0.5 - 0.25 * GAIN });
    expect(dragBy({ x: 0.9, y: 0.1 }, 400, -400, 400, 200)).toEqual({ x: 1, y: 0 });
    expect(padKey("ArrowRight", false, { x: 0.5, y: 0.5 })).toEqual({ move: { x: 0.5 + STEP, y: 0.5 } });
    expect(padKey("ArrowUp", true, { x: 0.5, y: 0.5 })).toEqual({ move: { x: 0.5, y: 0.5 - FAR } });
    expect(padKey("Enter", false, { x: 0.5, y: 0.5 })).toEqual({ click: true });
    expect(padKey(" ", false, { x: 0.5, y: 0.5 })).toEqual({ click: true });
    expect(padKey("a", false, { x: 0.5, y: 0.5 })).toBeNull();
    expect(isTap(3, 120)).toBe(true);
    expect(isTap(30, 120)).toBe(false);
    expect(isTap(3, 900)).toBe(false);
    expect(phoneLabel("Android Chrome")).toBe("Your phone · Android Chrome");
    expect(lastLine({ pad: "p", seq: 1, state: "clicked", say: "" })).toBe("Clicked on your computer.");
  });
});

describe("the pad", () => {
  let root: HTMLElement;
  let sent: HandWire[];
  const ok: RemoteCommandResult = { ok: true, status: "ok" } as RemoteCommandResult;
  const send = async (p: HandWire) => { sent.push(p); return ok; };
  const pad = () => root.querySelector<HTMLElement>(".rh-pad") as HTMLElement;
  const key = (k: string, shift = false) => act(() => { pad().dispatchEvent(new KeyboardEvent("keydown", { key: k, shiftKey: shift, bubbles: true, cancelable: true })); });
  const pointer = (type: string, x: number, y: number) => act(() => { pad().dispatchEvent(new PointerEvent(type, { pointerId: 1, clientX: x, clientY: y, bubbles: true })); });

  beforeEach(() => {
    vi.useFakeTimers();
    root = document.createElement("div");
    document.body.append(root);
    sent = [];
  });
  afterEach(() => { act(() => { render(null, root); }); root.remove(); vi.useRealTimers(); });

  async function show(digest: HandDigest | null, online = true, onUnpair?: () => void) {
    await act(async () => { render(<Hand send={send} digest={digest} online={online} device="Android Chrome" onUnpair={onUnpair} now={() => Date.now()} />, root); });
  }

  it("shows the cursor when it opens, moves it with the arrows (one message per beat), clicks on Enter, and takes it away when it closes", async () => {
    await show({ v: 1, last: null });
    expect(sent.map((w) => w.kind)).toEqual(["move"]);
    expect(sent[0]).toMatchObject({ x: 0.5, y: 0.5, phone: "Your phone · Android Chrome" });
    expect(root.querySelector(".rh-state")?.textContent).toBe("Your phone · Android Chrome · cursor on your computer");
    key("ArrowRight"); key("ArrowRight"); key("ArrowDown", true);
    expect(sent).toHaveLength(1);
    await act(async () => { vi.advanceTimersByTime(MOVE_MS); });
    expect(sent.at(-1)).toMatchObject({ kind: "move", x: 0.5 + 2 * STEP, y: 0.5 + FAR });
    key("Enter");
    expect(sent.at(-1)).toMatchObject({ kind: "click", x: 0.5 + 2 * STEP, y: 0.5 + FAR });
    const seqs = sent.map((w) => w.seq);
    expect([...seqs].sort((a, b) => a - b)).toEqual(seqs);
    await act(async () => { render(null, root); });
    expect(sent.at(-1)?.kind).toBe("leave");
  });

  it("a tap clicks and a drag moves without clicking", async () => {
    await show({ v: 1, last: null });
    pad().getBoundingClientRect = () => ({ left: 0, top: 0, width: 400, height: 200, right: 400, bottom: 200, x: 0, y: 0, toJSON() {} }) as DOMRect;
    pointer("pointerdown", 100, 100); pointer("pointermove", 200, 100); pointer("pointerup", 200, 100);
    await act(async () => { vi.advanceTimersByTime(MOVE_MS); });
    expect(sent.map((w) => w.kind)).toEqual(["move", "move"]);
    expect(sent.at(-1)?.x).toBeCloseTo(0.5 + 0.25 * GAIN);
    pointer("pointerdown", 200, 100); pointer("pointerup", 201, 100);
    expect(sent.at(-1)?.kind).toBe("click");
  });

  it("shows your computer's answer to its own last click only", async () => {
    await show({ v: 1, last: null });
    key("Enter");
    const c = sent.at(-1) as HandWire;
    await show({ v: 1, last: { pad: "someone-else", seq: c.seq, state: "clicked", say: "" } });
    expect(root.querySelector(".rh-last")?.textContent).toBe("");
    await show({ v: 1, last: { pad: c.pad, seq: c.seq, state: "refused", say: "“Allow once” needs your hand on your computer." } });
    expect(root.querySelector(".rh-last")?.textContent).toBe("“Allow once” needs your hand on your computer.");
    expect(root.querySelector(".rh-last")?.className).toContain("st-refused");
  });

  it("sends nothing while your computer is locked or the link is down, and says why", async () => {
    await show({ v: 1, last: null, paused: "Mini is locked on your computer." });
    const before = sent.length;
    key("Enter"); key("ArrowLeft");
    await act(async () => { vi.advanceTimersByTime(MOVE_MS); });
    expect(sent.length).toBe(before);
    expect(root.textContent).toContain("Mini is locked on your computer.");
    expect(root.querySelector(".rh-state")?.textContent).toBe("Paused");
    expect(pad().getAttribute("aria-disabled")).toBe("true");
    await act(async () => { render(null, root); });
    sent = [];
    await show({ v: 1, last: null }, false);
    expect(root.querySelector(".rh-state")?.textContent).toBe("Offline");
    key("Enter");
    expect(sent).toEqual([]);
  });

  it("Disconnect takes the cursor away and unpairs", async () => {
    const unpair = vi.fn();
    await show({ v: 1, last: null }, true, unpair);
    await act(async () => { [...root.querySelectorAll("button")].find((b) => b.textContent?.includes("Disconnect"))?.click(); });
    expect(sent.at(-1)?.kind).toBe("leave");
    expect(unpair).toHaveBeenCalledTimes(1);
  });
});
