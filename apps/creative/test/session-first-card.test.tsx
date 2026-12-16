// @vitest-environment happy-dom
// The empty board and the first card: suggestions fold away when the first card lands and ease back when the board is
// empty again; an empty lane says what belongs in it only once the board has other cards; a card added with Enter
// keeps the keyboard in the field and is brought into sight; under reduced motion nothing moves.
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import type { CollabStatus } from "@mini/sdk";
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { KINDS, LANES } from "../src/model";
import { Session } from "../src/Session";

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
type Entry = { id: string; value: unknown };
function fakeRoom() {
  const entries: Entry[] = [];
  const changes = new Set<(e: { status: CollabStatus }) => void>();
  const changed = () => { for (const cb of changes) cb({ status: "live" }); };
  return {
    scope: { kind: "personal", key: "k", label: { workspace: "k" }, self: by },
    status: "live" as CollabStatus, readOnly: false,
    capabilities: { canArrange: true, canRead: true },
    entries: () => [...entries], arrangement: () => ({}), presence: () => [], setPresence: vi.fn(), arrange: async () => {},
    subscribe(event: string, cb: (e: { status: CollabStatus }) => void) {
      if (event === "change") changes.add(cb);
      return () => { changes.delete(cb); };
    },
    get: (id: string) => entries.find((e) => e.id === id), close: vi.fn(),
    patch: vi.fn(async () => {}), batch: vi.fn(async () => {}),
    update: vi.fn(async (id: string, value: unknown) => { entries.push({ id, value }); changed(); }),
    clear() { entries.length = 0; changed(); },
  };
}

let root: HTMLDivElement;
let scrolled: { el: Element; opts: unknown }[];
beforeEach(() => {
  root = document.body.appendChild(document.createElement("div"));
  scrolled = [];
  Element.prototype.scrollIntoView = function (this: Element, opts?: unknown) { scrolled.push({ el: this, opts }); };
});
afterEach(async () => {
  await act(() => render(null, root));
  root.remove();
  document.documentElement.removeAttribute("data-motion-off");
});

async function open(readOnly = false) {
  const room = fakeRoom();
  room.readOnly = readOnly;
  fx.room = room;
  await act(async () => { render(<Session opening={{ session: "x1", title: "Offsite ideas", kind: "brainstorm" }} onBack={() => {}} />, root); });
  await act(async () => { await Promise.resolve(); await Promise.resolve(); });
  return room;
}
const lane = (title: string) => root.querySelector(`section.lane[aria-label="${title}"]`) as HTMLElement;
const field = () => lane("Ideas").querySelector<HTMLTextAreaElement>(".lane-add textarea") as HTMLTextAreaElement;
const typeAndEnter = async (text: string) => {
  const f = field();
  f.focus();
  await act(() => { f.value = text; f.dispatchEvent(new Event("input", { bubbles: true })); });
  await act(() => { f.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true })); });
  await act(async () => { await Promise.resolve(); });
};

it("folds the suggestions away when the first card lands, and brings them back on an empty board", async () => {
  const room = await open();
  expect(lane("Ideas").querySelector(".lane-starters")).not.toBeNull();
  expect(lane("Ideas").querySelector(".lane-hint")).toBeNull();

  await typeAndEnter("Hack week");
  const ideas = lane("Ideas");
  expect(ideas.querySelector(".lane-starters")).toBeNull();
  // The suggestions stay a moment as a picture that cannot be pressed, then go when their fade ends.
  const fold = ideas.querySelector<HTMLElement>(".lane-starters-fold");
  expect(fold?.getAttribute("aria-hidden")).toBe("true");
  expect(fold?.querySelector("button")).toBeNull();
  expect(fold?.textContent).toContain("What if we…?");
  // The first card comes in with the usual card entrance.
  expect(ideas.querySelector(".card .card-text")?.textContent).toBe("Hack week");
  await act(() => { fold?.dispatchEvent(new Event("animationend", { bubbles: true })); });
  expect(ideas.querySelector(".lane-starters-fold")).toBeNull();

  await act(() => { room.clear(); });
  expect(lane("Ideas").querySelectorAll(".lane-starters .starter")).toHaveLength(2);
});

it("says what belongs in an empty lane only once the board has cards elsewhere", async () => {
  await open();
  for (const t of ["Ideas", "Shortlist", "Decided"]) expect(lane(t).querySelector(".lane-hint")).toBeNull();
  await typeAndEnter("Hack week");
  expect(lane("Ideas").querySelector(".lane-hint")).toBeNull();
  expect(lane("Shortlist").querySelector(".lane-hint")?.textContent).toBe("The ideas worth keeping.");
  expect(lane("Decided").querySelector(".lane-hint")?.textContent).toBe("What the group agreed on.");
});

it("says what belongs in an empty lane on a board the person can only read", async () => {
  await open(true);
  expect(lane("Ideas").querySelector(".lane-starters")).toBeNull();
  expect(lane("Shortlist").querySelector(".lane-empty")?.textContent).toBe("Nothing here yet. The ideas worth keeping.");
});

it("keeps every lane line short, plain and calm", () => {
  for (const k of KINDS) for (const l of LANES[k]) {
    expect(l.hint.split(/\s+/).length).toBeLessThanOrEqual(8);
    expect(l.hint).not.toContain("!");
  }
});

it("keeps the keyboard in the add field after Enter and brings the new card into sight", async () => {
  await open();
  await typeAndEnter("Hack week");
  await typeAndEnter("Customer day");
  expect(document.activeElement).toBe(field());
  const last = scrolled.at(-1);
  expect((last?.el as HTMLElement | undefined)?.querySelector(".card-text")?.textContent).toBe("Customer day");
  expect(last?.opts).toEqual({ block: "nearest", behavior: "smooth" });
});

it("moves nothing under reduced motion: no fold, and the new card is shown at once", async () => {
  document.documentElement.setAttribute("data-motion-off", "");
  await open();
  await typeAndEnter("Hack week");
  expect(lane("Ideas").querySelector(".lane-starters-fold")).toBeNull();
  expect(scrolled.at(-1)?.opts).toEqual({ block: "nearest", behavior: "auto" });

  const css = readFileSync(resolve(__dirname, "../src/styles.css"), "utf8");
  const media = css.split("\n").filter((l) => l.startsWith("@media (prefers-reduced-motion: reduce)")).join("\n");
  const own = css.split("\n").filter((l) => l.startsWith(':root[data-motion="reduced"]')).join("\n");
  for (const sel of [".creative-app .lane-hint", ".creative-app .lane > .lane-starters-fold"]) {
    expect(media).toContain(sel);
    expect(own).toContain(sel);
  }
  expect(own).toContain(':root[data-motion="reduced"] .creative-app .lane > .lane-starters-fold { transition: none; animation: none; }');
});
