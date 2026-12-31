// @vitest-environment happy-dom
// Wrap-up (Labs): it opens once over the board when the session ends while the lab is on, never with it off or over a
// card being written; the recap's Wrap-up opens it again; hidden votes stay hidden until whoever runs it shows them.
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
  settings: {} as Record<string, unknown>,
}));

vi.mock("@mini/sdk", async (original) => {
  const sdk = await original<typeof import("@mini/sdk")>();
  return {
    ...sdk,
    mini: {
      collab: { scope: () => ({ kind: "personal", key: "k", label: { workspace: "k" } }), onScope: () => () => {}, room: async () => fx.room },
      get settings() { return fx.settings; }, on: () => () => {}, ui: { setTitle: () => {} },
    },
    liveSession: () => ({
      snapshot: () => fx.snap,
      subscribe: (f: () => void) => { fx.listeners.add(f); return () => { fx.listeners.delete(f); }; },
      close() {}, lookAt: vi.fn(), spotlight: vi.fn(async () => ({ ok: true })), start: vi.fn(async () => ({ ok: true })),
    }),
  };
});
const { Session } = await import("../src/Session");
const { WRAP_UP_TITLE } = await import("../src/WrapUpDialog");
const { wrapUpShownKey } = await import("../src/wrapUp");

const rico = { id: "u1", name: "Rico" }, ana = { id: "u2", name: "Ana" };
const T0 = 1_700_000_000_000;
const card = (id: string, lane: string, by = rico, at = 0): Entry<Item> => ({ id, value: { t: "card", text: `Card ${id}`, lane, by, at: T0 + at } });
const vote = (c: string, who: string): Entry<Item> => ({ id: voteId(c, who), value: { t: "vote", card: c, by: { id: who, name: who }, at: T0 + 500 } });
const rules = (hidden: boolean): Entry<Item> => ({ id: "rules", value: { t: "rules", votes: 0, hidden, by: rico, at: T0 } as Item });
const me = { id: "u1", name: "Rico", hue: null, me: true, host: true, hand: null, reaction: null, focus: null };
const state = (endedAt: number | null) => ({ v: 1, title: "Offsite ideas", kind: "brainstorm", host: rico, startedAt: T0 - 60_000, endedAt, timer: null, spotlight: null });
const snap = (phase: "live" | "ended"): Record<string, unknown> => ({
  state: state(phase === "ended" ? T0 + 46 * 60_000 : null),
  phase, people: [me], hands: [], bursts: [], me: { id: "u1", name: "Rico", hand: false, host: true },
  hostHere: true, canStart: false, canControl: phase === "live", canTakeOver: false,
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
  fx.settings = { labsWrapUp: true };
});
afterEach(async () => {
  await act(() => render(null, root));
  root.remove();
});

const board = (hidden = false): Entry<Item>[] => [
  card("a", "ideas"), card("b", "ideas", ana, 1000), card("c", "decided", ana, 2000), vote("a", "x"), vote("a", "y"), vote("b", "x"),
  ...(hidden ? [rules(true)] : []),
];
async function open(session: string, entries = board()) {
  fx.room = fakeRoom(entries);
  await act(async () => { render(<Session opening={{ session, title: "Offsite ideas", kind: "brainstorm" }} onBack={() => {}} />, root); });
  await act(async () => { await Promise.resolve(); await Promise.resolve(); });
}
const setPhase = (phase: "live" | "ended") => act(() => { fx.snap = snap(phase); for (const f of fx.listeners) f(); });
const must = <T,>(x: T | null | undefined): T => { if (x == null) throw new Error("missing"); return x; };
const dialog = () => [...root.querySelectorAll<HTMLElement>(".mini-dialog.wrapup")][0] ?? null;
const byText = (el: ParentNode, text: string) => [...el.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent?.trim() === text);

