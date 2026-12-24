// @vitest-environment happy-dom
// A live card in a window of its own (Labs, `labs.sitecards`, off): how it gets there (Expand, a drag, the tab's menu), what the two
// windows say to each other, and everything that takes it away. The desktop is what the page posts to it.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { lockedNow, presenting } from "../../state/audience";
import { FLOAT_CHANNEL, floatSize, floatSupported, readFloatAsk, readFloatTold } from "../../state/floatCard";
import { receiveLiveCardClosed } from "../../state/floatClosed";
import { labSiteCards } from "../../state/labSignals";
import { sidebarEntries } from "../../state/sidebar";
import type { SbEntry } from "../../state/sidebarModel";
import type { LiveCard } from "../../state/siteCard";
import { apps } from "../../state/store";

vi.mock("./commands", () => ({ sidebarCommand: vi.fn(async () => ({ ok: true })), sidebarQuery: vi.fn(async () => null) }));
import { sidebarCommand, sidebarQuery } from "./commands";

// happy-dom has no BroadcastChannel; Node's never talks to itself, as in a browser.
class Channel { static all = new Set<Channel>(); onmessage: ((m: { data: unknown }) => void) | null = null; constructor(readonly name: string) { Channel.all.add(this); }
  postMessage(data: unknown) { const d = structuredClone(data); for (const c of Channel.all) if (c !== this && c.name === this.name) queueMicrotask(() => c.onmessage?.({ data: d })); } close() { Channel.all.delete(this); } }
vi.stubGlobal("BroadcastChannel", Channel);
const { dragCardOut, floatCard, floated, stopFloating } = await import("./floatCard");
const { EntryMenu } = await import("./rows");
const { LiveCardWindow } = await import("../../pages/livecard/LiveCardWindow");

