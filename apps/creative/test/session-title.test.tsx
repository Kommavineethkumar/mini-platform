// @vitest-environment happy-dom
// The top of a session: the title is renamed in place, a quiet word beside it says when a change is saving or was not
// saved, and the screen slides in from the list and a still copy of it slides out on the way back.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { Session } from "../src/Session";
import { SAVED_FOR_MS, SAVING_AFTER_MS, saveStateOf } from "../src/SessionTitle";
import { slideOut, SLIDE_OUT_MS } from "../src/slide";
import { requireFixture } from "./requireFixture";

const fx = vi.hoisted(() => ({ room: undefined as unknown }));
vi.mock("@mini/sdk", async original => {
  const sdk = await original<typeof import("@mini/sdk")>();
  const me = { id: "me", name: "Rico", hue: null, me: true, host: false, hand: null, reaction: null, focus: null };
  const snap = {
    state: null, phase: "idle", people: [me], hands: [], bursts: [], me: { id: "me", name: "Rico", hand: false, host: false },
    hostHere: false, canStart: true, canControl: false, canTakeOver: false,
  };
  return {
    ...sdk,
    mini: {
      collab: { scope: () => ({ kind: "personal", key: "k", label: { workspace: "k" } }), onScope: () => () => {}, room: async () => fx.room },
      settings: {}, on: () => () => {}, ui: { setTitle: () => {} },
    },
    liveSession: () => ({ snapshot: () => snap, subscribe: () => () => {}, close() {}, lookAt: vi.fn() }),
  };
});

const by = { id: "me", name: "Rico" };
function fakeRoom(readOnly = false) {
  const entries = [{ id: "c1", value: { t: "card", text: "Hack week", lane: "ideas", by, at: 1 } }];
  const heard: ((now: unknown) => void)[] = [];
  return {
    heard, scope: { kind: "personal", key: "k", label: { workspace: "k" }, self: by }, status: "live", readOnly,
    capabilities: { canArrange: true, canRead: true },
    entries: () => [...entries], arrangement: () => ({}), presence: () => [], setPresence: vi.fn(), arrange: async () => {},
    subscribe: (_what: string, cb: (now: unknown) => void) => { heard.push(cb); return () => {}; }, get: (id: string) => entries.find((e) => e.id === id), close: vi.fn(),
    patch: vi.fn(async () => {}), batch: vi.fn(async () => {}), update: vi.fn(async () => {}),
  };
}

let root: HTMLDivElement;
beforeEach(() => { root = document.body.appendChild(document.createElement("div")); });
afterEach(async () => {
  vi.useRealTimers();
  await act(() => render(null, root));
  root.remove();
  for (const n of document.body.querySelectorAll(".slide-out")) n.remove();
  document.documentElement.removeAttribute("data-motion-off");
});

type Rename = (title: string, base: string) => Promise<unknown>;
async function open(o: { rename?: Rename; title?: string; readOnly?: boolean; enter?: boolean } = {}) {
  const room = fakeRoom(o.readOnly);
  fx.room = room;
  const draw = (title: string) => render(
    <Session opening={{ session: "x1", title, kind: "brainstorm" }} onBack={() => {}} rename={o.rename} enter={o.enter} />, root);
  await act(async () => { draw(o.title ?? "Offsite ideas"); });
  await act(async () => { await Promise.resolve(); await Promise.resolve(); });
  return { room, retitle: (t: string) => act(() => { draw(t); }) };
}
const titleButton = () => root.querySelector<HTMLButtonElement>("header.bar h1 .title-button");
const titleInput = () => root.querySelector<HTMLInputElement>("header.bar .title-input");
const word = () => root.querySelector("header.bar .save-word")?.textContent ?? "";
const key = (el: HTMLElement, k: string) => act(() => { el.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true })); });
const type = (el: HTMLInputElement, value: string) => act(() => { el.value = value; el.dispatchEvent(new Event("input", { bubbles: true })); });
const submit = () => act(() => { requireFixture(requireFixture(titleInput(), "title input").form, "title form").dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })); });
const button = (name: string) => [...root.querySelectorAll<HTMLButtonElement>("header.bar button")].find((b) => b.textContent?.trim() === name);
const flush = () => act(async () => { await Promise.resolve(); await Promise.resolve(); await Promise.resolve(); });

it("renames in place: a press on the title opens the field, Enter saves against the title it started from", async () => {
  const rename = vi.fn<Rename>(async () => undefined);
  await open({ rename });
  const t = requireFixture(titleButton(), "session title button");
  expect(t.textContent).toBe("Offsite ideas");
  expect(t.getAttribute("aria-keyshortcuts")).toBe("F2");
  await act(() => { t.click(); });
  expect(titleInput()?.value).toBe("Offsite ideas");
  expect(document.activeElement).toBe(titleInput());
  await type(requireFixture(titleInput(), "title input"), "  Spring offsite  ");
  await submit();
  expect(rename).toHaveBeenCalledWith("Spring offsite", "Offsite ideas");
  expect(titleInput()).toBeNull();
  expect(document.activeElement).toBe(titleButton());
});

