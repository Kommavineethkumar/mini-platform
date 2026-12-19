// @vitest-environment happy-dom
// Accessibility and design tokens on Creative's two screens: the stylesheet takes colours, sizes and spacing from the
// kit's tokens and keeps its custom marks visible under forced colours and more contrast; each screen has one h1, no
// repeated ids and a name on every button; one lane at a time is a real set of tabs and panels.
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { CollabRoomState } from "@mini/kit";
import { Home } from "../src/Home";
import { NARROW } from "../src/LaneSwitch";
import { Session } from "../src/Session";
import type { SessionInfo } from "../src/model";
import type { Room } from "../src/rooms";
import { requireFixture } from "./requireFixture";

const fx = vi.hoisted(() => ({ room: undefined as unknown, narrow: false }));
vi.mock("@mini/sdk", async original => {
  const sdk = await original<typeof import("@mini/sdk")>();
  return {
    ...sdk,
    mini: {
      collab: { scope: () => ({ kind: "personal", key: "k", label: { workspace: "k" } }), onScope: () => () => {}, room: async () => fx.room },
      settings: {}, on: () => () => {}, ui: { setTitle: () => {} },
    },
    liveSession: () => ({
      snapshot: () => ({
        state: null, phase: "idle", people: [], hands: [], bursts: [], me: { id: "me", name: "Rico", hand: false, host: false },
        hostHere: false, canStart: true, canControl: false, canTakeOver: false,
      }),
      subscribe: () => () => {}, close() {}, lookAt: vi.fn(),
    }),
  };
});

