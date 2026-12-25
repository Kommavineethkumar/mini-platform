// "Add dates from this page", the live half: when it is offered, exactly what crosses, and what is refused.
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
const P = await import("./pageDates");

const URL = "https://acme.example/launch";
const show = (over = {}) => { const t = { id: "a", url: URL, title: "Spring launch", private: false, agent: false, ...over }; tabs.value = { activeId: "a", tabs: [t] }; return t; };
const answer = (over = {}) => ({ url: URL, lang: "en", written: "2026-12-20", ld: [JSON.stringify({ "@type": "Event", name: "Concert", startDate: "2027-03-12T19:00", secret: "MARK" })], items: [], links: [], lines: [{ text: "Doors 18:00, 12 March 2027", under: "Concert" }], ...over });
const page = { loading: false };

beforeEach(async () => {
  context.workspace = "w";
  pages.value = { a: { wvId: "wv", loading: false, loadCompletion: 1 } };
  list.mockReset().mockResolvedValue([{ id: "schedule.events.list.v1", appId: "dev.mini.schedule" }]);
  send.mockReset().mockResolvedValue({ ok: true }); quietToast.mockReset(); evalIn.mockReset().mockResolvedValue(answer());
  show();
  await P.lookForSchedule(-1);
});

describe("when it is offered", () => {
  it("on a page of the person's own, while Schedule is here", async () => {
    expect(P.canTakeDates(show(), page, undefined)).toBe(true);
    expect(P.canTakeDates(show({ agent: true }), page, undefined)).toBe(false);
    expect(P.canTakeDates(show({ private: true }), page, undefined)).toBe(false);
    expect(P.canTakeDates(show({ url: "mini://newtab" }), page, undefined)).toBe(false);
    expect(P.canTakeDates(show(), { loading: false, failed: "no" }, undefined)).toBe(false);
    expect(P.canTakeDates(show(), page, { features: { page: { evalReturnsValues: false } } } as never)).toBe(false);
    context.workspace = "other";
    expect(P.canTakeDates(show(), page, undefined)).toBe(false);
    list.mockResolvedValue([{ id: "x", appId: "dev.mini.notes" }]);
    await P.lookForSchedule(-1);
    expect(P.canTakeDates(show(), page, undefined)).toBe(false);
  });
});

describe("what crosses", () => {
  it("is the page's title and address, its dates and the way back, and nothing else", async () => {
    await P.addPageDates("a");
    expect(send).toHaveBeenCalledExactlyOnceWith({ intent: "pick.dates", data: {
      title: "Spring launch", url: URL, events: [{ title: "Concert", start: "2027-03-12T19:00" }], lines: [{ text: "Doors 18:00, 12 March 2027", under: "Concert" }], lang: "en", written: "2026-12-20", back: { view: "main", params: { url: URL } },
    } });
    expect(JSON.stringify(send.mock.calls)).not.toContain("MARK");
    expect(quietToast).not.toHaveBeenCalled();
  });
  it("keeps the query an event is found by, and drops one that looks like it carries a secret", async () => {
    for (const [url, sent] of [[`${URL}?id=4#dates`, `${URL}?id=4`], [`${URL}?access_token=abc123def456`, URL]] as const) {
      show({ url }); evalIn.mockResolvedValue(answer({ url })); send.mockClear();
      await P.addPageDates("a");
      expect(send.mock.calls[0]?.[0].data).toMatchObject({ url: sent, back: { params: { url: sent } } });
    }
    expect(P.datesToSend({ url: URL, title: "" }, { events: [{ title: "Gala", start: "2027-03-12", url: `${URL}/order?token=abc123def456` }, { title: "Tour", start: "2027-03-13", url: `${URL}?id=5` }], lines: [], url: URL, cut: false } as never).events.map((e) => e.url)).toEqual([`${URL}/order`, `${URL}?id=5`]);
  });
});

describe("what is refused", () => {
  it("a private tab, before anything of it is read, and an agent's", async () => {
    show({ private: true });
    await P.addPageDates("a");
    expect(quietToast).toHaveBeenCalledWith("Private pages are not shared with other apps.");
    show({ agent: true });
    await P.addPageDates("a");
    expect(evalIn).not.toHaveBeenCalled();
    expect(send).not.toHaveBeenCalled();
  });
  it("a page that moved on while it was read", async () => {
    evalIn.mockImplementation(async () => { pages.value = { a: { wvId: "wv", loading: false, loadCompletion: 2 } }; return answer(); });
    await P.addPageDates("a");
    expect(send).not.toHaveBeenCalled();
    evalIn.mockResolvedValue(answer({ url: "https://other.example/" }));
    await P.addPageDates("a");
    expect(send).not.toHaveBeenCalled();
  });
  it.each([
    [() => { evalIn.mockResolvedValue(answer({ ld: [], lines: [] })); }, "No dates were found on this page."],
    [() => { evalIn.mockRejectedValue(new Error("x")); }, "Mini couldn’t read this page. Try again in a moment."],
    [() => { pages.value = { a: { wvId: "wv", loading: true } }; }, "Wait for this page to finish loading, then try again."],
    [() => { send.mockResolvedValue({ ok: false, status: "none" }); }, "Add Schedule from the Library to keep dates from a page."],
    [() => { send.mockResolvedValue({ ok: false, status: "error" }); }, "Mini couldn’t open Schedule. Try again."],
  ])("says what happened (%#)", async (set, said) => {
    set();
    await P.addPageDates("a");
    expect(quietToast).toHaveBeenCalledExactlyOnceWith(said);
  });
  it("closing the chooser says nothing", async () => {
    send.mockResolvedValue({ ok: false, status: "cancelled" });
    await P.addPageDates("a");
    expect(quietToast).not.toHaveBeenCalled();
  });
});
