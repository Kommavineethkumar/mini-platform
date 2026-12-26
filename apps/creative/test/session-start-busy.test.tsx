// @vitest-environment happy-dom
// Start session: one quiet busy state in the same slot, a plain line when it fails, and the label swap held still under
// reduced motion. The header's More keeps the most used rows first.
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { Session, START_FAILED } from "../src/Session";

const fx = vi.hoisted(() => ({
  room: undefined as unknown,
  snap: undefined as unknown as Record<string, unknown>,
  start: (() => Promise.resolve({ ok: true })) as () => Promise<{ ok: true } | { ok: false; reason: string }>,
}));

vi.mock("@mini/sdk", async original => {
  const sdk = await original<typeof import("@mini/sdk")>();
  return {
    ...sdk,
    mini: {
      collab: { scope: () => ({ kind: "personal", key: "k", label: { workspace: "k" } }), onScope: () => () => {}, room: async () => fx.room },
      settings: {},
      on: () => () => {},
      ui: { setTitle: () => {} },
    },
    liveSession: () => ({
      snapshot: () => fx.snap,
      subscribe: () => () => {},
      close() {},
      start: () => fx.start(),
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

const me = { id: "me", name: "Rico", hue: null, me: true, host: false, hand: null, reaction: null, focus: null };
const idle = () => ({
  state: null, phase: "idle", people: [me], hands: [], bursts: [],
  me: { id: "me", name: "Rico", hand: false, host: false },
  hostHere: false, canStart: true, canControl: false, canTakeOver: false,
});
const by = { id: "me", name: "Rico" };
const fakeRoom = () => ({
  scope: { kind: "personal", key: "k", label: { workspace: "k" }, self: by },
  status: "live", readOnly: false,
  capabilities: { canArrange: true, canRead: true },
  entries: () => [
    { id: "c1", value: { t: "card", text: "Hack week", lane: "ideas", by, at: 1 } },
    { id: "c2", value: { t: "card", text: "Customer day", lane: "ideas", by, at: 2 } },
    { id: "v:c1:amy", value: { t: "vote", card: "c1", by: { id: "amy", name: "Amy" }, at: 3 } },
  ],
  arrangement: () => ({}), presence: () => [], setPresence: vi.fn(), arrange: async () => {},
  subscribe: () => () => {},
  get: () => undefined, close: vi.fn(),
  patch: vi.fn(async () => {}), batch: vi.fn(async () => {}), update: vi.fn(async () => {}),
});

let root: HTMLDivElement;
beforeEach(() => { root = document.body.appendChild(document.createElement("div")); fx.snap = idle(); fx.room = fakeRoom(); });
afterEach(async () => {
  await act(() => render(null, root));
  root.remove();
  for (const n of document.body.querySelectorAll("[role=menu]")) n.remove();
});

async function open() {
  await act(async () => { render(<Session opening={{ session: "x1", title: "Offsite ideas", kind: "brainstorm" }} onBack={() => {}} />, root); });
  await act(async () => { await Promise.resolve(); await Promise.resolve(); });
}
const startButton = () => root.querySelector<HTMLButtonElement>('section.start button.start-now');
const words = () => startButton()?.querySelector(".start-go-words");

it("says Starting… with a spinner in the same slot, takes no second press, and comes back when done", async () => {
  let settle: (r: { ok: true }) => void = () => {};
  const start = vi.fn(() => new Promise<{ ok: true }>((r) => { settle = r; }));
  fx.start = start;
  await open();
  expect(words()?.textContent).toBe("Start session");
  expect(words()?.getAttribute("data-alt")).toBe("Starting…");

  await act(() => { startButton()!.click(); });
  expect(start).toHaveBeenCalledTimes(1);
  expect(startButton()?.disabled).toBe(true);
  expect(startButton()?.getAttribute("aria-busy")).toBe("true");
  expect(startButton()?.querySelector(".mini-spin")).not.toBeNull();
  // The longer of the two labels keeps the slot: the idle one stays as the unseen width.
  expect(words()?.getAttribute("data-alt")).toBe("Start session");
  expect(words()?.querySelector("span.swap")?.textContent).toBe("Starting…");
  await act(() => { startButton()!.click(); });
  expect(start).toHaveBeenCalledTimes(1);

  await act(async () => { settle({ ok: true }); await Promise.resolve(); await Promise.resolve(); });
  expect(startButton()?.disabled).toBe(false);
  expect(words()?.textContent).toBe("Start session");
  expect(root.textContent).not.toContain(START_FAILED);
});

it("puts one plain line in the notice slot when starting fails, and the button is ready to try again", async () => {
  fx.start = () => Promise.reject(new Error("network"));
  await open();
  await act(async () => { startButton()!.click(); await Promise.resolve(); await Promise.resolve(); await Promise.resolve(); });
  const notice = root.querySelector(".creative-notice[data-tone=danger]");
  expect(notice?.textContent).toContain("Could not start the session. Try again.");
  expect(START_FAILED).not.toContain("!");
  // It stands in the place of the "not started" line, so it holds the button to try again itself, and goes once that worked.
  const again = [...(notice?.querySelectorAll("button") ?? [])].find((b) => b.textContent === "Start session");
  expect(again?.disabled).toBe(false);
  fx.start = async () => ({ ok: true });
  await act(async () => { again?.click(); });
  await vi.waitFor(() => expect(root.querySelector(".creative-notice[data-tone=danger]")).toBeNull());
  expect(startButton()?.disabled).toBe(false);
  expect(words()?.textContent).toBe("Start session");
});

it("a start that fails leaves the keyboard on the button to try again, both times", async () => {
  fx.start = () => Promise.reject(new Error("network"));
  await open();
  const again = () => [...root.querySelectorAll<HTMLButtonElement>(".creative-notice[data-tone=danger] button")].find((b) => b.textContent === "Start session");
  const wait = () => act(async () => { await new Promise((r) => setTimeout(r, 20)); });
  startButton()!.focus();
  await act(async () => { startButton()!.click(); });
  await wait();
  expect(again()).toBeTruthy();
  expect(document.activeElement).toBe(again());
  let fail: (e: Error) => void = () => {};
  fx.start = () => new Promise((_, no) => { fail = no; });
  // A browser takes the keyboard from a button that turns off.
  await act(async () => { const b = again()!; b.click(); b.blur(); });
  expect(again()?.disabled).toBe(true);
  fail(new Error("network"));
  await new Promise((r) => setTimeout(r, 30)); // not in act, which holds the drawing back
  expect(document.activeElement).toBe(again());
});

it("keeps a named refusal in its own words", async () => {
  fx.start = async () => ({ ok: false, reason: "read_only" });
  await open();
  await act(async () => { startButton()!.click(); await Promise.resolve(); await Promise.resolve(); });
  expect(root.querySelector(".creative-notice[data-tone=danger]")?.textContent).toContain("your role cannot run it");
});

it("swaps the label with the kit's fast fade, and not at all under reduced motion", () => {
  const css = readFileSync(resolve(__dirname, "../src/styles.css"), "utf8");
  expect(css).toContain(".creative-app .start-now .start-go-words > span.swap { animation: creative-fade var(--dur-fast) var(--ease); }");
  const reduced = css.split("\n").filter((l) => l.startsWith("@media (prefers-reduced-motion: reduce)")).join("\n");
  expect(reduced).toContain(".creative-app .start-now .start-go-words > span.swap { transition: none; animation: none; }");
  expect(css).toContain(':root[data-motion="reduced"] .creative-app .start-now .start-go-words > span.swap { transition: none; animation: none; }');
});

it("lists Copy summary first in the header's More, the card order last", async () => {
  await open();
  const more = [...root.querySelectorAll<HTMLElement>("header.bar button")].find((b) => b.getAttribute("aria-label") === "More");
  await act(() => { more!.click(); });
  const rows = [...document.body.querySelectorAll<HTMLElement>('[role="menuitem"]')].map((i) => i.textContent?.trim());
  expect(rows).toEqual(["Bring in from other apps…B", "Copy summary", "Put on a board", "Make an app from this", "Add to a task…", "Show people", "Voting", "More for this session", "Oldest first", "Most votes first"]);
});
