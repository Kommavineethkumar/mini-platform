// @vitest-environment happy-dom
// New as a front page and as cards (src/ui/front/), as a person meets it: the choice, the place it keeps, the keyboard and the pictures.
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
vi.mock("@mini/sdk", async () => (await import("./ui.setup")).sdk);
// happy-dom decodes no picture, so what would be drawn is said here. The address still goes to the host.
const drawn = vi.hoisted(() => ({ w: 1400, h: 900, sides: [] as (number | undefined)[] }));
vi.mock("../src/view/pictures", async (real) => ({ ...(await real<object>()), loadPicture: async (url: string, side?: number) => {
  const { mini } = (await import("./ui.setup")).sdk as unknown as { mini: { call: (a: string, i: unknown) => Promise<unknown> } };
  drawn.sides.push(side);
  try { await mini.call("articles.picture.fetch.v1", { url }); return { src: "data:image/webp;base64,AAAA", w: drawn.w, h: drawn.h }; } catch { return null; }
} }));
import type { Post } from "../src/core/types";
import { forgetFailed } from "../src/ui/front/Shot";
import { forgetOpened } from "../src/ui/front/opened";
import { all, button, calls, host, key, must, press, row, settle, start, stop } from "./ui.setup";
import type { Sample } from "../lab/data";

const online = (on: boolean) => { Object.defineProperty(navigator, "onLine", { configurable: true, value: on }); };
beforeEach(() => { forgetFailed(); forgetOpened(); drawn.w = 1400; drawn.h = 900; drawn.sides = []; online(true); vi.spyOn(HTMLElement.prototype, "getClientRects").mockReturnValue([{}] as unknown as DOMRectList); });
afterEach(() => { vi.useRealTimers(); stop(); online(true); vi.restoreAllMocks(); });

type Kv = { get: (k: string) => Promise<unknown>; set: (k: string, v: unknown) => Promise<void> };
const kv = () => host.now.mini.kv as Kv;
/** No site is ready offline: the copies made for that fetch pictures too. */
const quiet = (s: Sample) => { s.sites = s.sites.map(({ offline: _o, ...x }) => x); };
/** Opens Articles where this layout was chosen before. */
const open = async (look: string, o: Parameters<typeof start>[0] = {}) => { await start({ ...o, change: (s) => { quiet(s); o.change?.(s); }, host: (f) => { void (f.mini.kv as Kv).set("view:look", look); o.host?.(f); } }); await settle(); };
const rows = () => all(".paper [data-row]").map((r) => must(r.dataset.row));
const lead = () => must(document.querySelector<HTMLElement>('[data-place="lead"]'), "the lead");
const pick = async (name: string) => { await press("Layout"); await press(must(all('[role="menuitem"]').find((m) => m.textContent === name), name)); };
/** Only the first `n` of what is new. */
const only = (n: number, change: (p: Post, i: number) => Partial<Post> = () => ({})) => (s: Sample) => { const news = s.posts.filter((p) => !p.old && !p.readAt); const keep = news.slice(0, n).map((p, i) => ({ ...p, ...change(p, i) })); s.posts = [...s.posts.filter((p) => p.old || p.readAt), ...keep]; };

it("is the paper of the new day after midnight, also when nobody touched it", async () => {
  vi.useFakeTimers({ toFake: ["Date", "setInterval", "clearInterval"], now: new Date(2026, 11, 31, 23, 58) });
  try {
    await open("front", { width: 1200 });
    const day = () => document.querySelector(".mast-day")?.textContent;
    expect(day()).toBe("Thursday, December 31");
    const asked = calls("articles.posts.list.v1").length;
    await act(async () => { await vi.advanceTimersByTimeAsync(3 * 60_000); });
    await settle();
    expect(day()).toBe("Friday, January 1");
    expect(calls("articles.posts.list.v1").length).toBeGreaterThan(asked);
  } finally { vi.useRealTimers(); }
});

describe("the choice of a layout", () => {
  it("starts with the list, asks no site for pictures there, and is remembered", async () => {
    await start({ width: 1200, change: quiet });
    expect(document.querySelector(".paper")).toBeNull();
    expect(document.querySelector(".front")).not.toBeNull(); // the cover beside the list
    expect(calls("articles.picture.fetch.v1")).toEqual([]);
    await press("Layout");
    expect(all('[role="menuitem"]').map((m) => [m.textContent, m.getAttribute("aria-current")])).toEqual([["Front page", null], ["Cards", null], ["List", "true"]]);
    await press(must(all('[role="menuitem"]')[0]));
    expect(document.querySelector(".paper")?.getAttribute("data-look")).toBe("front");
    expect(document.querySelector(".front")).toBeNull();
    expect(await kv().get("view:look")).toBe("front");
    await settle(40);
    expect(document.activeElement?.textContent).toBe("Layout");
    await pick("Cards");
    expect(all('[data-place="card"]').length).toBeGreaterThan(5);
    await pick("List");
    expect(all(".rows .head-title").map((h) => h.textContent)).toContain("Tide Pool Notes");
  });
  it("opens as it was left, and as the list when what was kept makes no sense", async () => {
    await open("cards");
    expect(document.querySelector(".paper")?.getAttribute("data-look")).toBe("cards");
    stop();
    await open("sideways");
    expect(document.querySelector(".paper")).toBeNull();
    expect(row("post:tidepoolnotes:limpet")).toBeTruthy();
  });
  it("shows the shape of the page while it is read, and what went wrong when it cannot be", async () => {
    await open("front", { host: (f) => { const real = f.mini.call; f.mini.call = (a, i) => (a === "articles.sites.list.v1" ? new Promise(() => {}) : real(a, i)); } });
    expect(document.querySelector('.skel-paper[role="status"]')?.getAttribute("aria-label")).toBe("Loading");
    stop();
    await open("front", { host: (f) => f.fail.set("articles.sites.list.v1", new Error("The disk is full.")) });
    expect(document.querySelector(".trouble")?.textContent).toContain("The disk is full.");
    expect(button("Try again")).toBeTruthy();
  });
});

