// @vitest-environment happy-dom
// Empty places in Creative (EmptyPicture.tsx): an empty lane draws a small pile of blank cards with the lane's own glyph,
// which fills in as the person types and leaves when the first card lands; someone who can only read sees it still, with
// no plus; the recap with no votes says how to vote to someone who can; nothing in the picture moves under reduced motion.
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import type { CollabStatus } from "@mini/sdk";
import { ICONS } from "@mini/kit";
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { KINDS, LANES } from "../src/model";
import { Session } from "../src/Session";
import { fillOf, LANE_GLYPH } from "../src/EmptyPicture";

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
const pic = (title: string) => lane(title).querySelector<HTMLElement>(".lane-pic");
const fieldOf = (title: string) => lane(title).querySelector<HTMLTextAreaElement>(".lane-add textarea") as HTMLTextAreaElement;
const type = async (title: string, text: string) => {
  const f = fieldOf(title);
  f.focus();
  await act(() => { f.value = text; f.dispatchEvent(new Event("input", { bubbles: true })); });
};
const enter = async (title: string) => {
  await act(() => { fieldOf(title).dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true })); });
  await act(async () => { await Promise.resolve(); });
};

it("fills the top card's lines as the words grow, and never past full", () => {
  expect(fillOf(0)).toBe(0);
  expect(fillOf(-3)).toBe(0);
  expect(fillOf(Number.NaN)).toBe(0);
  expect(fillOf(10)).toBe(0.25);
  expect(fillOf(20)).toBe(0.5);
  expect(fillOf(400)).toBe(1);
});

it("gives every lane of every kind a glyph the kit can draw", () => {
  for (const k of KINDS) for (const l of LANES[k]) {
    const glyph = LANE_GLYPH[l.id];
    expect(glyph, l.id).toBeDefined();
    expect(ICONS[glyph as keyof typeof ICONS], `${l.id}: ${glyph}`).toBeDefined();
  }
});

it("draws an empty lane's space as a pile of blank cards with the lane's glyph and a plus, and no words", async () => {
  await open();
  const p = lane("Shortlist").querySelector<HTMLElement>(".lane-well > .lane-pic");
  expect(p).not.toBeNull();
  expect(p?.dataset.lanePic).toBe("shortlist");
  expect(p?.getAttribute("aria-hidden")).toBe("true");
  expect(p?.textContent?.trim()).toBe("");
  expect(p?.querySelectorAll(".lane-pic-card")).toHaveLength(3);
  expect(p?.querySelector(".lane-pic-glyph svg")).not.toBeNull();
  expect(p?.querySelector(".lane-pic-plus")).not.toBeNull();
  // A lane with suggested first cards shows those instead.
  expect(pic("Ideas")).toBeNull();
});

it("fills the pile's top card as the person types, and lets go when the field is cleared", async () => {
  await open();
  expect(pic("Shortlist")?.hasAttribute("data-typing")).toBe(false);
  await type("Shortlist", "Pilot in March");
  expect(pic("Shortlist")?.hasAttribute("data-typing")).toBe(true);
  expect(pic("Shortlist")?.style.getPropertyValue("--pic-fill")).toBe(String(fillOf("Pilot in March".length)));
  await type("Shortlist", "   ");
  expect(pic("Shortlist")?.hasAttribute("data-typing")).toBe(false);
  expect(pic("Shortlist")?.style.getPropertyValue("--pic-fill")).toBe("0");
});

it("takes the pile away when the lane's first card lands", async () => {
  await open();
  await type("Shortlist", "Pilot in March");
  await enter("Shortlist");
  expect(pic("Shortlist")).toBeNull();
  expect(lane("Shortlist").querySelector(".card .card-text")?.textContent).toBe("Pilot in March");
  // Lanes still empty keep theirs.
  expect(pic("Decided")).not.toBeNull();
});

it("shows someone who can only read the same pile, still, with no plus, above the lane's own words", async () => {
  await open(true);
  const empty = lane("Shortlist").querySelector<HTMLElement>(".lane-empty");
  const p = empty?.querySelector<HTMLElement>(":scope > .lane-pic");
  expect(p?.hasAttribute("data-readonly")).toBe(true);
  expect(p?.querySelector(".lane-pic-plus")).toBeNull();
  expect(empty?.textContent).toBe("Nothing here yet. The ideas worth keeping.");
});

it("tells someone who can vote how, while the recap has no votes", async () => {
  await open();
  await type("Shortlist", "Pilot in March");
  await enter("Shortlist");
  const recap = () => root.querySelector<HTMLElement>('section.recap[aria-label="Recap"]');
  await act(() => { recap()?.querySelector<HTMLButtonElement>(".recap-toggle")?.click(); });
  const nudge = recap()?.querySelector<HTMLElement>(".recap-nudge");
  expect(recap()?.textContent).toContain("No votes yet.");
  expect(nudge?.textContent).toBe("No votes yet. Press Vote on the cards you like most.");
  expect(nudge?.querySelector(".recap-nudge-vote")?.getAttribute("aria-hidden")).toBe("true");
  expect(nudge?.textContent).not.toContain("!");
});

it("moves only transform and opacity, and nothing under reduced motion", () => {
  const css = readFileSync(resolve(__dirname, "../src/EmptyPicture.css"), "utf8");
  for (const [, value = ""] of css.matchAll(/transition:\s*([^;]+);/g)) {
    if (value.trim() === "none") continue;
    for (const part of value.split(",")) expect(["translate", "rotate", "scale", "opacity", "transform"]).toContain(part.trim().split(/\s+/)[0]);
  }
  const start = css.indexOf("@media (prefers-reduced-motion: reduce)");
  const media = css.slice(start, css.indexOf("\n}", start));
  const own = css.split("\n").filter((l) => l.startsWith(':root[data-motion="reduced"]')).join("\n");
  for (const sel of [".creative-app .lane-pic .lane-pic-card", ".creative-app .lane-pic .lane-pic-plus", ".creative-app .lane-pic .lane-pic-line::after"]) {
    expect(media).toContain(sel);
    expect(own).toContain(sel);
  }
  expect(own).toContain("{ transition: none; animation: none; }");
});
