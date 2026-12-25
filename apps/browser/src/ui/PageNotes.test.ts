// The card a person sees when a page did not open: the reason, "Try again", and (for an engine other than Built-in) "Open in Built-in".
import { afterEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { FailedNote, SlowNote, StartingNote } from "./PageNotes";
import { SLOW_MS } from "../pageNotOpen";
import { pages } from "../pages";

let root: HTMLElement;
const mount = async (vnode: any) => {
  root = document.createElement("div"); document.body.appendChild(root);
  await act(() => { render(vnode, root); });
};
afterEach(() => { render(null, root); root.remove(); document.body.innerHTML = ""; });
const btn = (label: string) => [...document.body.querySelectorAll("button")].find((b) => b.textContent?.trim() === label);

describe("a page whose engine could not start", () => {
  const why = "macOS stopped the engine as it started. Download the engine again; if it keeps happening, use Built-in.";

  it("shows the reason in the page area and offers Try again and Built-in for this tab", async () => {
    const retry = vi.fn(), builtIn = vi.fn();
    await mount(h(FailedNote, { failed: why, engineName: "Chromium", offerBuiltIn: true, onRetry: retry, onBuiltIn: builtIn }));
    const text = document.body.textContent ?? "";
    expect(text).toContain("Chromium could not open this page");
    expect(text).toContain("macOS stopped the engine as it started");
    expect(text).toContain("Settings › Advanced › Browser engine");
    await act(async () => { btn("Try again")!.click(); });
    await act(async () => { btn("Open in Built-in")!.click(); });
    expect(retry).toHaveBeenCalledTimes(1);
    expect(builtIn).toHaveBeenCalledTimes(1);
  });

  it("does not offer Built-in for a page that failed in Built-in, and keeps the plain title for an ordinary failure", async () => {
    await mount(h(FailedNote, { failed: "The page could not load.", offerBuiltIn: false, onRetry: () => {}, onBuiltIn: () => {} }));
    expect(document.body.textContent).toContain("This page didn't open");
    expect(btn("Edit address")).toBeUndefined();
    expect(btn("Try again")).toBeDefined();
    expect(btn("Open in Built-in")).toBeUndefined();
  });

  it.each([
    ["net::ERR_NAME_NOT_RESOLVED", "shop.example can’t be found", "Check the spelling of the address"],
    ["net::ERR_INTERNET_DISCONNECTED", "This computer is offline", "Check the network"],
    ["net::ERR_CONNECTION_REFUSED", "shop.example didn’t answer", "Try again in a little while"],
    ["net::ERR_CERT_DATE_INVALID", "Mini didn’t open shop.example", "date and time are right"],
    ["net::ERR_CONNECTION_TIMED_OUT", "shop.example took too long", "Try again"],
  ])("tells an ordinary failure in plain words, with the engine's own folded away (%s)", async (code, title, todo) => {
    const retry = vi.fn(), edit = vi.fn(), url = "https://shop.example/a";
    await mount(h(FailedNote, { failed: `Could not open ${url}: ${code}`, url, offerBuiltIn: false, onRetry: retry, onBuiltIn: () => {}, onEditAddress: edit }));
    const card = document.querySelector(".page-note") as Element;
    expect(card.textContent).toContain(title);
    expect(card.querySelectorAll(".pn-say")[1]?.textContent).toContain(todo);
    expect([...card.querySelectorAll(".pn-say")].map((e) => e.textContent).join()).not.toContain("ERR_");
    expect(card.querySelector("details")?.open).toBe(false);
    expect(card.querySelector("details code")?.textContent).toContain(code);
    await act(async () => { btn("Edit address")?.click(); btn("Try again")?.click(); });
    expect(edit).toHaveBeenCalledOnce();
    expect(retry).toHaveBeenCalledOnce();
  });

  it("offers only the address where trying the same one again cannot help", async () => {
    await mount(h(FailedNote, { failed: "net::ERR_INVALID_URL", url: "https://x.test/", offerBuiltIn: false, onRetry: () => {}, onBuiltIn: () => {}, onEditAddress: () => {} }));
    expect([...document.body.querySelectorAll("button")].map((b) => b.textContent?.trim())).toEqual(["Edit address"]);
  });

  it("says that the first start is slow, instead of an empty page", async () => {
    await mount(h(StartingNote, { engineName: "Chromium" }));
    expect(document.body.textContent).toContain("Starting Chromium");
    expect(document.body.textContent).toContain("up to a minute");
  });
});

describe("a site that does not answer", () => {
  afterEach(() => { pages.value = {}; });
  const wait = (ago: number, unanswered = true) => act(async () => { pages.value = { t: { loading: true, ...(unanswered ? { unanswered } : {}), loadStart: Date.now() - ago } }; });
  const pause = () => act(() => new Promise<void>((done) => { setTimeout(done, 40); }));

  it("is said after a while, with Try again and Stop, and no longer once it answers", async () => {
    const retry = vi.fn(), stop = vi.fn();
    await wait(0);
    await mount(h(SlowNote, { tabId: "t", url: "https://www.slow.example/a", onRetry: retry, onStop: stop }));
    await pause();
    expect(root.textContent).toBe("");
    await wait(SLOW_MS - 10);
    await pause();
    expect(root.textContent).toContain("slow.example is taking a long time to open.");
    await act(async () => { btn("Try again")?.click(); btn("Stop")?.click(); });
    expect(retry).toHaveBeenCalledOnce();
    expect(stop).toHaveBeenCalledOnce();
    await wait(SLOW_MS, false);
    expect(root.textContent).toBe("");
  });

  it("leaves a stopped page with what happened, Try again and the address", async () => {
    await mount(h(FailedNote, { failed: "You stopped it before the site answered.", url: "https://slow.example/", offerBuiltIn: false, onRetry: () => {}, onBuiltIn: () => {}, onEditAddress: () => {} }));
    expect(document.body.textContent).toContain("You stopped this page");
    expect(btn("Try again")).toBeDefined();
    expect(btn("Edit address")).toBeDefined();
  });
});
