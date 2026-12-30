// Watch this page, over the watcher's real worker (test-support/watchHost.ts): what the form says back, what it sends, and what stops it.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";

const host = vi.hoisted(() => ({ now: null as unknown as ReturnType<typeof import("../test-support/watchHost").watchHost> }));
vi.mock("../mini", async (real) => ({ ...(await real<object>()), mini: new Proxy({}, { get: (_t, k) => (host.now?.mini as Record<PropertyKey, unknown> | undefined)?.[k] ?? (k === "on" ? () => () => {} : undefined) }) }));
const toasts = vi.hoisted(() => [] as { text: string; action?: { label: string; run(): void } }[]);
vi.mock("../live", async (real) => ({ ...(await real<object>()), quietToast: (text: string, action?: { label: string; run(): void }) => { toasts.push({ text, ...(action ? { action } : {}) }); } }));
vi.mock("../tabActions", () => ({ useOcclusion: () => {}, activate: vi.fn(), openToolTab: vi.fn() }));

import { pageHtml, watchHost } from "../test-support/watchHost";
import { askWatch, loadWatched, watchAsk, watched } from "../watchPages";
import { WatchDialog } from "./WatchDialog";

const URL_ = "https://shop.example/tickets";
let root: HTMLElement;
const settle = (ms = 0) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
const text = () => document.querySelector(".wd-form")?.textContent ?? "";
const button = (name: string | RegExp) => { const b = [...document.querySelectorAll<HTMLButtonElement>("button")].find((x) => { const n = x.getAttribute("aria-label") ?? x.textContent ?? ""; return typeof name === "string" ? n === name : name.test(n); }); if (!b) throw new Error(`no ${name}`); return b; };
const press = async (name: string | RegExp) => { await act(async () => { button(name).click(); }); await settle(400); };
const words = () => document.querySelector("textarea") as HTMLTextAreaElement;
const type = async (v: string) => { await act(async () => { words().value = v; words().dispatchEvent(new Event("input", { bubbles: true })); }); await settle(400); };
const open = async (ask: Parameters<typeof askWatch>[0] = { url: URL_, title: "Tickets", tabId: undefined }) => { await act(async () => { askWatch(ask); render(h(WatchDialog, {}), root); }); await settle(400); };

beforeEach(async () => {
  vi.useFakeTimers({ now: new Date(2026, 11, 24, 9, 0) });
  host.now = watchHost(); toasts.length = 0; watchAsk.value = null;
  root = document.body.appendChild(document.createElement("div"));
  await loadWatched();
});
afterEach(() => { render(null, root); root.remove(); document.body.innerHTML = ""; vi.useRealTimers(); });

