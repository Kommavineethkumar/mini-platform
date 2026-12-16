// @vitest-environment happy-dom
// The host's on-screen moments: the "On screen" tag on a card, the stage taking another card, and what people who are
// not the host hear and see when the card on screen changes.
import type { CollabStatus } from "@mini/sdk";
import { render } from "preact";
import { act } from "preact/test-utils";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { voteId } from "../src/model";
import { ON_SCREEN_SAID, Session, STAGE_EXIT_MS, STAGE_SWAP_MS } from "../src/Session";

const fx = vi.hoisted(() => ({
  room: undefined as unknown,
  snap: undefined as unknown as Record<string, unknown>,
  listeners: new Set<() => void>(),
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
      settings: {},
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
const amy = { id: "amy", name: "Amy" };
const nova = { id: "nova", name: "Nova" };
const me = { id: "me", name: "Rico", hue: null, me: true, host: false, hand: null, reaction: null, focus: null };
const idle = (): Record<string, unknown> => ({
  state: null, phase: "idle", people: [me], hands: [], bursts: [],
  me: { id: "me", name: "Rico", hand: false, host: false },
  hostHere: false, canStart: true, canControl: false, canTakeOver: false,
});
const hosting = (spotlight: string | null): Record<string, unknown> => ({
  ...idle(), phase: "live", canStart: false, canControl: true,
  state: { title: "Offsite ideas", kind: "brainstorm", host: { id: "me", name: "Rico" }, startedAt: 1, endedAt: null, timer: null, spotlight },
  me: { id: "me", name: "Rico", hand: false, host: true },
});

type Row = { id: string; value: unknown; pending?: boolean };
const cardRow = (id: string, text: string, lane = "ideas", at = 1): Row => ({ id, value: { t: "card", text, lane, by, at } });
const voteRow = (card: string, who = amy, at = 10): Row => ({ id: voteId(card, who.id), value: { t: "vote", card, by: who, at } });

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
});
afterEach(async () => {
  vi.useRealTimers();
  document.documentElement.removeAttribute("data-motion");
  await act(() => render(null, root));
  root.remove();
  for (const n of document.body.querySelectorAll("[role=menu]")) n.remove();
});

async function open(entries: Row[]) {
  const room = fakeRoom(entries);
  fx.room = room;
  await act(async () => { render(<Session opening={{ session: "x1", title: "Offsite ideas", kind: "brainstorm" }} onBack={() => {}} />, root); });
  await act(async () => { await Promise.resolve(); await Promise.resolve(); });
  return room;
}

const live = (snap: Record<string, unknown>) => act(() => { fx.snap = snap; for (const f of fx.listeners) f(); });
const card = (text: string) => [...root.querySelectorAll<HTMLElement>(".card")].find(c => c.querySelector(".card-text")?.textContent === text);
const lane = (title: string) => root.querySelector(`section.lane[aria-label="${title}"]`) as HTMLElement;
const named = (scope: ParentNode, name: string) => [...scope.querySelectorAll<HTMLElement>("button")]
  .find(b => (b.getAttribute("aria-label") ?? b.textContent ?? "").trim() === name);
const item = (name: string) => [...document.body.querySelectorAll<HTMLElement>('[role="menuitem"]')].find(i => i.textContent?.trim() === name);
const click = (el: Element | null | undefined) => act(() => { expect(el, "element to click").toBeTruthy(); (el as HTMLElement).click(); });

const guest = (spotlight: string | null): Record<string, unknown> => ({
  ...hosting(spotlight), canControl: false,
  state: { title: "Offsite ideas", kind: "brainstorm", host: { id: "amy", name: "Amy" }, startedAt: 1, endedAt: null, timer: null, spotlight },
  me: { id: "me", name: "Rico", hand: false, host: false },
});
const status = () => [...root.querySelectorAll('.sr-only[role="status"]')].map((s) => s.textContent ?? "").join("|");
const flush = () => act(async () => { await new Promise((r) => setTimeout(r, 0)); });

describe("the On screen tag on a card", () => {
  it("comes with an icon on the card put on screen, and fades out as a picture when another card replaces it", async () => {
    fx.snap = hosting("a");
    await open([cardRow("a", "Hack week"), cardRow("b", "Customer day")]);
    const tag = card("Hack week")?.querySelector(".on-screen");
    expect(tag?.textContent).toBe("On screen");
    expect(tag?.querySelector("svg")).not.toBeNull();
    vi.useFakeTimers();
    await live(hosting("b"));
    expect(card("Customer day")?.querySelector(".on-screen:not(.leaving)")?.textContent).toBe("On screen");
    const old = card("Hack week")?.querySelector(".on-screen");
    expect(old?.classList.contains("leaving")).toBe(true);
    expect(old?.getAttribute("aria-hidden")).toBe("true");
    await act(() => { vi.advanceTimersByTime(STAGE_EXIT_MS); });
    expect(card("Hack week")?.querySelector(".on-screen")).toBeNull();
  });

  it("goes at once when the card is taken off screen under reduced motion", async () => {
    document.documentElement.setAttribute("data-motion", "reduced");
    fx.snap = hosting("a");
    await open([cardRow("a", "Hack week")]);
    await live(hosting(null));
    expect(card("Hack week")?.querySelector(".on-screen")).toBeNull();
  });
});

describe("the stage taking another card", () => {
  it("fades the old text out under the new one in the same box, holding its height, then lets go", async () => {
    fx.snap = hosting("a");
    await open([cardRow("a", "Hack week"), cardRow("b", "Customer day")]);
    const stage = root.querySelector<HTMLElement>("section.stage");
    vi.useFakeTimers();
    await live(hosting("b"));
    expect(root.querySelector("section.stage")).toBe(stage);
    expect(stage?.classList.contains("swapping")).toBe(true);
    expect(stage?.querySelector(".stage-text")?.textContent).toBe("Customer day");
    const from = stage?.querySelector(".stage-text.from");
    expect(from?.textContent).toBe("Hack week");
    expect(from?.getAttribute("aria-hidden")).toBe("true");
    await act(() => { vi.advanceTimersByTime(STAGE_SWAP_MS); });
    expect(stage?.classList.contains("swapping")).toBe(false);
    expect(stage?.querySelector(".stage-text.from")).toBeNull();
    expect(stage?.style.minHeight).toBe("");
    // Then it eases to the new height and lets go of it.
    await act(() => { vi.advanceTimersByTime(STAGE_SWAP_MS); });
    expect(stage?.style.height).toBe("");
    expect(stage?.hasAttribute("data-settling")).toBe(false);
  });

  it("swaps at once under reduced motion", async () => {
    document.documentElement.setAttribute("data-motion", "reduced");
    fx.snap = hosting("a");
    await open([cardRow("a", "Hack week"), cardRow("b", "Customer day")]);
    await live(hosting("b"));
    expect(root.querySelector(".stage-text.from")).toBeNull();
    expect(root.querySelector("section.stage")?.classList.contains("swapping")).toBe(false);
  });
});

describe("for people who are not the host", () => {
  it("says once that the host put a card on screen, not for what was there on arrival, and keeps focus", async () => {
    fx.snap = guest("a");
    await open([cardRow("a", "Hack week"), cardRow("b", "Customer day")]);
    await flush();
    expect(status()).not.toContain(ON_SCREEN_SAID);
    const field = root.querySelector<HTMLElement>("textarea");
    field?.focus();
    await live(guest("b"));
    await flush();
    expect(status()).toContain(ON_SCREEN_SAID);
    expect(document.activeElement).toBe(field);
    // The same card again (a repaint of the live state) says nothing new.
    await act(() => { for (const f of fx.listeners) f(); });
    await flush();
    expect(status().split(ON_SCREEN_SAID)).toHaveLength(2);
  });

  it("is not said to the host, who put it there", async () => {
    fx.snap = hosting("a");
    await open([cardRow("a", "Hack week"), cardRow("b", "Customer day")]);
    await live(hosting("b"));
    await flush();
    expect(status()).not.toContain(ON_SCREEN_SAID);
  });

  it("brings the stage into sight on a narrow screen when it has scrolled away", async () => {
    const real = window.matchMedia;
    window.matchMedia = ((q: string) => ({ matches: !q.includes("motion"), media: q, addEventListener() {}, removeEventListener() {} })) as unknown as typeof window.matchMedia;
    const proto = Element.prototype as unknown as { scrollIntoView?: unknown; getBoundingClientRect: () => DOMRect };
    const had = proto.scrollIntoView;
    const scroll = vi.fn();
    proto.scrollIntoView = scroll;
    const rect = vi.spyOn(proto, "getBoundingClientRect").mockReturnValue({ top: -400, bottom: -200, height: 200, left: 0, right: 0, width: 0, x: 0, y: -400, toJSON() {} } as DOMRect);
    try {
      fx.snap = guest("a");
      await open([cardRow("a", "Hack week"), cardRow("b", "Customer day")]);
      await live(guest("b"));
      await flush();
      expect(scroll).toHaveBeenCalledWith({ block: "nearest", behavior: "smooth" });
    } finally {
      rect.mockRestore();
      proto.scrollIntoView = had;
      window.matchMedia = real;
    }
  });
});

describe("reduced motion in styles.css", () => {
  const css = readFileSync(resolve(__dirname, "../src/styles.css"), "utf8");
  it("stills the tag, the swap and the height ease in both the system's and Mini's own setting", () => {
    const sys = css.split("\n").filter((l) => l.startsWith("@media (prefers-reduced-motion: reduce)")).join("\n");
    const own = css.split("\n").filter((l) => l.startsWith(':root[data-motion="reduced"]')).join("\n");
    for (const block of [sys, own]) {
      expect(block).toContain(".creative-app .on-screen");
      expect(block).toContain(".creative-app .stage.swapping .stage-text:not(.from)");
      expect(block).toContain(".creative-app .stage[data-settling]");
      expect(block).toContain(".creative-app .stage-text.from");
      // The stage's slot opening and closing, and the undo notice's, are still too.
      expect(block).toContain(".creative-app .stage-slot");
      expect(block).toContain(".creative-app .stage-slot.closing");
      expect(block).toContain(".creative-undo-slot");
      expect(block).toContain(".creative-app .creative-focus .focus-swap.from { display: none; }");
    }
    expect(css).toContain(".creative-app .stage[data-settling] { transition: height var(--dur-enter) var(--ease); }");
  });
});
