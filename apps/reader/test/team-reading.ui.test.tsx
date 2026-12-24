// @vitest-environment happy-dom
// Team highlights in the reading view, and what is new since the person looked, in the whole Reader (team-kit.tsx).
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { act } from "preact/test-utils";
import { SEEN_MS } from "../src/live/panelHooks";
import { fakeMini, KEY, LINES, makeSpace, openReader, personScope, type Page } from "./team-kit";

vi.setConfig({ testTimeout: 40_000 });
let space: ReturnType<typeof makeSpace>;
const pages: Page[] = [];
/** What each list of cards watches, to be told it is on screen. */
let watched: { el: HTMLElement; report(rows: object[]): void }[] = [];
beforeEach(() => {
  space = makeSpace();
  watched = [];
  vi.stubGlobal("IntersectionObserver", class {
    constructor(private report: (rows: object[]) => void) {}
    observe(el: HTMLElement) { watched.push({ el, report: this.report }); }
    unobserve() {}
    disconnect() { watched = watched.filter((w) => w.report !== this.report); }
  });
  vi.spyOn(document, "hasFocus").mockReturnValue(true);
});
afterEach(async () => {
  for (const p of pages.splice(0)) await p.leave();
  vi.doUnmock("@mini/sdk"); vi.doUnmock("../src/pdf"); vi.doUnmock("../src/view/PageScroller");
  vi.unstubAllGlobals(); vi.restoreAllMocks();
});
const open = async (mini: object) => { const p = await openReader(mini, "plan.pdf"); pages.push(p); return p; };
const settle = (ms = 700) => act(async () => { await new Promise((r) => setTimeout(r, ms)); });
const xid = (n: number) => `x${String(n).padStart(10, "0")}`;
const cards = (p: Page) => p.all(".team-card");
const spots = (p: Page) => p.all("button.team-spot") as HTMLButtonElement[];

/** Asha shares line 1; what she sent is the pattern for what others share. Then she is gone. */
async function ashaShares() {
  const p = await openReader(fakeMini(space, personScope("Asha")), "plan.pdf");
  await p.highlight(0);
  await p.press("More");
  await p.press("Share highlights with Studio…");
  await act(async () => { p.root.querySelectorAll<HTMLInputElement>('.mini-dialog input[type="radio"]')[1]?.click(); });
  await p.press("Share highlights");
  await p.says("Shared with Studio.");
  await p.leave();
}
const value = (kind: string) => space.entries().find((e) => e.id.startsWith(`${kind}:asha:`))?.value as Record<string, unknown>;
function shares(name: string) {
  const by = name.toLowerCase(), v = value("share");
  space.write(KEY, by, [{ op: "set", id: `share:${by}:${v.doc}`, value: { ...v, name } }]);
}
const marks = (by: string, n: number, quote: string, over: object = {}) =>
  act(async () => { space.write(KEY, by, [{ op: "set", id: `mark:${by}:${xid(n)}`, value: { ...value("mark"), quote, rects: [{ x: 0.1, y: 0.1 + n / 20, w: 0.5, h: 0.02 }], ...over } }]); });
const replies = (by: string, n: number, name: string, text: string) => act(async () => {
  const to = space.entries().find((e) => e.id.startsWith("mark:asha:"))?.id;
  space.write(KEY, by, [{ op: "set", id: `reply:${by}:${xid(n)}`, value: { to, text, name } }]);
});
const reading = async (p: Page) => {
  await act(async () => { window.dispatchEvent(new KeyboardEvent("keydown", { key: "r", bubbles: true, cancelable: true })); });
  await vi.waitFor(() => expect(p.root.querySelector(".reflow")?.textContent).toContain("budget"), { timeout: 5000 });
};
/** The cards with this news are on screen for a moment. */
const look = async (...keys: string[]) => {
  await act(async () => { for (const w of [...watched]) if (keys.some((k) => w.el.dataset.news?.includes(k))) w.report([{ target: w.el, isIntersecting: true, intersectionRatio: 1, intersectionRect: { height: 20 }, rootBounds: { height: 500 } }]); });
  await settle(SEEN_MS + 200);
};

it("washes a teammate's words in the reading view, with a mark that opens their card, and leaves the text as it was", async () => {
  await ashaShares();
  shares("Ben");
  await marks("ben", 1, LINES[1] ?? "");
  const cleo = await open(fakeMini(space, personScope("Cleo")));
  await reading(cleo);
  const plain = cleo.root.querySelector(".reflow")?.textContent;
  expect(cleo.all(".team-words, .team-spot")).toEqual([]);
  await cleo.press("Show");
  await vi.waitFor(() => expect(cleo.all(".team-words").map((e) => e.textContent)).toEqual([LINES[0], LINES[1]]));
  // Their colour, and a shape and a name with it.
  expect(cleo.all(".team-words").every((e) => !!e.dataset.peerHue)).toBe(true);
  expect(spots(cleo).map((b) => [b.getAttribute("aria-label"), !!b.textContent])).toEqual([[`Open the highlight by Asha: “${LINES[0]}”`, true], [`Open the highlight by Ben: “${LINES[1]}”`, true]]);
  const text = cleo.root.querySelector(".reflow")?.cloneNode(true) as HTMLElement;
  for (const b of text.querySelectorAll(".note-side")) b.remove();
  expect(text.textContent).toBe(plain);
  // The same card as from the page. A mark is a button, so Enter and Space press it.
  expect(spots(cleo).every((b) => b.tagName === "BUTTON" && b.tabIndex === 0)).toBe(true);
  await act(async () => { spots(cleo)[1]?.click(); });
  await vi.waitFor(() => expect(cards(cleo).map((c) => c.hasAttribute("data-focused"))).toEqual([false, true]));
  expect(spots(cleo).map((b) => b.hasAttribute("data-focused"))).toEqual([false, true]);
  await cleo.press("Mine");
  await vi.waitFor(() => expect(cleo.all(".team-words, .team-spot")).toEqual([]));
  expect(cleo.root.querySelector(".reflow")?.textContent).toBe(plain);
});