describe("setting a watch up", () => {
  it("needs no words and no choices: one press watches for anything new, every hour, for three months", async () => {
    await open();
    expect(document.activeElement).toBe(words());
    expect(text()).toContain("Mini can read this page. It tells you what is new from now on.");
    await press("Watch page");
    expect(watchAsk.value).toBeNull();
    expect(watched.value).toMatchObject([{ url: URL_, title: "Tickets", ask: "", every: 60, once: false, }]);
    expect(Math.round(((watched.value[0]?.until ?? 0) - Date.now()) / 86_400_000)).toBe(90);
    expect(toasts.at(-1)?.text).toBe("Watching “Tickets”. Mini checks it every hour and tells you in the summary at 9:00 AM.");
    // The first check, from which changes are counted, ran behind the form.
    await loadWatched();
    expect(watched.value[0]?.lastOkAt).toBeDefined();
    await act(async () => { toasts.at(-1)?.action?.run(); });
    await settle(50);
    expect(watched.value).toEqual([]);
  });
  it("brings into sight what stopped it, which is said at the end", async () => {
    const seen: string[] = [];
    const look = vi.spyOn(Element.prototype, "scrollIntoView").mockImplementation(function (this: Element) { seen.push(this.textContent ?? ""); });
    try {
      await open(); host.now.state.fail.add("browser.watch.create.v1");
      await press("Watch page");
      expect(seen.some((s) => s.includes("The host did not answer."))).toBe(true);
    } finally { look.mockRestore(); }
  });
  it("asks the site once, however long the person types", async () => {
    await open();
    await type("when it says “Book now”");
    expect(text()).toContain("Not on the page now. Mini tells you when it appears.");
    await type("when it says “Sold out”");
    expect(text()).toContain("The page says this already.");
    expect(document.querySelector(".wd-q")?.textContent).toBe("Sold out");
    expect(host.now.did("try")).toHaveLength(1);
  });
  it("offers what the page suggests, and a turned-round question in one press", async () => {
    await open();
    await press("When “Sold out” is gone");
    expect(words().value).toBe("When “Sold out” is gone");
    expect(text()).toContain("It’s on the page now. Mini tells you when it’s gone.");
    await type("when “Late show” is gone");
    expect(text()).toContain("isn’t on the page now, so there is nothing to wait for");
    await press("When it says “Late show”");
    expect(words().value).toBe("When it says “Late show”");
  });
  it("waits for the words between the quotes, with the cursor there", async () => {
    await open();
    await press("When it says certain words");
    expect(words().value).toBe("When it says “”");
    expect(words().selectionStart).toBe("When it says “".length);
    expect(button("Watch page").disabled).toBe(true);
  });
  it("says what it can't do and offers what is left of the sentence", async () => {
    await open();
    await type("buy it when it says “Book now”");
    expect(text()).toContain("It can’t buy, book or send anything for you.");
    expect(button("Watch page").disabled).toBe(true);
    await press("When it says “Book now”");
    expect(button("Watch page").disabled).toBe(false);
  });
  it("sets the pace, the time of day and how often it tells", async () => {
    await open();
    await type("when it says “Book now”");
    expect(document.querySelector("input[type=time]")).toBeNull();
    await press("Day");
    const at = document.querySelector<HTMLInputElement>("input[type=time]") as HTMLInputElement;
    await act(async () => { at.value = "08:00"; at.dispatchEvent(new Event("input", { bubbles: true })); });
    await press("Every time");
    await act(async () => { words().dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true })); });
    await settle(50);
    expect(watched.value).toMatchObject([{ every: 1440, at: "08:00", once: false, when: "every day at 08:00" }]);
  });
  it("says where the person will hear of it when notifications are off, with the way to turn them on", async () => {
    host.now.state.outside = false;
    await open();
    await press("Watch page");
    expect(toasts.at(-1)).toMatchObject({ text: expect.stringContaining("Notifications are off, so you’ll hear about it only inside Mini."), action: { label: "Turn on" } });
    toasts.at(-1)?.action?.run();
    expect(host.now.opened).toEqual([{ app: "core", view: "settings", params: { section: "notifications", row: "show-notifications" } }]);
  });
  it("asks for the address when no page is open", async () => {
    await open({ url: "" });
    const at = document.querySelector<HTMLInputElement>("input[type=text], input:not([type])") as HTMLInputElement;
    expect(button("Watch page").disabled).toBe(true);
    await act(async () => { at.value = "shop.example/tickets"; at.dispatchEvent(new Event("input", { bubbles: true })); });
    await settle(800);
    await press("Watch page");
    expect(watched.value.map((w) => w.url)).toEqual([URL_]);
  });
});

