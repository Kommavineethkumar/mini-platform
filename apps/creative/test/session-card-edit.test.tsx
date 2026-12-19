// @vitest-environment happy-dom
// Editing a card feels like adding one: the card keeps its height as the field takes the text's place, a save shows a
// quiet "Saved" tick that fades on its own and is said once, and Escape or Cancel puts the keyboard back on the card.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { SAVED_MS, Session } from "../src/Session";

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
function fakeRoom() {
  const entries = [
    { id: "c1", value: { t: "card", text: "Hack week", lane: "ideas", by, at: 1 } },
    { id: "c2", value: { t: "card", text: "Picnic", lane: "ideas", by, at: 2 } },
  ];
  return {
    scope: { kind: "personal", key: "k", label: { workspace: "k" }, self: by }, status: "live", readOnly: false,
    capabilities: { canArrange: true, canRead: true },
    entries: () => [...entries], arrangement: () => ({}), presence: () => [], setPresence: vi.fn(), arrange: async () => {},
    subscribe: () => () => {}, get: (id: string) => entries.find((e) => e.id === id), close: vi.fn(),
    patch: vi.fn(async () => {}), batch: vi.fn(async () => {}), update: vi.fn(async () => {}),
  };
}

let root: HTMLDivElement;
beforeEach(() => { root = document.body.appendChild(document.createElement("div")); });
afterEach(async () => { vi.useRealTimers(); await act(() => render(null, root)); root.remove(); for (const n of document.body.querySelectorAll("[role=menu]")) n.remove(); });

async function open() {
  const room = fakeRoom();
  fx.room = room;
  await act(async () => { render(<Session opening={{ session: "x1", title: "Offsite ideas", kind: "brainstorm" }} onBack={() => {}} />, root); });
  await act(async () => { await Promise.resolve(); await Promise.resolve(); });
  return room;
}
const card = (id: string) => root.querySelector<HTMLLIElement>(`li.card[data-card="${id}"]`) as HTMLLIElement;
const ids = () => [...root.querySelectorAll<HTMLLIElement>('section.lane[aria-label="Ideas"] li.card')].map((c) => c.dataset.card);
const field = () => root.querySelector<HTMLTextAreaElement>(".card-edit textarea") as HTMLTextAreaElement;
const type = (el: HTMLTextAreaElement, value: string) => act(() => { el.value = value; el.dispatchEvent(new Event("input", { bubbles: true })); });
const key = (el: HTMLElement, k: string) => act(() => { el.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true })); });
const flush = () => act(async () => { for (let i = 0; i < 4; i++) await Promise.resolve(); });
const status = () => root.querySelector('main > [role="status"].sr-only')?.textContent ?? "";
async function edit(id: string, height = 88) {
  const c = card(id);
  c.getBoundingClientRect = () => ({ height, width: 200, top: 0, left: 0, right: 200, bottom: height, x: 0, y: 0, toJSON() {} }) as DOMRect;
  await act(() => { c.focus(); });
  await key(c, "e");
  return c;
}

it("keeps the card's reading height while the field takes the text's place, and lets it go after", async () => {
  await open();
  const c = await edit("c1", 88);
  expect(field()).not.toBeNull();
  expect(document.activeElement).toBe(field());
  expect(c.style.minHeight).toBe("88px");
  await key(field(), "Escape");
  expect(c.style.minHeight).toBe("");
});

it("shows a quiet Saved tick with a check after a save, says it once, and lets it fade", async () => {
  const room = await open();
  const c = await edit("c1");
  await type(field(), "Hack week, in March");
  vi.useFakeTimers();
  await key(field(), "Enter");
  await flush();
  expect(room.patch).toHaveBeenCalledWith("c1", { text: "Hack week, in March" }, expect.anything());
  expect(document.activeElement).toBe(c);
  const mark = c.querySelector(".saved-mark");
  // Last before the gap, so it moves none of the marks beside it as it comes and goes.
  expect(mark?.nextElementSibling?.classList.contains("grow")).toBe(true);
  expect(mark?.textContent).toBe("Saved");
  expect(mark?.querySelector("svg")).not.toBeNull();
  // Not a live region of its own: the board's one status line says it.
  expect(c.querySelector("[role=status], [aria-live]")).toBeNull();
  expect(root.querySelectorAll(".saved-mark")).toHaveLength(1);
  expect(status()).toBe("Saved Hack week, in March");
  await act(() => { vi.advanceTimersByTime(SAVED_MS); });
  expect(c.querySelector(".saved-mark")).toBeNull();
});