describe("when the session ends", () => {
  it("opens the wrap-up once, with the top cards, the credits and what happens next", async () => {
    await open("wu-1");
    expect(dialog()).toBeNull();
    (document.activeElement as HTMLElement | null)?.blur?.();
    await setPhase("ended");
    const d = must(dialog());
    expect(d.textContent).toContain(WRAP_UP_TITLE);
    expect(d.textContent).toContain("47 min");
    expect([...d.querySelectorAll(".wu-place")].map((x) => x.getAttribute("data-place"))).toEqual(["2", "1"]);
    expect(d.querySelector('.wu-place[data-place="1"] .wu-card-text')?.textContent).toBe("Card a");
    expect([...d.querySelectorAll(".wu-credit-name")].map((x) => x.textContent)).toEqual(["Ana", "Rico", "x", "y"]);
    expect(d.textContent).toContain("Hosted the session");
    expect([...d.querySelectorAll(".wu-step-text")].map((x) => x.textContent)).toEqual(["Card c"]);
    expect(d.querySelectorAll(".wu-tile")).toHaveLength(3);
    expect(sessionStorage.getItem(wrapUpShownKey("wu-1"))).toBe("1");

    // Done closes it; it does not open by itself again, but Wrap-up in the recap does.
    await act(() => { byText(d, "Done")?.click(); });
    await new Promise((r) => setTimeout(r, 400));
    await act(async () => {});
    expect(dialog()).toBeNull();
    await setPhase("live");
    await setPhase("ended");
    expect(dialog()).toBeNull();
    const recapToggle = root.querySelector<HTMLButtonElement>("section.recap .recap-toggle");
    if (recapToggle?.getAttribute("aria-expanded") !== "true") await act(() => { recapToggle?.click(); });
    await act(() => { byText(root, "Wrap-up")?.click(); });
    expect(dialog()).toBeTruthy();
  });

  it("tells it in the recap's order: what happens next, the open questions, the most votes, then the credits", async () => {
    await open("wu-order", [...board(), { id: "q", value: { t: "card", text: "Which budget?", label: "question", lane: "ideas", by: ana, at: T0 + 3000 } }]);
    (document.activeElement as HTMLElement | null)?.blur?.();
    await setPhase("ended");
    const d = must(dialog());
    expect([...d.querySelectorAll(".wu-sec")].map((x) => x.getAttribute("aria-label"))).toEqual(["What happens next", "Open questions", "Most votes", "Credits", "How it filled up"]);
    expect([...d.querySelectorAll('[aria-label="Open questions"] .wu-step-text')].map((x) => x.textContent)).toEqual(["Which budget?"]);
  });

  it("tells the action items as what happens next, never that there is nothing", async () => {
    fx.settings = { labsWrapUp: true, labsActionItems: true };
    await open("wu-actions", [card("a", "ideas"), { id: "ai:a", value: { t: "todo", card: "a", owner: ana, due: null, by: rico, at: T0 + 10 } } as unknown as Entry<Item>]);
    (document.activeElement as HTMLElement | null)?.blur?.();
    await setPhase("ended");
    const section = must(must(dialog()).querySelector('[aria-label="What happens next"]'));
    expect(section.textContent).not.toContain("Nothing was put");
    expect(section.querySelector(".wu-step-text")?.textContent).toBe("Card a");
    expect(section.querySelector(".wu-step .wu-meta")?.textContent).toBe("Ana");
  });

  it("stays closed with the lab off, and has no Wrap-up in the recap", async () => {
    fx.settings = {};
    await open("wu-2");
    await setPhase("ended");
    expect(dialog()).toBeNull();
    expect(byText(root, "Wrap-up")).toBeUndefined();
  });

  it("is not laid over the board of a session that was over before this person came", async () => {
    fx.snap = snap("ended");
    await open("wu-late");
    expect(root.querySelector("section.recap")).toBeTruthy();
    expect(dialog()).toBeNull();
  });

  it("does not open over a card being written", async () => {
    await open("wu-3");
    const field = root.querySelector<HTMLTextAreaElement>(".lane-add textarea");
    field?.focus();
    if (field) { field.value = "half a thought"; field.dispatchEvent(new Event("input", { bubbles: true })); }
    await setPhase("ended");
    expect(dialog()).toBeNull();
  });

  it("keeps hidden votes hidden and lets whoever runs the session show them", async () => {
    await open("wu-4", board(true));
    await setPhase("ended");
    const d = must(dialog());
    expect(d.querySelector(".wu-place")).toBeNull();
    expect(d.textContent).toContain("The votes are still hidden");
    expect(d.textContent).not.toMatch(/\b2 votes\b/);
    const show = byText(d, "Show the votes");
    expect(show).toBeTruthy();
    const room = fx.room as { patch: ReturnType<typeof vi.fn>; batch: ReturnType<typeof vi.fn>; update: ReturnType<typeof vi.fn> };
    await act(() => { show?.click(); });
    expect(room.patch.mock.calls.length + room.batch.mock.calls.length + room.update.mock.calls.length).toBeGreaterThan(0);
  });
});

describe("motion", () => {
  it("is still under reduced motion, in both switches", () => {
    const css = readFileSync(resolve(__dirname, "../src/WrapUp.css"), "utf8");
    const media = css.slice(css.indexOf("@media (prefers-reduced-motion: reduce)"));
    expect(media).toMatch(/\.wu-place[^{]*\{ animation: none; \}/);
    expect(media).toMatch(/\.wu-tile[^{]*\{ transition: none; \}/);
    expect(css).toMatch(/:root\[data-motion="reduced"\] \.wrapup \.wu-place/);
    expect(css).toContain('content: counter(wu-n) / "";');
    // Only transform and opacity move: no layout property in any keyframe.
    const frames = css.match(/@keyframes [^{]+\{[^@]*?\} \}/g) ?? [];
    expect(frames.length).toBeGreaterThan(3);
    for (const f of frames) expect(f).not.toMatch(/\b(width|height|top|left|margin|padding):/);
  });
});