describe("new posts", () => {
  it("asks nothing again of someone who pressed Follow this site", async () => {
    host.now.state.site = { body: pageHtml("<main><h1>News</h1><article><h2><a href='/p/3'>Third letter</a></h2></article><article><h2><a href='/p/2'>Second letter</a></h2></article><article><h2><a href='/p/1'>First letter</a></h2></article></main>") };
    await open({ url: "https://hall.example/news", title: "News", tabId: undefined, ask: "When there are new posts" });
    expect(document.querySelector("[role=dialog]")?.getAttribute("aria-label") ?? text()).toContain("Follow this site");
    expect(words()).toBeNull();
    expect(document.activeElement?.textContent).toBe("Follow");
    await press("Follow");
    expect(host.now.did("create")).toMatchObject([{ ask: "When there are new posts" }]);
  });
  const blog = (inner: string) => ({ body: `<html><head><title>Harbour Notes</title></head><body><main><h1>Blog</h1>${inner}</main></body></html>` });
  const letters = [3, 2, 1].map((n) => `<article><h2><a href="/blog/letter-${n}-from-the-harbour">Letter ${n} from the harbour</a></h2><p>A few first lines about the boats that came in and the weather over the bay.</p></article>`).join("");
  it("are offered on a page that lists posts, with the newest one it goes by", async () => {
    host.now.state.site = blog(letters);
    await open({ url: "https://notes.example/blog", title: "Harbour Notes" });
    await press("When there are new posts");
    expect(text()).toContain("Mini tells you of new posts here from now on. The newest is:");
    expect(document.querySelector(".wd-q")?.textContent).toBe("Letter 3 from the harbour");
    expect(host.now.did("try")).toHaveLength(1);
    await press("Watch page");
    expect(watched.value).toMatchObject([{ rule: { kind: "posts" }, tell: "summary", once: false }]);
    expect(host.now.did("create")).toMatchObject([{ ask: "When there are new posts", tell: "summary" }]);
  });
  it("are not offered elsewhere, and asked for there the form looks once and says that there are none", async () => {
    await open();
    expect(text()).not.toContain("When there are new posts");
    await type("when there are new jobs");
    await settle(400);
    expect(text()).toContain("Mini finds no list of posts on this page, and no feed.");
    expect(button("Watch page").disabled).toBe(true);
    expect(host.now.did("try")).toHaveLength(2);
    await press("When anything changes");
    expect(button("Watch page").disabled).toBe(false);
  });
});

describe("a page Mini can't watch", () => {
  it.each([
    ["needs a sign-in", { status: 401, body: "" }, "This page needs a sign-in, and Mini checks pages without yours.", true],
    ["is gone", { status: 404, body: "" }, "There is no page at this address any more.", true],
    ["is down for now", { status: 503, body: "" }, "You can still watch it, and Mini keeps trying.", false],
  ])("%s", async (_name, site, says, stops) => {
    host.now.state.site = site;
    await open();
    expect(text()).toContain(says);
    expect(button("Watch page").disabled).toBe(stops);
  });
  it("is refused when it is on the person's own network", async () => {
    await open({ url: "http://192.168.1.1/admin", title: "Router" });
    expect(text()).toContain("Mini can only watch pages on the public web.");
    expect(button("Watch page").disabled).toBe(true);
  });
});

describe("words only a reader can check", () => {
  const ASK = "when tickets go on sale";
  it("need an AI service: without one the form offers words that need none", async () => {
    await open();
    await type(ASK);
    expect(text()).toContain("Mini can’t tell this without an AI service.");
    expect(button("Watch page").disabled).toBe(true);
    await press("When it says “Buy tickets”");
    expect(button("Watch page").disabled).toBe(false);
  });
  it("send nothing before the yes, and answer for this moment right after it", async () => {
    const asked = vi.fn(() => ({ answer: "no", line: null }));
    host.now.state.model = asked;
    await open();
    await type(ASK);
    expect(text()).toContain("Your AI service has to read the page for this.");
    await press("Watch page");
    expect(text()).toContain("Tick this first");
    expect([asked.mock.calls.length, watched.value.length]).toEqual([0, 0]);
    await act(async () => { document.querySelector<HTMLInputElement>(".wd-yes input")?.click(); });
    await settle(400);
    expect(asked).toHaveBeenCalledTimes(1);
    expect(text()).toContain("Not yet. Mini tells you when it is.");
    // Other words are another question: nothing is sent for them until asked.
    await type(`${ASK} again`);
    expect(asked).toHaveBeenCalledTimes(1);
    await press("See what it finds now");
    expect(asked).toHaveBeenCalledTimes(2);
    await press("Watch page");
    expect(watched.value).toMatchObject([{ allowModel: true, rule: { kind: "meaning" }, once: true }]);
  });
  it("say so when the service can't tell, with better words", async () => {
    host.now.state.model = () => ({ answer: "unsure", line: null });
    await open();
    await type(ASK);
    await act(async () => { document.querySelector<HTMLInputElement>(".wd-yes input")?.click(); });
    await settle(400);
    expect(text()).toContain("couldn’t tell from this page");
    expect(button("When “Sold out” is gone")).toBeTruthy();
  });
});

