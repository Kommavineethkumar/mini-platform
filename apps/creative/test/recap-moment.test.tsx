// @vitest-environment happy-dom
// The result moment: the recap opens itself once when the session ends, its rows come in one after another and its
// vote counts count up on screen only, all still under reduced motion.
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { voteId, type Entry, type Item } from "../src/model";

const fx = vi.hoisted(() => ({
  room: undefined as unknown,
  snap: undefined as unknown as Record<string, unknown>,
  listeners: new Set<() => void>(),
}));

vi.mock("@mini/sdk", async (original) => {
  const sdk = await original<typeof import("@mini/sdk")>();
  return {
    ...sdk,
    mini: {
      collab: { scope: () => ({ kind: "personal", key: "k", label: { workspace: "k" } }), onScope: () => () => {}, room: async () => fx.room },
      settings: {}, on: () => () => {}, ui: { setTitle: () => {} },
    },
    liveSession: () => ({
      snapshot: () => fx.snap,
      subscribe: (f: () => void) => { fx.listeners.add(f); return () => { fx.listeners.delete(f); }; },
      close() {}, lookAt: vi.fn(), spotlight: vi.fn(async () => ({ ok: true })), start: vi.fn(async () => ({ ok: true })),
    }),
  };
});
const { RECAP_STAGGER_ROWS, recapShownKey, Session } = await import("../src/Session");

const rico = { id: "u1", name: "Rico" };
const T0 = 1_700_000_000_000;
const card = (id: string, lane = "ideas"): Entry<Item> => ({ id, value: { t: "card", text: `Card ${id}`, lane, by: rico, at: T0 } });
const vote = (c: string, who: string): Entry<Item> => ({ id: voteId(c, who), value: { t: "vote", card: c, by: { id: who, name: who }, at: T0 } });
const me = { id: "u1", name: "Rico", hue: null, me: true, host: false, hand: null, reaction: null, focus: null };
const snap = (phase: "idle" | "live" | "ended"): Record<string, unknown> => ({
  state: phase === "live" ? { title: "Offsite ideas", kind: "brainstorm", host: rico, startedAt: 1, endedAt: null, timer: null, spotlight: null } : null,
  phase, people: [me], hands: [], bursts: [], me: { id: "u1", name: "Rico", hand: false, host: false },
  hostHere: false, canStart: false, canControl: false, canTakeOver: false,
});

function fakeRoom(entries: Entry<Item>[]) {
  return {
    scope: { kind: "personal", key: "k", label: { workspace: "k" }, self: rico },
    status: "live", readOnly: false, capabilities: { canArrange: true, canRead: true },
    entries: () => [...entries], arrangement: () => ({}), presence: () => [], setPresence: vi.fn(), arrange: async () => {},
    subscribe: () => () => {}, get: (id: string) => entries.find((e) => e.id === id), close: vi.fn(),
    patch: vi.fn(async () => {}), batch: vi.fn(async () => {}), update: vi.fn(async () => {}),
  };
}

let root: HTMLDivElement;
beforeEach(() => {
  root = document.body.appendChild(document.createElement("div"));
  fx.snap = snap("live");
  fx.listeners.clear();
});
afterEach(async () => {
  await act(() => render(null, root));
  root.remove();
});

const entries = (): Entry<Item>[] => [card("a"), card("b"), card("c", "shortlist"), vote("a", "x"), vote("a", "y"), vote("b", "x")];
async function open(session: string) {
  fx.room = fakeRoom(entries());
  await act(async () => { render(<Session opening={{ session, title: "Offsite ideas", kind: "brainstorm" }} onBack={() => {}} />, root); });
  await act(async () => { await Promise.resolve(); await Promise.resolve(); });
}
const setPhase = (phase: "idle" | "live" | "ended") => act(() => { fx.snap = snap(phase); for (const f of fx.listeners) f(); });
const toggle = () => root.querySelector<HTMLButtonElement>("section.recap .recap-toggle");

describe("when the session ends", () => {
  it("opens the recap once for this person, remembered for the session, and brings an idle keyboard to it", async () => {
    await open("end-1");
    expect(toggle()?.getAttribute("aria-expanded")).toBe("false");
    (document.activeElement as HTMLElement | null)?.blur?.();
    await setPhase("ended");
    expect(toggle()?.getAttribute("aria-expanded")).toBe("true");
    expect(document.activeElement).toBe(toggle());
    expect(sessionStorage.getItem(recapShownKey("end-1"))).toBe("1");

    // Folded again by the person, it stays folded: another end, or coming back, does not reopen it.
    await act(() => { toggle()?.click(); });
    await setPhase("live");
    await setPhase("ended");
    expect(toggle()?.getAttribute("aria-expanded")).toBe("false");
    await act(() => render(null, root));
    await open("end-1");
    expect(toggle()?.getAttribute("aria-expanded")).toBe("false");
  });

  it("does not take the keyboard from someone typing a card", async () => {
    await open("end-2");
    const field = root.querySelector<HTMLTextAreaElement>(".lane-add textarea");
    expect(field).toBeTruthy();
    field?.focus();
    await setPhase("ended");
    expect(toggle()?.getAttribute("aria-expanded")).toBe("true");
    expect(document.activeElement).toBe(field);
  });

  it("stays folded while the session runs", async () => {
    await open("end-3");
    await setPhase("idle");
    expect(toggle()?.getAttribute("aria-expanded")).toBe("false");
    expect(sessionStorage.getItem(recapShownKey("end-3"))).toBeNull();
  });
});

describe("the recap rows and counts", () => {
  it("staggers at most six rows and keeps each final count as the text from the first frame", async () => {
    await open("rows");
    await act(() => { toggle()?.click(); });
    // The top cards come first, then each lane's group.
    const rows = [...root.querySelectorAll<HTMLElement>(".recap-top li, .recap-group")];
    expect(rows).toHaveLength(5);
    expect(rows.map((r) => r.style.getPropertyValue("--i"))).toEqual(["0", "1", "2", "3", "4"]);
    expect(RECAP_STAGGER_ROWS).toBe(6);
    const counts = [...root.querySelectorAll<HTMLElement>(".recap-top .recap-n")];
    expect(counts.map((n) => n.textContent)).toEqual(["2", "1"]);
    expect(counts.map((n) => n.style.getPropertyValue("--recap-to"))).toEqual(["2", "1"]);
    expect(root.querySelector(".recap-foot")?.textContent).toContain("3 votes in all");
  });

  it("is still under reduced motion, in both switches", () => {
    const css = readFileSync(resolve(__dirname, "../src/styles.css"), "utf8");
    const media = css.split("\n").filter((l) => l.startsWith("@media (prefers-reduced-motion: reduce)")).join("\n");
    const forced = css.split("\n").filter((l) => l.startsWith(':root[data-motion="reduced"]')).join("\n");
    for (const block of [media, forced]) {
      expect(block).toMatch(/\.recap-top li[^{]*\{ transition: none; animation: none; \}/);
      expect(block).toMatch(/\.recap-n > span \{ transition: none; animation: none; \}/);
      expect(block).toMatch(/\.recap-n::after \{ display: none; transition: none; animation: none; \}/);
      expect(block).toContain(".creative-app .recap-body");
    }
    // The count-up is drawn with alt text "", so it is never read out.
    expect(css).toContain('content: counter(recap-n) / "";');
  });
});
