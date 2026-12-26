// @vitest-environment happy-dom
// The participant's journey (someone sent a link, not the host): a session that has not started, a board they can only
// look at, the host putting a card on screen while they write, and the host ending the session under them.
import type { CollabStatus } from "@mini/sdk";
import { render } from "preact";
import { act } from "preact/test-utils";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { OFF_SCREEN_TEXT, ON_SCREEN_SAID, Session } from "../src/Session";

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

function fakeRoom(entries: Row[], readOnly = false) {
  type Listener = (e: { status: CollabStatus }) => void;
  const watch = new Set<Listener>();
  const presenceWatch = new Set<Listener>();
  let peers: Array<{ id: string; name: string; role: "member"; hue: number }> = [];
  const status: CollabStatus = "live";
  return {
    scope: { kind: "personal", key: "k", label: { workspace: "k" }, self: by },
    status, readOnly,
    capabilities: { canArrange: true, canRead: true },
    entries: () => [...entries], arrangement: () => ({}), presence: () => [...peers],
    setPresence: vi.fn(), arrange: async () => {},
    subscribe(event: string, cb: Listener) {
      if (event === "presence") { presenceWatch.add(cb); return () => { presenceWatch.delete(cb); }; }
      if (event !== "change") return () => {};
      watch.add(cb);
      return () => { watch.delete(cb); };
    },
    change: () => { for (const cb of watch) cb({ status }); },
    showPeers: (next: typeof peers) => { peers = next; for (const cb of presenceWatch) cb({ status }); },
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

let seq = 0;
async function open(entries: Row[], readOnly = false) {
  const room = fakeRoom(entries, readOnly);
  fx.room = room;
  // A new session each time: the recap opens itself once per session.
  const session = `g${++seq}`;
  await act(async () => { render(<Session opening={{ session, title: "Offsite ideas", kind: "brainstorm" }} onBack={() => {}} />, root); });
  await act(async () => { await Promise.resolve(); await Promise.resolve(); });
  return room;
}

const live = (snap: Record<string, unknown>) => act(() => { fx.snap = snap; for (const f of fx.listeners) f(); });
const click = (el: Element | null | undefined) => act(() => { expect(el, "element to click").toBeTruthy(); (el as HTMLElement).click(); });

const guest = (spotlight: string | null): Record<string, unknown> => ({
  ...hosting(spotlight), canControl: false,
  state: { title: "Offsite ideas", kind: "brainstorm", host: { id: "amy", name: "Amy" }, startedAt: 1, endedAt: null, timer: null, spotlight },
  me: { id: "me", name: "Rico", hand: false, host: false },
});
const status = () => [...root.querySelectorAll('.sr-only[role="status"]')].map((s) => s.textContent ?? "").join("|");
const flush = () => act(async () => { await new Promise((r) => setTimeout(r, 0)); });

const ended = (): Record<string, unknown> => ({
  ...guest(null), phase: "ended", canStart: false,
  state: { title: "Offsite ideas", kind: "brainstorm", host: { id: "amy", name: "Amy" }, startedAt: 1, endedAt: 2, timer: null, spotlight: null },
});
const waiting = (): Record<string, unknown> => ({ ...idle(), canStart: false });
const narrowScreen = () => {
  const real = window.matchMedia;
  window.matchMedia = ((q: string) => ({ matches: !q.includes("motion"), media: q, addEventListener() {}, removeEventListener() {} })) as unknown as typeof window.matchMedia;
  return () => { window.matchMedia = real; };
};
/** Every element drawn below the fold, and every scroll into view caught. */
function belowTheFold() {
  const proto = Element.prototype as unknown as { scrollIntoView?: unknown; getBoundingClientRect: () => DOMRect };
  const had = proto.scrollIntoView;
  const scrolled: Element[] = [];
  proto.scrollIntoView = function (this: Element) { scrolled.push(this); };
  const rect = vi.spyOn(proto, "getBoundingClientRect").mockReturnValue({ top: 2000, bottom: 2400, height: 400, left: 0, right: 0, width: 0, x: 0, y: 2000, toJSON() {} } as DOMRect);
  return { scrolled, restore: () => { rect.mockRestore(); proto.scrollIntoView = had; } };
}
const cards = [cardRow("a", "Hack week"), cardRow("b", "Customer day")];

describe("a session that has not started yet", () => {
  it("tells someone who cannot start it that the host does, and that they can add cards meanwhile", async () => {
    fx.snap = waiting();
    await open([]);
    const start = root.querySelector("section.start");
    expect(start?.textContent).toContain("This session has not started.");
    expect(start?.textContent).toContain("The host starts it. You can add cards while you wait.");
    expect(start?.querySelector("button")).toBeNull();
  });

  it("does not offer adding cards to someone who can only look", async () => {
    fx.snap = waiting();
    await open([], true);
    const words = root.querySelector("section.start .muted")?.textContent;
    expect(words).toBe("The host starts it.");
  });
});

describe("someone who can only look", () => {
  it("is told so in words beside the board's kind, and nobody else is", async () => {
    fx.snap = guest(null);
    await open(cards, true);
    expect(root.querySelector(".heading .view-only")?.textContent).toBe(" · View only");
    await act(() => render(null, root));
    await open(cards);
    expect(root.querySelector(".heading .view-only")).toBeNull();
  });
});

describe("the host putting a card on screen while the person writes", () => {
  it("leaves a card being written in sight on a narrow screen, and still says what happened", async () => {
    const wide = narrowScreen();
    const fold = belowTheFold();
    try {
      fx.snap = guest(null);
      await open(cards);
      const field = root.querySelector<HTMLTextAreaElement>(".lane-add textarea");
      if (!field) throw new Error("Missing lane add textarea");
      field.focus();
      await act(() => { field.value = "Half a thought"; field.dispatchEvent(new Event("input", { bubbles: true })); });
      await live(guest("b"));
      await flush();
      expect(status()).toContain(ON_SCREEN_SAID);
      expect(fold.scrolled.filter((el) => el.matches("section.stage"))).toHaveLength(0);
      expect(document.activeElement).toBe(field);
    } finally {
      fold.restore();
      wide();
    }
  });
});

describe("the host ending the session under the person", () => {
  it("closes Full view without saying the host took the card off screen, and the keyboard goes to the recap", async () => {
    fx.snap = guest("a");
    await open(cards);
    await click(root.querySelector(".stage-full"));
    expect(root.querySelector(".creative-focus")).not.toBeNull();
    (root.querySelector(".creative-focus button") as HTMLElement | null)?.focus();
    await live(ended());
    await flush();
    expect(root.querySelector(".creative-focus")).toBeNull();
    expect(root.textContent).not.toContain(OFF_SCREEN_TEXT);
    expect(document.activeElement?.classList.contains("recap-toggle")).toBe(true);
  });

  it("still says it when the host only takes the card off screen", async () => {
    fx.snap = guest("a");
    await open(cards);
    await click(root.querySelector(".stage-full"));
    await live(guest(null));
    await flush();
    expect(root.textContent).toContain(OFF_SCREEN_TEXT);
  });

  it("brings the recap that opened for the end into sight when it is below the fold", async () => {
    document.documentElement.setAttribute("data-motion", "reduced");
    const fold = belowTheFold();
    try {
      fx.snap = guest(null);
      await open(cards);
      await live(ended());
      await flush();
      expect(root.querySelector(".recap-toggle")?.getAttribute("aria-expanded")).toBe("true");
      expect(fold.scrolled.some((el) => el.matches("section.recap"))).toBe(true);
    } finally {
      fold.restore();
    }
  });

  it("does not move the page away from a card being written", async () => {
    document.documentElement.setAttribute("data-motion", "reduced");
    const fold = belowTheFold();
    try {
      fx.snap = guest(null);
      await open(cards);
      const field = root.querySelector<HTMLTextAreaElement>(".lane-add textarea");
      if (!field) throw new Error("Missing lane add textarea");
      field.focus();
      await act(() => { field.value = "Half a thought"; field.dispatchEvent(new Event("input", { bubbles: true })); });
      await live(ended());
      await flush();
      expect(root.querySelector(".recap-toggle")?.getAttribute("aria-expanded")).toBe("true");
      expect(fold.scrolled.some((el) => el.matches("section.recap"))).toBe(false);
      expect(document.activeElement).toBe(field);
    } finally {
      fold.restore();
    }
  });
});

describe("the live bar on a narrow screen in styles.css", () => {
  const css = readFileSync(resolve(__dirname, "../src/styles.css"), "utf8");
  it("keeps Raise hand and React in place: hands, the countdown and reactions come after them on their line", () => {
    const narrow = css.slice(css.indexOf("@media (max-width: 760px)"));
    const block = narrow.slice(0, narrow.indexOf("\n}\n"));
    expect(block).toContain(".creative-app .live-bar-what { flex-basis: 100%; }");
    expect(block).toContain(".creative-app .live-bar > :is(.live-timer, .live-hands, .live-bursts) { order: 1; }");
    expect(block).toContain(".creative-app .live-bar > .live-bursts { flex: 1 1 0; min-width: 0; flex-wrap: nowrap; overflow: hidden; }");
  });
});

describe("raised hands, said where they are needed and no more", () => {
  const amyUp = { id: "amy", name: "Amy", hue: null, me: false, host: false, hand: 5, reaction: null, focus: null };
  const withHand = (snap: Record<string, unknown>, hands: Record<string, unknown>[]): Record<string, unknown> => ({
    ...snap, hands, people: [...(snap.people as unknown[]).filter((p) => !hands.some((h) => h.id === (p as { id: string }).id)), ...hands],
  });

  it("lets the host notice a hand: the bar's count, the person in People and one spoken line, not a header pill too", async () => {
    fx.snap = hosting(null);
    await open(cards);
    await live(withHand(hosting(null), [amyUp]));
    await flush();
    expect(root.querySelector(".bar")!.textContent).not.toMatch(/hands? up/i);
    expect(root.querySelector(".live-bar .live-hands")?.getAttribute("aria-label")).toBe("Amy has a hand up. Show people");
    await click(root.querySelector(".live-bar .live-hands"));
    expect([...root.querySelectorAll(".people li")].some((li) => li.textContent?.includes("Amy") && li.textContent.includes("Hand up"))).toBe(true);
    expect(status()).toContain("Amy raised a hand");
  });

  it("shows the person who raised it that it is up, and the count still takes the keyboard to People", async () => {
    const mine = { ...me, hand: 5 };
    const up = { ...withHand(guest(null), [mine]), me: { id: "me", name: "Rico", hand: true, host: false } };
    fx.snap = up;
    await open(cards);
    expect(root.querySelector(".bar")!.textContent).not.toMatch(/hands? up/i);
    expect(root.querySelector(".live-bar .live-hand")?.getAttribute("aria-pressed")).toBe("true");
    await click(root.querySelector(".live-bar .live-hands"));
    await flush();
    expect(document.activeElement?.matches("aside.people")).toBe(true);
  });
});

describe("the board making room in styles.css", () => {
  const css = readFileSync(resolve(__dirname, "../src/styles.css"), "utf8");
  it("eases the lanes narrower as the people column opens on a wide window, still under reduced motion", () => {
    const wide = css.slice(css.indexOf("@media not all and (max-width: 760px)"));
    const block = wide.slice(0, wide.indexOf("\n}\n"));
    expect(block).toContain("grid-template-columns: minmax(0, 1fr) 0px;");
    expect(block).toContain("transition: grid-template-columns var(--dur-slow) var(--ease), padding-top var(--dur-enter) var(--ease) var(--dur-base);");
    expect(block).toContain(".creative-app .work.with-people { grid-template-columns: minmax(0, 1fr) calc(288px + var(--sp-3)); }");
    expect(css).toContain("@media (prefers-reduced-motion: reduce) { .creative-app .work { transition: none; } }");
    expect(css).toContain(':root[data-motion="reduced"] .creative-app .work { transition: none; }');
  });

  it("opens a band above the lanes and their tabs at every width while Reconnecting shows, so it covers no name", () => {
    // At the start of a line: in no width's block of its own.
    expect(css).toContain("\n.creative-app .work:has(> .creative-reconnect[data-shown]) { padding-top: calc(var(--sp-3) + var(--fs-sm) * 2);");
    expect(css).toContain(":root[data-motion=\"reduced\"] .creative-app .work, :root[data-motion=\"reduced\"] .creative-app .work:has(> .creative-reconnect[data-shown]) { transition: none; }");
  });
});

it.each(["still here", "teammate left", "focus moved away"] as const)("gives the Creative roster a keyboard return: %s", async state => {
  const room = await open([cardRow("card-1", "Fixture agenda")]);
  const peers = ["Asha", "Ben", "Cleo", "Dev", "Eli"].map((name, hue) =>
    ({ id: name.toLowerCase(), name, role: "member" as const, hue }));
  await act(() => room.showPeers(peers));
  const overflow = root.querySelector<HTMLButtonElement>(".presence-more");
  const more = root.querySelector<HTMLButtonElement>('.bar button[aria-label="More"]');
  if (!overflow || !more) throw new Error("Missing Creative people or session controls");
  overflow.focus();
  await click(overflow);
  const roster = root.querySelector<HTMLElement>('aside[aria-label="People"]');
  if (!roster) throw new Error("Missing Creative roster");
  await vi.waitFor(() => expect(document.activeElement).toBe(roster));

  if (state === "teammate left") {
    await act(() => room.showPeers(peers.slice(0, 4)));
    expect(overflow.isConnected).toBe(false);
    expect(document.activeElement).toBe(roster);
  }
  if (state === "focus moved away") more.focus();
  const escapeKey = new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true });
  await act(() => { roster.dispatchEvent(escapeKey); });
  expect(escapeKey.defaultPrevented).toBe(state !== "focus moved away");
  expect(document.activeElement).toBe(state === "still here" ? overflow : more);
  expect(roster.isConnected).toBe(true);
  expect(room.patch).not.toHaveBeenCalled();
  expect(room.batch).not.toHaveBeenCalled();
  expect(room.update).not.toHaveBeenCalled();
});