describe("when the person hears", () => {
  const foot = () => [...document.querySelectorAll("button")].find((b) => b.textContent?.startsWith("More options"))?.textContent ?? document.querySelector(".wd-form")?.textContent ?? "";
  it("is right away for certain words, and in the summary for anything new, and says so before it starts", async () => {
    await open();
    expect(foot()).toContain("Tells you in the summary at 9:00 AM, every time.");
    await type("when it says “Book now”");
    expect(foot()).toContain("Tells you right away, once.");
    expect(text()).toContain("Between 10:00 PM and 8:00 AM Mini waits.");
    await press("Watch page");
    expect(watched.value).toMatchObject([{ tell: "notice" }]);
  });
  it("is the person's to pick", async () => {
    await open();
    await press("Right away");
    await press("Watch page");
    expect(watched.value).toMatchObject([{ tell: "notice" }]);
    await open({ url: URL_, watch: watched.value[0] });
    await press("In the daily summary");
    await press("Save");
    expect(watched.value).toMatchObject([{ tell: "summary" }]);
  });
});

describe("changing a watch", () => {
  it("keeps what was not touched, also its last day, and shows what the checks found", async () => {
    await open();
    await press("Watch page");
    const was = watched.value[0];
    if (!was) throw new Error("no watch");
    host.now.state.site = { body: pageHtml("<p>An extra show was added on Friday</p>") };
    await act(async () => { await vi.advanceTimersByTimeAsync(80 * 60_000); await host.now.tick(); await loadWatched(); });
    await open({ url: was.url, title: was.title, watch: watched.value[0] });
    expect(document.querySelector("[role=dialog]")?.textContent).toContain("Edit watch");
    expect(document.querySelector(".wd-checks")?.textContent).toMatch(/Found something.*An extra show was added on Friday.*First look/);
    await press("Week");
    await press("Save");
    expect(watched.value).toMatchObject([{ id: was.id, every: 10_080, once: false, until: was.until, ask: "" }]);
  });
  it("can change the address too, for a page that is somewhere else now", async () => {
    await open();
    await press("Watch page");
    await open({ url: "", watch: watched.value[0] });
    const field = document.querySelector<HTMLInputElement>("[role=dialog] input") as HTMLInputElement;
    expect(field.value).toBe(watched.value[0]?.url);
    await act(async () => { field.value = "hall.example/new"; field.dispatchEvent(new Event("input", { bubbles: true })); await vi.advanceTimersByTimeAsync(1000); });
    await press("Save");
    expect(watched.value).toMatchObject([{ url: "https://hall.example/new" }]);
  });
  it("keeps the form open, with what was typed, when it could not be saved", async () => {
    host.now.state.fail.add("browser.watch.create.v1");
    await open();
    await type("when it says “Book now”");
    await press("Watch page");
    expect(document.querySelector("[role=alert]")?.textContent).toContain("The host did not answer.");
    expect(words().value).toBe("when it says “Book now”");
  });
});