it("shows no tick when nothing changed or the save failed", async () => {
  const room = await open();
  let c = await edit("c1");
  await key(field(), "Enter");
  await flush();
  expect(room.patch).not.toHaveBeenCalled();
  expect(c.querySelector(".saved-mark")).toBeNull();
  room.patch.mockImplementationOnce(async () => { throw new Error("offline"); });
  c = await edit("c1");
  await type(field(), "Changed");
  await key(field(), "Enter");
  await flush();
  expect(room.patch).toHaveBeenCalledTimes(1);
  expect(c.querySelector(".saved-mark")).toBeNull();
});

it("Escape and Cancel put the card back in its place with the keyboard on it", async () => {
  const room = await open();
  expect(ids()).toEqual(["c1", "c2"]);
  let c = await edit("c2");
  await type(field(), "Not kept");
  await key(field(), "Escape");
  expect(root.querySelector(".card-edit")).toBeNull();
  expect(card("c2").querySelector(".card-text")?.textContent).toBe("Picnic");
  expect(ids()).toEqual(["c1", "c2"]);
  expect(document.activeElement).toBe(card("c2"));
  c = await edit("c2");
  const cancel = [...c.querySelectorAll("button")].find((b) => b.textContent?.trim() === "Cancel") as HTMLButtonElement;
  await act(() => { cancel.click(); });
  expect(root.querySelector(".card-edit")).toBeNull();
  expect(document.activeElement).toBe(card("c2"));
  expect(room.patch).not.toHaveBeenCalled();
  expect(c.querySelector(".saved-mark")).toBeNull();
});

it("eases the field in without animating height, and is still under reduced motion", async () => {
  const { readFileSync } = await import("node:fs");
  const { resolve } = await import("node:path");
  const css = readFileSync(resolve(__dirname, "../src/styles.css"), "utf8");
  expect(css).toMatch(/\.creative-app \.card-edit \{[^}]*animation: creative-fade var\(--dur-enter\)/);
  expect(css).toMatch(/\.creative-app \.saved-mark \{[^}]*animation: creative-saved var\(--dur-loop-fast\)/);
  expect(css).not.toMatch(/\.card-edit \{[^}]*transition: height/);
  const reduced = css.split("\n").filter((l) => l.startsWith("@media (prefers-reduced-motion: reduce)")).join("\n");
  expect(reduced).toContain(".creative-app .card-edit, .creative-app .saved-mark { transition: none; animation: none; }");
  expect(css).toContain(':root[data-motion="reduced"] .creative-app .card-edit, :root[data-motion="reduced"] .creative-app .saved-mark { transition: none; animation: none; }');
});

it.each(["add", "edit"])("leaves IME Escape to the keyboard in the %s field", async (mode) => {
  const room = await open();
  if (mode === "edit") await edit("c1");
  const input = mode === "edit" ? field() : root.querySelector<HTMLTextAreaElement>('textarea[aria-label="Add an idea"]');
  if (!input) throw new Error("Missing card field");
  input.focus();
  await type(input, "Half a thought");
  // Some keyboards report only the IME key code, without isComposing.
  const esc = new KeyboardEvent("keydown", { key: "Escape", keyCode: 229, bubbles: true, cancelable: true });
  await act(() => { input.dispatchEvent(esc); });
  expect(document.activeElement).toBe(input);
  expect(input.value).toBe("Half a thought");
  expect(esc.defaultPrevented).toBe(false);
  await key(input, "?");
  expect(document.querySelector('[role="dialog"][aria-label="Keyboard shortcuts"]')).toBeNull();
  expect(document.activeElement).toBe(input);
  await key(input, "Escape");
  if (mode === "edit") {
    expect(field()).toBeNull();
    expect(document.activeElement).toBe(card("c1"));
  } else {
    expect(input.value).toBe("");
    expect(document.activeElement).toBe(input);
    await key(input, "Escape");
    expect(document.activeElement).not.toBe(input);
  }
  expect(room.update).not.toHaveBeenCalled();
  expect(room.patch).not.toHaveBeenCalled();
});

it("opens shortcuts on a card only after IME input finishes, then returns focus there", async () => {
  await open();
  const opener = card("c1");
  opener.focus();
  const sheet = () => document.querySelector<HTMLElement>('[role="dialog"][aria-label="Keyboard shortcuts"]');
  const composing = new KeyboardEvent("keydown", { key: "?", keyCode: 229, bubbles: true, cancelable: true });
  await act(() => { opener.dispatchEvent(composing); });
  expect(sheet()).toBeNull();
  expect(composing.defaultPrevented).toBe(false);
  expect(document.activeElement).toBe(opener);
  await key(opener, "?");
  const dialog = sheet();
  if (!dialog) throw new Error("Missing shortcuts dialog");
  await key(dialog, "Escape");
  expect(sheet()).toBeNull();
  expect(document.activeElement).toBe(opener);
});