describe("the front page", () => {
  // The afternoon, so that what is a few hours old is from today, whenever the tests are run.
  beforeEach(() => { vi.setSystemTime(new Date(2026, 11, 20, 15)); });
  afterEach(() => { vi.useRealTimers(); });
  it("has a lead that says why it leads, three beside it, and the rest by day, every post once", async () => {
    // At midday: just after midnight, what came some minutes ago is yesterday's.
    vi.useFakeTimers({ toFake: ["Date"], now: new Date().setHours(12, 0, 0, 0) });
    await open("front", { width: 1200 });
    expect(lead().querySelector(".tale-why")?.textContent).toMatch(/^On top: new today, .+/);
    expect(all('[data-place="beside"]')).toHaveLength(3);
    expect(all(".front-day .head-title").map((h) => h.textContent)).toContain("Today");
    for (const more of all('[data-row^="more:"]')) await press(more);
    const keys = rows();
    expect(new Set(keys).size).toBe(keys.length);
    expect(keys.length).toBe(host.now.data.posts.filter((p) => !p.old && !p.readAt).length);
    expect(document.querySelector(".mast-sum")?.textContent).toBe("21 new from 5 sites, about 38 minutes");
    expect(document.querySelector(".end-title")?.textContent).toBe("That's everything new.");
  });
  it.each([1, 3])("is whole with %i posts, and has no empty part", async (n) => {
    await open("front", { change: only(n) });
    expect(rows()).toHaveLength(n);
    expect(all('[data-place="beside"]')).toHaveLength(n - 1);
    expect(all(".front-day")).toHaveLength(0);
    expect(all(".front-top ul").every((u) => u.childElementCount > 0)).toBe(true);
  });
  it("leaves the page to its last line when nothing is new", async () => {
    await open("front", { width: 1200, change: only(0) });
    expect(document.querySelector(".paper")).toBeNull();
    expect(document.querySelector(".end-title")?.textContent).toBe("Nothing new right now.");
    expect(all(".to-look")).toHaveLength(0);
  });
  it("sets a very long title smaller, and keeps all of it", async () => {
    const title = "A very long title about one small thing ".repeat(7).trim();
    await open("front", { change: only(1, () => ({ title })) });
    expect(lead().dataset.long).toBe("");
    expect(lead().querySelector(".row-title")?.textContent).toBe(title);
  });
  it("opens a post over the page also in a wide window, and comes back to the same page with the keyboard on it", async () => {
    await open("front", { width: 1400 });
    const before = rows(), first = must(before[0]);
    await press(row(first));
    expect(document.querySelector(".articles")?.getAttribute("data-layout")).toBe("over");
    expect(document.querySelector(".side")?.hasAttribute("inert")).toBe(true);
    await press("Back");
    expect(rows()).toEqual(before);
    expect((document.activeElement as HTMLElement).dataset.row).toBe(first);
    expect(lead().dataset.dim).toBe("");
    expect(lead().querySelector(".tale-facts")?.textContent).toBe("Read");
    // Tomorrow, or with other posts, what was read leads no more.
    await press("Saved"); await press("New");
    expect(rows()).toEqual(before);
  });
  it("gives way to the search and to the page of words, and is there again after", async () => {
    await open("front", { width: 1400 });
    const before = rows();
    await key("/");
    expect(document.querySelector(".paper")).toBeNull();
    await key("Escape", document.body); await settle();
    expect(rows()).toEqual(before);
    await press("More"); await press(must(all('[role="menuitem"]').find((m) => m.textContent?.startsWith("Words to watch"))));
    expect(document.querySelector(".words")).not.toBeNull();
    await key("Escape", document.body);
    expect(rows()).toEqual(before);
  });
  it("sets a long title in a script without spaces smaller as well", async () => {
    await open("front", { change: only(1, () => ({ title: "潮だまりの観察日記".repeat(6) })) });
    expect(lead().dataset.long).toBe("");
  });
  it("goes on to the next post in the order of the page", async () => {
    await open("front");
    const order = rows();
    await press(row(must(order[0])));
    await key("j");
    await press("Back");
    expect((document.activeElement as HTMLElement).dataset.row).toBe(order[1]);
    await press(row(must(order[2])));
    const next = must(document.querySelector<HTMLElement>(".next-t")).textContent;
    await press("Back");
    expect(row(must(order[3])).textContent).toBe(next);
  });
  it("leads to all posts of a site from its name", async () => {
    await open("front");
    const name = must(lead().querySelector<HTMLElement>(".tale-site"));
    await press(name);
    expect(document.querySelector(".site-title")?.textContent).toBe(name.textContent);
  });
});

