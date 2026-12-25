// "Add a booking to Trips", the live half: when it is offered, exactly what crosses, and what is refused.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { signal } from "@preact/signals";

const pages = signal<Record<string, Record<string, unknown>>>({});
const tabs = signal<{ activeId: string; tabs: Record<string, unknown>[] }>({ activeId: "a", tabs: [] });
const list = vi.fn<() => Promise<unknown>>(), send = vi.fn(), quietToast = vi.fn(), evalIn = vi.fn<(id: string, script: string) => Promise<unknown>>();
const context = { workspace: "w" };
vi.mock("./pages", () => ({ pages, evalIn }));
vi.mock("./state", () => ({ tabs }));
vi.mock("./live", () => ({ quietToast }));
vi.mock("./mini", () => ({ mini: { context, actions: { list }, intents: { send }, on: () => () => {} }, isVisible: () => true }));
vi.mock("./recipeThis", () => ({ recipesFor: vi.fn() }));
const D = await import("./pageDates"), P = await import("./pageBooking");

const URL = "https://air.example/trip";
const show = (over = {}) => { const t = { id: "a", url: URL, title: "Your trip", private: false, agent: false, ...over }; tabs.value = { activeId: "a", tabs: [t] }; return t; };
const FLIGHT = { "@type": "FlightReservation", reservationNumber: "HX7K2P", secret: "MARK", underName: { name: "MARK" }, reservationFor: { "@type": "Flight", flightNumber: "AI 121", departureTime: "2027-05-14T22:40:00+05:30" } };
const answer = (over = {}) => ({ url: URL, lang: "en", things: [FLIGHT], lines: ["Departs 22:40"], ...over });
const page = { loading: false };

beforeEach(async () => {
  context.workspace = "w";
  pages.value = { a: { wvId: "wv", loading: false, loadCompletion: 1 } };
  list.mockReset().mockResolvedValue([{ id: "trips.list.v1", appId: "dev.mini.trips" }]);
  send.mockReset().mockResolvedValue({ ok: true }); quietToast.mockReset(); evalIn.mockReset().mockResolvedValue(answer());
  show();
  await D.lookForSchedule(-1);
});

describe("when it is offered", () => {
  it("on a page of the person's own, while Trips is here", async () => {
    expect(D.canTakeBooking(show(), page, undefined)).toBe(true);
    expect(D.canTakeDates(show(), page, undefined)).toBe(false);
    for (const over of [{ agent: true }, { private: true }, { url: "mini://newtab" }]) expect(D.canTakeBooking(show(over), page, undefined)).toBe(false);
    list.mockResolvedValue([{ id: "x", appId: "dev.mini.schedule" }]);
    await D.lookForSchedule(-1);
    expect(D.canTakeBooking(show(), page, undefined)).toBe(false);
  });
});

describe("what crosses", () => {
  const booking = { type: "flight", title: "Flight AI 121", start: "2027-05-14T22:40+05:30", code: "HX7K2P" };
  it("is the page's title and address, its booking and the way back, and nothing else", async () => {
    await P.addPageBooking("a");
    expect(send).toHaveBeenCalledExactlyOnceWith({ intent: "pick.booking", data: { title: "Your trip", url: URL, bookings: [booking], lang: "en", back: { view: "main", params: { url: URL } } } });
    expect(JSON.stringify(send.mock.calls)).not.toContain("MARK");
    expect(quietToast).not.toHaveBeenCalled();
  });
  it("has the lines of the page only where its data leaves something open, without papers and cards", async () => {
    evalIn.mockResolvedValue(answer({ things: [{ ...FLIGHT, reservationNumber: undefined }], lines: ["Departs 22:40", "Passport M1234567", "4111 1111 1111 1111", "Booking code HX7K2P"] }));
    await P.addPageBooking("a");
    expect(send.mock.calls[0]?.[0].data.lines).toEqual(["Departs 22:40", "Booking code HX7K2P"]);
  });
  it("drops the query of an address that looks like it carries a sign-in, and says so", async () => {
    for (const [url, sent] of [[`${URL}?id=4#x`, { url: `${URL}?id=4` }], [`${URL}?access_token=abc123def456`, { url: URL, cut: true }]] as const) {
      show({ url }); evalIn.mockResolvedValue(answer({ url })); send.mockClear();
      await P.addPageBooking("a");
      expect(send.mock.calls[0]?.[0].data).toEqual({ title: "Your trip", ...sent, bookings: [booking], lang: "en", back: { view: "main", params: { url: sent.url } } });
    }
  });
});

describe("what is refused", () => {
  it("a private tab, before anything of it is read, and an agent's", async () => {
    show({ private: true });
    await P.addPageBooking("a");
    expect(quietToast).toHaveBeenCalledWith("Private pages are not shared with other apps.");
    show({ agent: true });
    await P.addPageBooking("a");
    expect(evalIn).not.toHaveBeenCalled();
    expect(send).not.toHaveBeenCalled();
  });
  it("a page that moved on while it was read", async () => {
    evalIn.mockImplementation(async () => { pages.value = { a: { wvId: "wv", loading: false, loadCompletion: 2 } }; return answer(); });
    await P.addPageBooking("a");
    expect(send).not.toHaveBeenCalled();
    evalIn.mockResolvedValue(answer({ url: "https://other.example/" }));
    await P.addPageBooking("a");
    expect(send).not.toHaveBeenCalled();
  });
  it.each([
    [() => { evalIn.mockResolvedValue(answer({ things: [], lines: [] })); }, "No booking was found on this page."],
    [() => { evalIn.mockRejectedValue(new Error("x")); }, "Mini couldn’t read this page. Try again in a moment."],
    [() => { pages.value = { a: { wvId: "wv", loading: true } }; }, "Wait for this page to finish loading, then try again."],
    [() => { send.mockResolvedValue({ ok: false, status: "none" }); }, "Update Trips in the Library to add bookings from a page."],
    [() => { send.mockResolvedValue({ ok: false, status: "error" }); }, "Mini couldn’t open Trips. Try again."],
  ])("says what happened (%#)", async (set, said) => {
    set();
    await P.addPageBooking("a");
    expect(quietToast).toHaveBeenCalledExactlyOnceWith(said);
  });
  it("closing the chooser says nothing", async () => {
    send.mockResolvedValue({ ok: false, status: "cancelled" });
    await P.addPageBooking("a");
    expect(quietToast).not.toHaveBeenCalled();
  });
});