const css = readFileSync(resolve(__dirname, "../src/styles.css"), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
/** Every `prop: value` declaration in the stylesheet, comments removed. */
const decls = [...css.matchAll(/([a-z-]+)\s*:\s*([^;{}]+)/g)].map((m) => ({ prop: requireFixture(m[1], "CSS property capture"), value: requireFixture(m[2], "CSS value capture").trim() }));
/** A value with its var(...) parts removed, fallbacks and all. */
const bare = (v: string) => { let s = v; for (let i = 0; i < 4; i++) s = s.replace(/var\([^()]*(\([^()]*\))*[^()]*\)/g, ""); return s; };
/** The rules inside every block of one media query, joined. */
const media = (q: string) => css.split(`@media ${q} {`).slice(1)
  // A one-line block ends on its own line; a longer one at the first line that is only "}".
  .map((part) => part.startsWith("\n") ? part.slice(0, part.indexOf("\n}")) : requireFixture(part.split("\n")[0], "first line of media rule")).join("\n");

describe("the stylesheet", () => {
  it("has no raw colours: no hex and no rgb() or hsl() outside the kit's tokens", () => {
    const raw = decls.filter((d) => !d.prop.startsWith("--") && /#[0-9a-f]{3,8}\b|\b(rgba?|hsla?)\(/i.test(bare(d.value)));
    expect(raw).toEqual([]);
  });

  it("sets text in the kit's font sizes, never a literal size", () => {
    const sizes = decls.filter((d) => d.prop === "font-size");
    expect(sizes.length).toBeGreaterThan(10);
    expect(sizes.filter((d) => /\d(px|rem|em|pt)\b/.test(bare(d.value)))).toEqual([]);
    // A token the kit does not define falls back silently; name only real ones.
    expect(sizes.filter((d) => /--fs-xs\b/.test(d.value))).toEqual([]);
  });

  it("spaces things with the kit's spacing tokens (a 1px hairline aside) and rounds with its radius tokens", () => {
    const spacing = decls.filter((d) => /^(padding|margin|gap|row-gap|column-gap)(-|$)/.test(d.prop))
      .filter((d) => bare(d.value).split(/\s+/).some((t) => /^-?(\d*\.)?\d+(px|rem|em)$/.test(t) && !/^-?(1|0?\.5)px$/.test(t)));
    expect(spacing).toEqual([]);
    expect(decls.filter((d) => d.prop.endsWith("radius") && /\d(px|%)/.test(bare(d.value)))).toEqual([]);
  });

  it("sets weights and line heights from the kit's scale, and keeps long text to a readable measure", () => {
    expect(decls.filter((d) => d.prop === "font-weight" && !/^var\(--fw-/.test(d.value))).toEqual([]);
    // A unitless line height is a ratio the kit already names (--lh-flat, --lh-tight, --lh, --lh-loose).
    expect(decls.filter((d) => d.prop === "line-height" && /^[\d.]+$/.test(d.value))).toEqual([]);
    expect(css).toMatch(/\.stage-text \{[^}]*max-width: \d+ch/);
    expect(css).toMatch(/\.focus-text \{[^}]*max-width: \d+ch/);
    expect(css).toMatch(/\.creative-app\.home \{[^}]*--home-measure: \d+ch/);
    expect(css).toMatch(/\.creative-app\.home \.sessions, [^{]*\{[^}]*max-width: var\(--home-measure\)/);
  });

  it("lifts rows, cards and the stage with the kit's shadows, which follow light, dark and more contrast", () => {
    for (const sel of [".session-row:hover", ".card:hover", ".kind-start:hover:not(:disabled)"]) {
      expect(css).toMatch(new RegExp(`${sel.replace(/[.()]/g, "\\$&")} \\{[^}]*box-shadow: var\\(--hover-shadow\\)`));
    }
    expect(css).toMatch(/\.creative-app \.stage \{[^}]*box-shadow: var\(--hover-shadow\)/);
  });

  it("keeps the custom marks and controls visible under forced colours", () => {
    const forced = media("(forced-colors: active)");
    // Added in earlier work: the kind choice, the lane tabs, the time line and a drop target.
    expect(forced).toMatch(/\.kind-seg > \.kind-option:has\(:checked\) \{ outline: 2px solid Highlight/);
    expect(forced).toMatch(/\.lane-switch > button\.on \{ outline: 2px solid Highlight/);
    expect(forced).toMatch(/\.session-time-line > span \{ background: CanvasText/);
    // Chips and pills drawn only by a wash keep an edge; dots and skeleton bars keep a fill; a pressed vote is filled.
    for (const mark of [".kind-chip", ".join", ".lane .count", ".top-mark", ".new-mark"]) expect(forced).toContain(`.creative-app ${mark}`);
    expect(forced).toMatch(/\.live-dot, [^{]*\.new-dot \{ forced-color-adjust: none; background: CanvasText/);
    expect(forced).toMatch(/\.skel-bar \{ forced-color-adjust: none; background: GrayText/);
    expect(forced).toMatch(/\.vote\[aria-pressed="true"\] \{[^}]*background: Highlight; color: HighlightText/);
    // The focus ring of a pressed vote moves outside its Highlight fill.
    expect(forced).toMatch(/\.vote\[aria-pressed="true"\]:focus-visible \{ outline-offset: 2px/);
    // A lane that can take a drag keeps a quiet edge without hiding the target's own Highlight edge.
    expect(forced).toMatch(/\.lane\.can-drop:not\(\.drop-over\) \{ outline: 1px dashed GrayText/);
    // The Reconnecting pill floats on a shadow the system drops, so it keeps an edge.
    expect(forced).toMatch(/\.creative-reconnect \{ outline: 1px solid CanvasText/);
  });

  it("gives wash-only chips an edge when more contrast is asked for", () => {
    expect(media("(prefers-contrast: more)")).toMatch(/\.kind-chip, [^{]*\.top-mark, [^{]*\{ box-shadow: inset 0 0 0 1px currentColor/);
  });

  it("draws the title's focus ring inside its edge, since the h1 around it clips overflow", () => {
    expect(css).toMatch(/\.heading h1 \{[^}]*overflow: hidden/);
    expect(css).toMatch(/\.title-button:focus-visible \{ outline: 2px solid var\(--focus-ring\); outline-offset: -2px; \}/);
  });

  it("keeps a narrow board's lane heading for screen readers instead of removing it", () => {
    const rule = css.match(/\.lanes\.one > \.lane > h2 \{([^}]*)\}/)?.[1] ?? "";
    expect(rule).not.toMatch(/display: none/);
    expect(rule).toMatch(/clip-path: inset\(50%\)/);
  });
});

let root: HTMLDivElement;
const realMatchMedia = window.matchMedia;
beforeEach(() => {
  localStorage.clear();
  root = document.body.appendChild(document.createElement("div"));
  window.matchMedia = ((q: string) => ({
    matches: q === NARROW ? fx.narrow : false, media: q, onchange: null,
    addEventListener: () => {}, removeEventListener: () => {}, addListener: () => {}, removeListener: () => {}, dispatchEvent: () => false,
  })) as unknown as typeof window.matchMedia;
});
afterEach(async () => {
  await act(() => render(null, root));
  root.remove();
  window.matchMedia = realMatchMedia;
  fx.narrow = false;
});

/** What a screen reader would call a button, near enough for this check. */
function nameOf(el: Element): string {
  const by = el.getAttribute("aria-labelledby");
  if (by) return by.split(/\s+/).map((id) => document.getElementById(id)?.textContent ?? "").join(" ").trim();
  return (el.getAttribute("aria-label") ?? el.textContent ?? "").trim() || (el.getAttribute("title") ?? "").trim();
}

function expectSound(screen: string) {
  expect(root.querySelectorAll("h1"), `${screen}: one h1`).toHaveLength(1);
  const ids = [...root.querySelectorAll("[id]")].map((e) => e.id);
  expect(ids.filter((id, i) => ids.indexOf(id) !== i), `${screen}: repeated ids`).toEqual([]);
  const unnamed = [...root.querySelectorAll("button, [role=tab], [role=radio], input, textarea")]
    .filter((b) => !(b instanceof HTMLInputElement && b.type === "hidden"))
    .filter((b) => {
      if (b.matches("input, textarea")) return !b.getAttribute("aria-label") && !b.getAttribute("aria-labelledby") && !(b.id && root.querySelector(`label[for="${b.id}"]`)) && !b.closest("label");
      return nameOf(b) === "";
    })
    .map((b) => b.outerHTML.slice(0, 80));
  expect(unnamed, `${screen}: controls without a name`).toEqual([]);
}

const by = { id: "me", name: "Rico" };
function boardRoom() {
  const entries = [
    { id: "a1", value: { t: "card", text: "First idea", lane: "ideas", by, at: 1 } },
    { id: "a2", value: { t: "card", text: "Second idea", lane: "ideas", by, at: 2 } },
    { id: "b1", value: { t: "card", text: "Short one", lane: "shortlist", by, at: 3 } },
  ];
  return {
    scope: { kind: "personal", key: "k", label: { workspace: "k" }, self: by }, status: "live", readOnly: false,
    capabilities: { canArrange: true, canRead: true },
    entries: () => [...entries], arrangement: () => ({}), presence: () => [], setPresence: vi.fn(), arrange: async () => {},
    subscribe: () => () => {}, get: (id: string) => entries.find((e) => e.id === id), close: vi.fn(),
    patch: vi.fn(async () => {}), batch: vi.fn(async () => {}), update: vi.fn(async () => {}),
  };
}

async function openSession() {
  fx.room = boardRoom();
  await act(async () => {
    render(<Session opening={{ session: "x1", title: "Offsite ideas", kind: "brainstorm" }} onBack={() => {}} rename={async () => undefined} />, root);
  });
  await act(async () => { await Promise.resolve(); await Promise.resolve(); });
}

describe("the screens", () => {
  it("Home, empty and with sessions: one h1, no repeated ids, every control named", async () => {
    const room = { scope: { kind: "personal", key: "k", label: { workspace: "k" } }, status: "ready", update: vi.fn(async () => {}), remove: vi.fn(async () => {}) } as unknown as Room<SessionInfo>;
    const now = Date.UTC(2026, 11, 16, 12);
    const state = (entries: unknown[]) => ({ entries, peers: [], status: "ready", readOnly: false }) as unknown as CollabRoomState<SessionInfo, unknown>;
    await act(() => render(<Home room={room} state={state([])} error={null} now={now} onOpen={() => {}} />, root));
    expect(root.querySelectorAll(".kind-start")).toHaveLength(4);
    expectSound("empty Home");
    const rows = [1, 2, 3].map((i) => ({ id: `s${i}`, value: { title: `Session ${i}`, kind: "meeting", by, at: now - i * 1000 } }));
    await act(() => render(<Home room={room} state={state(rows)} error={null} now={now} onOpen={() => {}} />, root));
    expect(root.querySelectorAll(".session-open")).toHaveLength(3);
    expectSound("Home with sessions");
  });

  it("a session keeps one h1, also while its title is being renamed", async () => {
    await openSession();
    expectSound("session");
    await act(() => { requireFixture(root.querySelector<HTMLButtonElement>("header.bar h1 .title-button"), "session title button").click(); });
    expect(root.querySelector<HTMLInputElement>(".title-input")).not.toBeNull();
    expectSound("session while renaming");
    expect(root.querySelector("h1")?.textContent).toBe("Offsite ideas");
    expect(root.querySelector("h1")?.classList.contains("sr-only")).toBe(true);
  });

  it("one lane at a time: each tab controls a tab panel named for its lane", async () => {
    fx.narrow = true;
    await openSession();
    const tabs = [...root.querySelectorAll<HTMLElement>('.lane-switch [role="tab"]')];
    expect(tabs.length).toBeGreaterThan(1);
    for (const tab of tabs) {
      const panel = document.getElementById(tab.getAttribute("aria-controls") ?? "");
      expect(panel?.getAttribute("role")).toBe("tabpanel");
      expect(panel?.getAttribute("aria-label")).toBe(tab.querySelector(".lane-switch-name")?.textContent);
    }
    expectSound("narrow session");
  });

  it("a wide board's lanes are plain named sections, not tab panels", async () => {
    await openSession();
    const lanes = [...root.querySelectorAll("section.lane")];
    expect(lanes.length).toBeGreaterThan(1);
    expect(lanes.every((l) => !l.hasAttribute("role") && l.getAttribute("aria-label"))).toBe(true);
  });
});
