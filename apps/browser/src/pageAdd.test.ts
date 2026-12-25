// "Add from this page…", the live half: one thing goes straight to its form, several open the list, and nothing says so. The page's
// answers are stand-ins; the scripts themselves are run in their own tests.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { signal } from "@preact/signals";

const { list, evalIn, toast, send, request } = vi.hoisted(() => ({ list: vi.fn(), evalIn: vi.fn(), toast: vi.fn(), send: vi.fn(), request: vi.fn() }));
const pages = signal<Record<string, Record<string, unknown>>>({}), settings = signal<Record<string, unknown>>({});
const tabs = signal<{ activeId: string; tabs: Record<string, unknown>[] }>({ activeId: "a", tabs: [] });
vi.mock("./state", () => ({ tabs, settings }));
vi.mock("./pages", () => ({ pages, evalIn, engineInfoOfTab: () => undefined }));
vi.mock("./live", () => ({ quietToast: toast }));
vi.mock("./recipeThis", () => ({ recipesFor: vi.fn() }));
vi.mock("./mini", () => ({ mini: { context: { workspace: "w" }, actions: { list }, intents: { send }, request, on: () => () => {} }, isVisible: () => true }));
const { lookForSchedule } = await import("./pageDates"), { addFromPage, mayAdd, offersTab, handed } = await import("./offersOpen");
const { pageDatesScript } = await import("./core/pageDatesScript"), { pageBookingScript } = await import("./core/pageBookingScript"), { pageOffersScript } = await import("./core/pageOffersScript");

const URL = "https://hall.example/spring";
const show = (over = {}) => { const t = { id: "a", url: URL, title: "Harbour Hall", ...over }; tabs.value = { activeId: "a", tabs: [t] }; return t; };
const installed = async (...apps: string[]) => {
  list.mockResolvedValue(apps.map((a) => ({ id: `${a}.x.v1`, appId: `dev.mini.${a}` })));
  request.mockResolvedValue(apps.map((a) => ({ id: `dev.mini.${a}`, version: "99.0.0", name: a })));
  await lookForSchedule(-1);
};
const DAY = [{ text: "Spring fair, 12 March 2099" }], FLIGHT = [{ "@type": "FlightReservation", reservationNumber: "HX7K2P", reservationFor: { "@type": "Flight", flightNumber: "AI 121", departureTime: "2099-05-14T22:40:00+05:30" } }];
const RECIPE = { "@type": "Recipe", name: "Lemon tart", recipeIngredient: ["4 lemons"] };
/** What each script of the page answers. */
const page = (o: { lines?: unknown[]; bookings?: unknown[]; things?: unknown[]; url?: string } = {}) => evalIn.mockImplementation(async (_id: string, script: string) => {
  const url = o.url ?? URL;
  return script === pageDatesScript() ? { url, lines: o.lines ?? [], ld: [], items: [], links: [] } : script === pageBookingScript() ? { url, things: o.bookings ?? [], lines: [] }
    : script === pageOffersScript() ? { v: 1, url, title: "Harbour Hall", things: o.things ?? [] } : null;
});
const sent = () => send.mock.calls.map(([r]) => r.intent);

beforeEach(async () => {
  for (const f of [list, evalIn, toast, send, request]) f.mockReset();
  send.mockResolvedValue({ ok: true, status: "opened", handler: "x/y" });
  pages.value = { a: { wvId: "w", loading: false, loadCompletion: 1 } }; settings.value = {}; offersTab.value = null; handed.list = undefined;
  show(); page(); await installed("schedule", "trips", "cookbook");
});

