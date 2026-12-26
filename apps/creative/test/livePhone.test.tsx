// @vitest-environment happy-dom
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, expect, it, vi } from "vitest";
import type { LiveSession } from "@mini/sdk";
import { type PhonePad, parsePhonePad } from "@mini/types/phonePad";

const phone = vi.hoisted(() => ({ pad: null as unknown, press: (_: string) => {} }));
vi.mock("@mini/sdk", async (original) => ({ ...(await original<object>()), mini: { phone: { show: (p: unknown) => { phone.pad = p; }, onPress: (fn: (id: string) => void) => { phone.press = fn; return () => { phone.press = () => {}; }; } } } }));
import { cardBeside, livePad, LivePhone, type LiveSeen } from "../src/livePhone";

const person = (id: string, more: object = {}) => ({ id, name: id, hue: null, me: id === "Me", host: false, hand: null, reaction: null, focus: null, ...more });
const snap = (more: object = {}) => ({ phase: "live" as const, canControl: false, hands: [], people: [person("Me")], me: { hand: false }, ...more }) as Parameters<typeof livePad>[0] & object;
const seen = (more: Partial<LiveSeen> = {}): LiveSeen => ({ title: "Retro", card: { id: "c-2", text: "Ship it\non Friday" }, voted: false, order: [], ...more });
const pad = (s: object = {}, w: Partial<LiveSeen> = {}) => livePad(snap(s), seen(w));
const labels = (p: PhonePad | null) => p?.buttons?.map((b) => (b.on ? `${b.label}*` : b.label));

it("has the card on screen, a vote for it, a hand and the reactions", () => {
  expect(pad()).toMatchObject({ title: "Live: Retro", line: "Ship it on Friday" });
  expect(labels(pad())).toEqual(["Vote", "Raise hand", "Agree", "Applause", "Love"]);
  expect(labels(pad({ me: { hand: true }, people: [person("Me", { reaction: "love" })] }, { voted: true }))).toEqual(["Voted*", "Hand is up*", "Agree", "Applause", "Love*"]);
});

it("offers no vote where there is none to give, and says when nothing is on screen", () => {
  expect(labels(pad({}, { voted: undefined }))?.[0]).toBe("Raise hand");
  expect([pad({}, { card: null })?.line, labels(pad({}, { card: null }))?.[0]]).toEqual(["No card is on screen", "Raise hand"]);
});

it("says a long card in full under its line", () => {
  const text = "A long card. ".repeat(12).trim();
  expect(pad({}, { card: { id: "c", text } })).toMatchObject({ line: "The card on screen", notes: text });
});

it("gives the host the way through the board and the hands that are up", () => {
  const host = { canControl: true, hands: [person("Ben", { hand: 1 }), person("Me", { hand: 2 })] }, order = ["c-1", "c-2"];
  expect(pad(host, { order })).toMatchObject({ step: { at: 2, of: 2 }, back: true, next: false, notes: "Hands up: Ben" });
  expect(labels(pad(host, { order }))).toEqual(["Vote", "Agree", "Applause", "Love"]);
  expect(pad(host, { order, card: null })).toMatchObject({ back: false, next: true });
  expect(pad(host, { order: [], card: null })?.next).toBeUndefined();
  expect([cardBeside(order, undefined, 1), cardBeside(order, "gone", -1), cardBeside(order, "c-2", -1)]).toEqual(["c-1", undefined, "c-1"]);
});

it("tells someone who does not lead nothing of the hands or the order", () => {
  const p = pad({ hands: [person("Ben", { hand: 1 })] }, { order: ["c-1", "c-2"] });
  expect([p?.notes, p?.next, p?.back, p?.step]).toEqual([undefined, undefined, undefined, undefined]);
});

it("is gone unless a session runs, and reaches the phone as it is made here", () => {
  expect([livePad(null, seen()), pad({ phase: "ended" }), pad({ phase: "idle" })]).toEqual([null, null, null]);
  for (const p of [pad(), pad({ canControl: true }, { order: ["c-2"], title: "Retro ".repeat(40), card: { id: crypto.randomUUID(), text: "word ".repeat(900) } })]) expect(parsePhonePad(p)).toEqual(p);
});

const root = document.createElement("div");
afterEach(() => act(() => render(null, root)));
it("acts on a press as the page's own buttons do, and not for a card that has gone", () => {
  let now = snap();
  const hear = new Set<() => void>(), react = vi.fn(() => true), raiseHand = vi.fn(() => true), onVote = vi.fn(), onShow = vi.fn();
  const live = { snapshot: () => now, subscribe: (f: () => void) => { hear.add(f); return () => { hear.delete(f); }; }, react, raiseHand } as unknown as LiveSession;
  const draw = (w: Partial<LiveSeen> = {}) => act(() => render(<LivePhone live={live} {...seen(w)} onVote={onVote} onShow={onShow} />, root));
  const id = (label: string) => (phone.pad as PhonePad).buttons?.find((b) => b.label === label)?.id ?? "";
  draw();
  const vote = id("Vote");
  phone.press(vote); phone.press("hand"); phone.press(id("Love")); phone.press("next");
  expect([onVote.mock.calls.length, raiseHand.mock.calls, react.mock.calls, onShow.mock.calls]).toEqual([1, [[true]], [["love"]], []]);
  draw({ card: { id: "c-3", text: "Another" } });
  phone.press(vote);
  expect(onVote).toHaveBeenCalledTimes(1);
  now = snap({ canControl: true }); for (const f of hear) act(f);
  draw({ order: ["c-2", "c-3", "c-4"], card: { id: "c-3", text: "Another" } });
  phone.press("next"); phone.press("back");
  expect(onShow.mock.calls).toEqual([["c-4"], ["c-2"]]);
  now = snap({ phase: "ended" }); for (const f of hear) act(f);
  expect(phone.pad).toBeNull();
  phone.press("hand"); expect(raiseHand).toHaveBeenCalledTimes(1);
});