describe("with the keyboard", () => {
  it.each(["front", "cards"])("the %s is one Tab stop, walked with the arrows, and M and F work on a post", async (look) => {
    await open(look);
    const stops = () => all(".paper button").filter((b) => b.tabIndex === 0);
    expect(stops()).toHaveLength(1);
    const order = rows();
    row(must(order[0])).focus();
    await key("ArrowRight"); await key("ArrowDown");
    expect((document.activeElement as HTMLElement).dataset.row).toBe(order[2]);
    await key("ArrowLeft");
    expect((document.activeElement as HTMLElement).dataset.row).toBe(order[1]);
    expect(stops()).toEqual([document.activeElement]);
    await key("m");
    expect(document.activeElement?.closest<HTMLElement>(".row")?.dataset.dim).toBe("");
    expect(rows()).toEqual(order);
    await key("f");
    expect(document.querySelector('[role="dialog"]')?.textContent).toContain("Fewer like this");
  });
  it("opens the rest of a day in place and goes on with the first of it", async () => {
    await open("cards");
    const more = must(all('[data-row^="more:"]')[0]), n = Number.parseInt(must(more.textContent), 10), had = rows().length;
    await press(more); await settle(40);
    expect(rows()).toHaveLength(had + n - 1);
    expect(document.activeElement?.closest(".tale")).not.toBeNull();
  });
  it("offers the menu of a row on every post", async () => {
    await open("front");
    expect(all(".tale:not(.fold) .row-more button")).toHaveLength(all(".tale:not(.fold)").length);
    await press(must(lead().querySelector<HTMLElement>(".row-more button")));
    expect(all('[role="menuitem"]').map((m) => m.querySelector(".t")?.textContent)).toEqual(["Save", "Fewer like this", "Mark as read", "Open page", "Copy link"]);
  });
});

describe("pictures", () => {
  it("come through the host only, for the top of the front page alone, small where they are shown small", async () => {
    await open("front");
    const at = all(".shot").length;
    expect(at).toBeGreaterThan(0);
    expect(at).toBeLessThanOrEqual(4);
    expect(calls("articles.picture.fetch.v1")).toHaveLength(at);
    expect(all(".shot img").every((i) => i.getAttribute("src")?.startsWith("data:image/") && i.getAttribute("alt") === "")).toBe(true);
    expect(drawn.sides.filter((s) => s === undefined)).toHaveLength(lead().querySelector(".shot") ? 1 : 0);
  });
  it("leave the letter of the site when they do not come, and are not asked for again at once", async () => {
    await open("cards", { host: (f) => f.fail.set("articles.picture.fetch.v1", new Error("No")) });
    const asked = calls("articles.picture.fetch.v1").length;
    expect(all('.shot[data-state="none"]')).toHaveLength(all(".shot").length);
    expect(all(".shot-letter").every((l) => l.textContent?.length === 1)).toBe(true);
    await press("Saved"); await press("New");
    expect(calls("articles.picture.fetch.v1")).toHaveLength(asked);
  });
  it("are not asked for without a connection: the page is set in type, and they come when it is back", async () => {
    online(false);
    await open("front");
    expect(all(".shot")).toHaveLength(0);
    expect(lead().dataset.text).toBe("");
    expect(calls("articles.picture.fetch.v1")).toEqual([]);
    online(true);
    await act(async () => { window.dispatchEvent(new Event("offline")); window.dispatchEvent(new Event("online")); });
    await settle();
    expect(all(".shot img").length).toBeGreaterThan(0);
  });
  it("are not blown up when they are small", async () => {
    drawn.w = 90; drawn.h = 90;
    await open("cards");
    expect(all('.shot[data-state="here"]').length).toBeGreaterThan(0);
    expect(all('.shot[data-state="here"]').every((s) => s.dataset.whole === "")).toBe(true);
  });
  it("wait until they stay near the view", async () => {
    let told: ((e: { isIntersecting: boolean }[]) => void)[] = [];
    (globalThis as { IntersectionObserver?: unknown }).IntersectionObserver = class { constructor(f: (e: { isIntersecting: boolean }[]) => void) { told.push(f); } observe() {} disconnect() {} };
    try {
      await open("cards");
      expect(all(".shot").length).toBeGreaterThan(1);
      expect(calls("articles.picture.fetch.v1")).toEqual([]);
      told[0]?.([{ isIntersecting: true }]);
      told[1]?.([{ isIntersecting: true }]); told[1]?.([{ isIntersecting: false }]); // flew past
      await settle(200); await settle();
      expect(calls("articles.picture.fetch.v1")).toHaveLength(1);
    } finally { Reflect.deleteProperty(globalThis, "IntersectionObserver"); told = []; }
  });
});