const tab = (over: Partial<SbEntry> = {}): SbEntry => ({ appId: "dev.mini.browser", id: "t1", kind: "tab", title: "Your order", url: "https://shop.example/orders/9", ...over });
const live = (title: string, over = {}) => ({ ok: true, card: { state: "live", name: "My order", at: Date.now(), data: { kind: "list", items: [{ title, subtitle: "Status" }] }, ...over } });
const facts: LiveCard = { name: "My order", at: 0, kept: false, note: "", data: { kind: "list", items: [{ title: "On the way" }] } };
const G = window as unknown as { __MINI__?: unknown; ipc?: unknown };
let posted: { type: string; [k: string]: unknown }[] = [], card: Channel, heard: { t: string; site?: string; raw?: unknown }[] = [];
const said = (type: string) => posted.filter((p) => p.type === type);
const wait = (ms = 5) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
const root = document.createElement("div"), page = document.createElement("div");
document.body.append(root, page);
const item = (w: string) => [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find((r) => r.textContent?.includes(w));
const menu = (e: SbEntry) => act(() => render(h(EntryMenu, { m: { e, x: 1, y: 1 }, onClose: () => {}, onSnooze: () => {} }), root));

beforeEach(() => {
  vi.useFakeTimers(); vi.setSystemTime(1_700_000_000_000);
  posted = []; heard = [];
  G.__MINI__ = { desktop: true, liveCard: true, environment: { kind: "local" } }; G.ipc = { postMessage: (s: string) => posted.push(JSON.parse(s)) };
  apps.value = [{ id: "dev.mini.browser", enabled: true, scope: { kind: "local" }, manifest: { name: "Browser", capabilities: [], views: [{ id: "main" }] } }] as never;
  labSiteCards.value = true; sidebarEntries.value = [tab()];
  card = new Channel(FLOAT_CHANNEL); card.onmessage = (m) => heard.push(m.data as never);
  vi.mocked(sidebarQuery).mockReset().mockResolvedValue(live("On the way")); vi.mocked(sidebarCommand).mockClear();
});
afterEach(async () => { act(() => { stopFloating(); render(null, root); render(null, page); }); await wait(); card.close(); labSiteCards.value = false; presenting.value = false; sidebarEntries.value = []; delete G.__MINI__; delete G.ipc; vi.useRealTimers(); });

describe("getting there", () => {
  it("opens from the tab's menu at the size of the card, and closes from there", async () => {
    menu(tab()); act(() => item("Open its card in a window")?.click()); await wait();
    expect(said("livecard.open")).toEqual([{ type: "livecard.open", w: 260, h: 96 }]);
    expect(floated.value).toEqual({ id: "t1" });
    menu(tab()); act(() => item("Close its card's window")?.click()); await wait();
    expect(said("livecard.close")).toHaveLength(1);
    expect(heard.at(-1)).toEqual({ t: "bye" });
  });
  it("says so when the page has no card, and opens nothing", async () => {
    vi.mocked(sidebarQuery).mockResolvedValue({ ok: true, card: null });
    await floatCard(tab());
    expect(said("livecard.open")).toEqual([]);
    expect(floated.value).toBeNull();
  });
  it("is not offered for a private tab, with the lab off, or by a desktop that cannot", () => {
    menu(tab({ private: true })); expect(item("in a window")).toBeUndefined();
    labSiteCards.value = false; menu(tab()); expect(item("in a window")).toBeUndefined();
    labSiteCards.value = true;
    for (const m of [{ desktop: true }, { desktop: true, liveCard: true, environment: { kind: "remote" } }]) { G.__MINI__ = m; expect(floatSupported()).toBe(false); }
    delete G.__MINI__; expect(floatSupported()).toBe(true);
  });
  it("follows the pointer when it is dragged out, until let go", () => {
    const box = document.createElement("div"); root.append(box);
    box.getBoundingClientRect = () => ({ left: 100, top: 50, width: 130, height: 60 }) as DOMRect;
    const leave = vi.fn(), ev = (type: string, x: number, y: number, buttons = 1) => new MouseEvent(type, { clientX: x, clientY: y, button: 0, buttons, bubbles: true });
    box.addEventListener("pointerdown", (d) => dragCardOut(tab(), facts, d as PointerEvent, leave));
    box.dispatchEvent(ev("pointerdown", 110, 60));
    window.dispatchEvent(ev("pointermove", 112, 61));
    expect(posted).toEqual([]);
    window.dispatchEvent(ev("pointermove", 140, 80));
    expect(leave).toHaveBeenCalledOnce();
    // Held where it was pressed, in the window's own size (twice as wide as in the hover card).
    expect(said("livecard.open")).toEqual([{ type: "livecard.open", w: 260, h: 96, held: { x: 20, y: 20 } }]);
    vi.advanceTimersByTime(20);
    window.dispatchEvent(ev("pointermove", 900, 80));
    window.dispatchEvent(ev("pointerup", 900, 80, 0));
    window.dispatchEvent(ev("pointermove", 910, 90));
    expect(said("livecard.drop")).toHaveLength(1);
    expect(posted.at(-1)?.type).toBe("livecard.drop");
    expect(floated.value).toEqual({ id: "t1" });
    box.remove();
  });
});

describe("while it is open", () => {
  beforeEach(async () => { await floatCard(tab()); await wait(); posted = []; heard = []; });
  it("answers each ask with the page as it is now, and keeps the page awake", async () => {
    vi.mocked(sidebarQuery).mockResolvedValue(live("Delivered"));
    card.postMessage({ t: "ask" }); await wait();
    expect(heard).toHaveLength(1);
    expect(heard[0]).toMatchObject({ t: "card", site: "shop.example", raw: { card: { data: { items: [{ title: "Delivered" }] } } } });
    expect(vi.mocked(sidebarQuery).mock.lastCall?.[2]).toEqual({ id: "t1", action: "site:card", inSight: true });
  });
  it("opens the page in the main window", async () => {
    card.postMessage({ t: "open" }); await wait();
    expect(posted).toEqual([{ type: "window", op: "showMain" }]);
    expect(vi.mocked(sidebarCommand).mock.calls[0]?.slice(1)).toEqual(["activate"]);
  });
  it("is gone while Mini presents, and comes back to its place", async () => {
    act(() => { presenting.value = true; }); await wait();
    expect(posted).toEqual([{ type: "livecard.close" }]);
    expect(heard).toEqual([{ t: "hide" }]);
    card.postMessage({ t: "ask" }); await wait();
    expect(heard.at(-1)).toEqual({ t: "hide" });
    act(() => { presenting.value = false; }); await wait();
    expect(posted.at(-1)).toMatchObject({ type: "livecard.open", back: true });
    expect(lockedNow.value).toBe(false);
  });
  it.each([
    ["its button", () => card.postMessage({ t: "close" })],
    ["the window closed", () => { receiveLiveCardClosed(); }],
    ["the tab closed", () => { sidebarEntries.value = []; }],
    ["the tab turned private", () => { sidebarEntries.value = [tab({ private: true })]; }],
    ["the lab went off", () => { labSiteCards.value = false; }],
    ["the page has no card now", () => { vi.mocked(sidebarQuery).mockResolvedValue({ ok: true, card: null }); card.postMessage({ t: "ask" }); }],
  ])("ends: %s", async (_, end) => {
    act(end); await wait();
    expect(floated.value).toBeNull();
    expect(said("livecard.close").length).toBeGreaterThan(0);
  });
  it("keeps what it shows when the Browser is busy", async () => {
    vi.mocked(sidebarQuery).mockResolvedValue(null);
    card.postMessage({ t: "ask" }); await wait();
    expect(floated.value).not.toBeNull();
    expect(heard).toEqual([{ t: "card", site: "shop.example", raw: null }]);
  });
});

describe("the card's window", () => {
  // The shell's side of the channel is this test's.
  let others: Set<Channel>;
  beforeEach(() => { others = Channel.all; Channel.all = new Set([card]); });
  afterEach(() => { act(() => render(null, page)); Channel.all = others; });
  const show = async () => { act(() => render(h(LiveCardWindow, {}), page)); await wait(); };
  const button = (l: string) => page.querySelector<HTMLElement>(`button[aria-label="${l}"]`);
  it("asks, draws what it is told with no title bar of its own, and says what is pressed", async () => {
    await show();
    expect(heard).toEqual([{ t: "ask" }]);
    card.postMessage({ t: "card", site: "shop.example", raw: live("On the way") }); await wait();
    expect(page.textContent).toContain("On the way");
    expect(page.querySelector("header")).toBeNull();
    button("Open the page")?.click(); await wait();
    expect(heard.at(-1)).toEqual({ t: "open" });
    button("Close")?.click(); await wait();
    expect(heard.at(-1)).toEqual({ t: "close" });
    expect(posted.at(-1)).toEqual({ type: "window", op: "close" });
  });
  it("moves with a press anywhere but on a button, and opens the page on a double press", async () => {
    G.__MINI__ = { desktop: true, platform: "macos" };
    await show();
    const press = (el: Element | null, detail = 1) => el?.dispatchEvent(new MouseEvent("mousedown", { button: 0, detail, bubbles: true }));
    press(button("Close")); expect(posted).toEqual([]);
    press(page.querySelector(".lcw-body")); expect(posted).toEqual([{ type: "window", op: "startDrag" }]);
    press(page.querySelector(".lcw-body"), 2); await wait();
    expect(heard.at(-1)).toEqual({ t: "open" });
  });
  it("shows the page's own parts edge to edge", async () => {
    await show();
    const copy = { v: 1, w: 200, h: 80, bg: "rgb(10, 20, 30)", styles: [{ color: "rgb(255, 255, 255)" }], root: { s: 0, c: ["42 online"] } };
    card.postMessage({ t: "card", site: "shop.example", raw: live("42 online", { copies: [copy] }) }); await wait();
    const part = page.querySelector<HTMLElement>(".mini-pagecopy");
    expect(part?.shadowRoot?.textContent).toContain("42 online");
    expect(page.querySelector<HTMLElement>(".lcw")?.style.background).toContain("rgb(10, 20, 30)");
  });
  it("draws nothing while hidden, and goes away on goodbye or when nobody answers", async () => {
    await show();
    card.postMessage({ t: "card", site: "shop.example", raw: live("On the way") }); await wait();
    card.postMessage({ t: "hide" }); await wait();
    expect(page.textContent).not.toContain("On the way");
    expect(posted).toEqual([]);
    await wait(30_000);
    expect(posted.at(-1)).toEqual({ type: "window", op: "close" });
    posted = [];
    card.postMessage({ t: "bye" }); await wait();
    expect(posted).toEqual([{ type: "window", op: "close" }]);
  });
});

it("reads only messages of the shape it knows, and checks the card again", () => {
  for (const bad of [null, 1, "ask", { t: "run" }, { t: "card", raw: { card: { state: "live" } } }]) { expect(readFloatAsk(bad)).toBeNull(); expect(readFloatTold(bad)).toBeNull(); }
});
it("opens as large as its parts, within reason", () => {
  const with_ = (...s: [number, number][]) => floatSize({ ...facts, copies: s.map(([w, h_]) => ({ v: 1, w, h: h_, bg: "", styles: [], root: { s: 0 } })) } as unknown as LiveCard);
  expect(with_([320, 180])).toEqual({ w: 320, h: 180 });
  expect(with_([960, 400])).toEqual({ w: 480, h: 200 });
  expect(with_([100, 40])).toEqual({ w: 200, h: 80 });
  expect(with_([300, 100], [300, 100])).toEqual({ w: 300, h: 208 });
  expect(with_([300, 5000]).h).toBe(560);
});