it("opens with F2 on the title, and Escape cancels without saving", async () => {
  const rename = vi.fn<Rename>(async () => undefined);
  await open({ rename });
  await key(requireFixture(titleButton(), "session title button"), "F2");
  expect(titleInput()).not.toBeNull();
  await type(requireFixture(titleInput(), "title input"), "Something else");
  await key(requireFixture(titleInput(), "title input"), "Escape");
  expect(titleInput()).toBeNull();
  expect(rename).not.toHaveBeenCalled();
  expect(titleButton()?.textContent).toBe("Offsite ideas");
});

it("an unchanged or empty title saves nothing, and Save waits for some words", async () => {
  const rename = vi.fn<Rename>(async () => undefined);
  await open({ rename });
  await act(() => { requireFixture(titleButton(), "session title button").click(); });
  await type(requireFixture(titleInput(), "title input"), "   ");
  expect(button("Save")?.disabled).toBe(true);
  await type(requireFixture(titleInput(), "title input"), "Offsite ideas");
  await submit();
  expect(rename).not.toHaveBeenCalled();
});

it("is plain text for people who cannot write, or when there is no list to rename in", async () => {
  await open({ rename: async () => undefined, readOnly: true });
  expect(titleButton()).toBeNull();
  expect(root.querySelector("header.bar h1")?.textContent).toBe("Offsite ideas");
  await act(() => render(null, root));
  await open();
  expect(titleButton()).toBeNull();
});

it("keeps the draft when someone else renames meanwhile, and Save waits until the person has looked", async () => {
  const rename = vi.fn<Rename>(async () => undefined);
  const { retitle } = await open({ rename });
  await act(() => { requireFixture(titleButton(), "session title button").click(); });
  await type(requireFixture(titleInput(), "title input"), "My name for it");
  await retitle("Their name for it");
  expect(titleInput()?.value).toBe("My name for it");
  expect(root.querySelector("header.bar [role=alert]")?.textContent).toContain("Their name for it");
  expect(button("Save")?.disabled).toBe(true);
  await submit();
  expect(rename).not.toHaveBeenCalled();
});

it("brings the draft back with a notice when the rename is not confirmed, and says Not saved", async () => {
  const rename = vi.fn<Rename>(async () => { throw new Error("The list could not be reached."); });
  await open({ rename });
  await act(() => { requireFixture(titleButton(), "session title button").click(); });
  await type(requireFixture(titleInput(), "title input"), "Spring offsite");
  await submit();
  await flush();
  expect(titleInput()?.value).toBe("Spring offsite");
  expect(root.querySelector(".creative-notice")?.textContent).toContain("The title was not changed: The list could not be reached.");
  await key(requireFixture(titleInput(), "title input"), "Escape");
  expect(word()).toBe("Not saved");
  expect(root.textContent).not.toContain("!");
});

it.each(["kept open", "cancelled"])("never restores an older rename over a newer edit that was %s", async (next) => {
  let refuse: ((e: Error) => void) | undefined;
  const first = new Promise<void>((_resolve, reject) => { refuse = reject; });
  const rename = vi.fn<Rename>().mockImplementationOnce(() => first).mockResolvedValue(undefined);
  await open({ rename });
  const element = <T,>(v: T | null): T => {
    if (v === null) throw new Error("Title control not found");
    return v;
  };
  await key(element(titleButton()), "F2");
  await type(element(titleInput()), "An older rename");
  await submit();
  expect(rename).toHaveBeenCalledExactlyOnceWith("An older rename", "Offsite ideas");

  await key(element(titleButton()), "F2");
  const draft = element(titleInput());
  await type(draft, "The newer draft");
  if (next === "cancelled") await key(draft, "Escape");
  else draft.setSelectionRange(4, 4);

  await act(() => { refuse?.(new Error("The earlier title did not reach the list.")); });
  await flush();
  if (next === "cancelled") {
    expect(titleInput()).toBeNull();
    expect(document.activeElement).toBe(titleButton());
    expect(rename).toHaveBeenCalledTimes(1);
  } else {
    expect(titleInput()?.value).toBe("The newer draft");
    expect(titleInput()).toBe(draft);
    expect(document.activeElement).toBe(draft);
    expect(draft.selectionStart).toBe(4);
    await submit();
    expect(rename.mock.calls).toEqual([["An older rename", "Offsite ideas"], ["The newer draft", "Offsite ideas"]]);
  }
  expect(root.querySelector(".creative-notice")?.textContent ?? "").not.toContain("The earlier title did not reach the list.");
});

it("says nothing beside the title while all is saved, and nothing for a quick save", async () => {
  vi.useFakeTimers();
  const rename = vi.fn<Rename>(async () => undefined);
  await open({ rename });
  expect(word()).toBe("");
  await act(() => { requireFixture(titleButton(), "session title button").click(); });
  await type(requireFixture(titleInput(), "title input"), "Quick");
  await submit();
  await flush();
  await act(() => { vi.advanceTimersByTime(SAVING_AFTER_MS + SAVED_FOR_MS); });
  expect(word()).toBe("");
});