it("puts a mark at the top of the page for words that are not there, or there twice, and draws hostile ones as text", async () => {
  await ashaShares();
  shares("Mal");
  await marks("mal", 1, "<img src=x onerror=alert(1)>");
  await marks("mal", 2, "is");
  const cleo = await open(fakeMini(space, personScope("Cleo")));
  await cleo.press("Show");
  await reading(cleo);
  await vi.waitFor(() => expect(spots(cleo)).toHaveLength(3));
  expect(cleo.all(".team-words").map((e) => e.textContent)).toEqual([LINES[0]]);
  expect(cleo.root.querySelector(".rpage")?.querySelectorAll(".note-side")[0]?.querySelectorAll(".team-spot")).toHaveLength(2);
  expect(cleo.root.querySelector(".reflow img")).toBeNull();
});

it("calls nothing new the first time, then only what came since, until it has been looked at, and sends none of it", async () => {
  await ashaShares();
  const disk = new Map<string, unknown>(), sent = space.batches.length;
  const first = await openReader(fakeMini(space, personScope("Cleo"), undefined, disk), "plan.pdf");
  await first.press("Show");
  await vi.waitFor(() => expect(cards(first)).toHaveLength(1));
  await settle();
  expect(first.all(".note-new")).toEqual([]);
  expect(first.root.textContent).not.toContain("new from");
  await first.leave();

  // While Cleo's Reader is closed.
  shares("Ben"); shares("Sara");
  await marks("ben", 1, LINES[1] ?? "");
  await marks("sara", 2, LINES[2] ?? "");
  await replies("ben", 7, "Ben", "Not before Tuesday");
  const again = await openReader(fakeMini(space, personScope("Cleo"), undefined, disk), "plan.pdf");
  await vi.waitFor(() => expect(again.said()).toContain("3 new from Ben and Sara."), { timeout: 5000 });
  expect((await again.more()).find((r) => r.includes("(3 new)"))).toBeTruthy();
  await act(async () => { again.all('[role="menuitem"]').find((r) => r.textContent?.includes("(3 new)"))?.click(); });
  await again.says("3 new from Ben and Sara.");
  expect(again.all(".study-node").map((c) => c.querySelectorAll(".note-new").length)).toEqual([1, 1, 1]);
  expect(again.all(".note-new").every((n) => n.textContent === "New ")).toBe(true);
  // “Show next” walks them in the order of the list, and round.
  for (const by of ["Asha", "Ben", "Sara", "Asha"]) {
    await again.press("Show next");
    expect(document.activeElement?.getAttribute("aria-label")).toBe(`Highlight by ${by} on page 1`);
  }
  await look("mark:ben", "reply:ben");
  await again.says("1 new from Sara.");
  expect(again.all(".note-new")).toHaveLength(1);
  await again.leave();

  const third = await openReader(fakeMini(space, personScope("Cleo"), undefined, disk), "plan.pdf");
  await vi.waitFor(() => expect(third.said()).toContain("1 new from Sara."), { timeout: 5000 });
  await third.leave();
  // Only on this device: nothing Cleo looked at was told to anybody.
  expect(space.batches).toHaveLength(sent);
  expect(space.entries().some((e) => e.by === "cleo")).toBe(false);
  // Another device of theirs knows nothing of it, and calls nothing new.
  const other = await open(fakeMini(space, personScope("Cleo")));
  await other.press("Show");
  await vi.waitFor(() => expect(cards(other)).toHaveLength(3));
  expect(other.all(".note-new")).toEqual([]);
});

it("marks what arrives while the PDF is open, keeps an older new reply in view, and says nothing to who shows only their own", async () => {
  await ashaShares();
  const cleo = await open(fakeMini(space, personScope("Cleo")));
  await cleo.press("Show");
  await vi.waitFor(() => expect(cards(cleo)).toHaveLength(1));
  await settle(200);
  for (let i = 1; i <= 5; i++) await replies("ben", i, "Ben", `Reply ${i}`);
  await cleo.says("5 new from Ben.");
  expect(cleo.all(".team-text").map((t) => t.textContent)).toEqual([1, 2, 3, 4, 5].map((i) => `Reply ${i}`));
  await look("reply:ben");
  await vi.waitFor(() => expect(cleo.all(".note-new")).toEqual([]));
  // Looked at, they do not fold away under the eyes.
  expect(cleo.all(".team-text")).toHaveLength(5);
  await cleo.press("Mine");
  shares("Ben");
  await marks("ben", 1, LINES[1] ?? "");
  await settle();
  expect(cleo.root.textContent).not.toContain("new from");
  await cleo.press("Everyone");
  await cleo.says("1 new from Ben.");
});