describe("one thing goes straight to its form", () => {
  it("dates to Schedule and a booking to Trips, without the Labs switch and with the page read once for each", async () => {
    page({ lines: DAY }); await addFromPage("a");
    expect(send).toHaveBeenCalledExactlyOnceWith({ intent: "pick.dates", data: { title: "Harbour Hall", url: URL, events: [], lines: DAY, back: { view: "main", params: { url: URL } } } });
    expect(evalIn).toHaveBeenCalledTimes(2);
    page({ bookings: FLIGHT, lines: [{ text: "Departs 14 May 2099" }] }); await addFromPage("a");
    expect(sent()).toEqual(["pick.dates", "pick.booking"]);
    expect(send.mock.calls[1]?.[0].data).toMatchObject({ url: URL, bookings: [{ title: "Flight AI 121", code: "HX7K2P" }] });
    expect(JSON.stringify(send.mock.calls[1])).not.toContain('"own"');
    expect(offersTab.value).toBeNull(); expect(toast).not.toHaveBeenCalled();
  });
  it("a kind of the Labs switch only with the switch on", async () => {
    page({ things: [RECIPE] }); await addFromPage("a");
    expect(send).not.toHaveBeenCalled(); expect(toast).toHaveBeenCalledWith("Nothing to add was found on this page. Mini looks for dates and bookings.");
    settings.value = { labsPageOffers: true }; await addFromPage("a");
    expect(send).toHaveBeenCalledOnce(); expect(send.mock.calls[0]?.[0]).toMatchObject({ intent: "share.text", choose: true });
    expect(offersTab.value).toBeNull();
  });
  it("but to the list when no app here takes it, or none answers", async () => {
    settings.value = { labsPageOffers: true }; page({ things: [RECIPE] });
    await installed("schedule"); await addFromPage("a");
    expect(send).not.toHaveBeenCalled(); expect(offersTab.value).toBe("a"); expect(handed.list?.read.state).toBe("ready");
    offersTab.value = null; await installed("cookbook"); send.mockResolvedValue({ ok: false, status: "none" }); await addFromPage("a");
    expect(offersTab.value).toBe("a");
  });
  it("and stays closed when the person closes the chooser", async () => {
    settings.value = { labsPageOffers: true }; page({ things: [RECIPE] }); send.mockResolvedValue({ ok: false, status: "cancelled" });
    await addFromPage("a"); expect(offersTab.value).toBeNull(); expect(toast).not.toHaveBeenCalled();
  });
});

it("opens the list with what was read when there are several things, and sends nothing", async () => {
  page({ bookings: FLIGHT, lines: DAY }); await addFromPage("a");
  expect(offersTab.value).toBe("a"); expect(send).not.toHaveBeenCalled();
  expect(handed.list?.read).toMatchObject({ state: "ready", booking: { bookings: [{ title: "Flight AI 121" }] }, dates: { lines: DAY } });
});

describe("what is refused", () => {
  it("asks a page only for what an app here can take", async () => {
    await installed("trips"); page({ lines: DAY }); await addFromPage("a");
    expect(evalIn.mock.calls.map((c) => c[1])).toEqual([pageBookingScript()]);
    expect(toast).toHaveBeenCalledWith("Nothing to add was found on this page. Mini looks for bookings.");
  });
  it("a private tab is not read: without the switch it says so, with it the list only copies", async () => {
    show({ private: true }); await addFromPage("a");
    expect(toast).toHaveBeenCalledExactlyOnceWith("Private pages are not shared with other apps.");
    settings.value = { labsPageOffers: true }; await addFromPage("a");
    expect(offersTab.value).toBe("a"); expect(handed.list).toBeUndefined(); expect(evalIn).not.toHaveBeenCalled(); expect(send).not.toHaveBeenCalled();
  });
  it("an agent's tab, and one an agent takes while the page is read", async () => {
    show({ agent: true }); await addFromPage("a"); expect(evalIn).not.toHaveBeenCalled();
    show(); evalIn.mockImplementation(async () => { show({ agent: true }); return { url: URL, lines: DAY }; }); await addFromPage("a");
    expect(send).not.toHaveBeenCalled(); expect(offersTab.value).toBeNull();
  });
  it.each([
    [() => { evalIn.mockRejectedValue(new Error("x")); }, "Mini couldn’t read this page. Try again in a moment."],
    [() => { pages.value = { a: { wvId: "w", loading: true } }; }, "Wait for this page to finish loading, then try again."],
    [() => { page({ lines: DAY, url: "https://other.example/" }); }, "The page or workspace changed. Select the content again."],
    [() => { evalIn.mockImplementation(async () => { pages.value = { a: { wvId: "w", loading: false, loadCompletion: 2 } }; return { url: URL, lines: DAY }; }); }, "The page or workspace changed. Select the content again."],
    [() => { page({ lines: DAY }); send.mockResolvedValue({ ok: false, status: "error" }); }, "Mini couldn’t open Schedule. Try again."],
  ])("says what happened (%#)", async (set, said) => { set(); await addFromPage("a"); expect(toast).toHaveBeenCalledExactlyOnceWith(said); expect(offersTab.value).toBeNull(); });
  it("is offered while Schedule, Trips or the Labs switch is here, never for an agent's tab, and in a private one only with the switch", async () => {
    const on = (t = {}) => mayAdd(show(t) as never, { loading: false } as never, undefined);
    expect(on()).toBe(true); expect(on({ agent: true })).toBe(false); expect(on({ private: true })).toBe(false);
    await installed(); expect(on()).toBe(false);
    settings.value = { labsPageOffers: true }; expect(on()).toBe(true); expect(on({ private: true })).toBe(true); expect(on({ agent: true })).toBe(false);
  });
});