it("shows Saving… for a slow save, then Saved for a moment, then nothing", async () => {
  vi.useFakeTimers();
  let finish!: () => void;
  const rename = vi.fn<Rename>(() => new Promise<void>((r) => { finish = r; }));
  await open({ rename });
  await act(() => { requireFixture(titleButton(), "session title button").click(); });
  await type(requireFixture(titleInput(), "title input"), "Slow");
  await submit();
  expect(word()).toBe("");
  await act(() => { vi.advanceTimersByTime(SAVING_AFTER_MS); });
  expect(word()).toBe("Saving…");
  await act(async () => { finish(); });
  await flush();
  expect(word()).toBe("Saved");
  await act(() => { vi.advanceTimersByTime(SAVED_FOR_MS); });
  expect(word()).toBe("");
});

it("chooses the word: a failure first, then offline with something waiting, then a slow save, then a finished one", () => {
  const idle = { busy: false, slow: false, failed: false, offline: false, waiting: false, justSaved: false };
  expect(saveStateOf(idle)).toBeNull();
  expect(saveStateOf({ ...idle, offline: true })).toBeNull();
  expect(saveStateOf({ ...idle, busy: true })).toBeNull();
  expect(saveStateOf({ ...idle, busy: true, slow: true })).toBe("saving");
  expect(saveStateOf({ ...idle, justSaved: true })).toBe("saved");
  expect(saveStateOf({ ...idle, offline: true, waiting: true })).toBe("offline");
  expect(saveStateOf({ ...idle, failed: true, busy: true, slow: true })).toBe("failed");
});

it("slides in when opened from the list, and not when another app hands it over", async () => {
  await open({ enter: true });
  expect(root.querySelector("main.session")?.classList.contains("slide-in")).toBe(true);
  await act(() => render(null, root));
  await open();
  expect(root.querySelector("main.session")?.classList.contains("slide-in")).toBe(false);
});

it("slides a still copy out on the way back: hidden, inert, no live regions, gone soon after", async () => {
  vi.useFakeTimers();
  await open({ enter: true });
  const main = root.querySelector("main.session");
  const ghost = requireFixture(slideOut(main), "outgoing session image");
  expect(ghost.parentElement).toBe(document.body);
  expect(ghost.classList.contains("slide-out")).toBe(true);
  expect(ghost.classList.contains("slide-in")).toBe(false);
  expect(ghost.getAttribute("aria-hidden")).toBe("true");
  expect(ghost.hasAttribute("inert")).toBe(true);
  expect(ghost.style.pointerEvents).toBe("none");
  expect(ghost.querySelector("[role=status], [role=alert], [aria-live], [id]")).toBeNull();
  vi.advanceTimersByTime(SLIDE_OUT_MS + 120);
  expect(ghost.isConnected).toBe(false);
});

it("leaves no copy behind when motion is off", async () => {
  await open();
  document.documentElement.setAttribute("data-motion-off", "");
  expect(slideOut(root.querySelector("main.session"))).toBeNull();
  expect(document.body.querySelector(".slide-out")).toBeNull();
});

const LONG = "What we want the spring offsite in Lisbon to change for the whole team";
it("says a long title whole on hover, with how to rename it", async () => {
  await open({ rename: vi.fn<Rename>(async () => undefined), title: LONG });
  expect(titleButton()?.title).toBe(`${LONG}\nRename (F2)`);
  await act(async () => { render(null, root); });
  await open({ rename: vi.fn<Rename>(async () => undefined) });
  expect(titleButton()?.title).toBe("Rename (F2)");
});

it("opens a long title out on a press for someone who can only look, and never into a field", async () => {
  await open({ readOnly: true, title: LONG });
  const t = titleButton();
  expect([t?.title, t?.getAttribute("aria-expanded"), t?.classList.contains("whole")]).toEqual([LONG, "false", false]);
  await act(() => { t?.click(); });
  expect([titleButton()?.getAttribute("aria-expanded"), titleButton()?.classList.contains("whole"), titleInput()]).toEqual(["true", true, null]);
  await act(() => { t?.click(); });
  expect(titleButton()?.classList.contains("whole")).toBe(false);
});

it("a title being typed by someone who may only look by now stays to copy, and can't be saved; one nobody typed in is closed", async () => {
  const rename = vi.fn<Rename>(async () => undefined);
  const { room, retitle } = await open({ rename });
  await act(() => { titleButton()?.click(); });
  await type(requireFixture(titleInput(), "title input"), "Spring offsite");
  room.readOnly = true;
  await retitle("Offsite ideas");
  await act(() => { for (const cb of room.heard) cb(room); });
  await vi.waitFor(() => expect(button("Save")?.disabled).toBe(true));
  expect(titleInput()?.value).toBe("Spring offsite");
  expect(root.querySelector("header.bar [role=alert]")?.textContent).toContain("You can only look at this session now");
  await submit();
  expect(rename).not.toHaveBeenCalled();
  await type(requireFixture(titleInput(), "title input"), "Offsite ideas");
  expect(titleInput()).toBeNull();
});
