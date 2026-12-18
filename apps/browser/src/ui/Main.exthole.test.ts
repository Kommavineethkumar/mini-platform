// The extension-shaped hole (Labs) in the Browser: with the switch on, a store listing gets the dashed piece in the bar, and pressing
// it opens the panel, which reads only the page the tab shows (through pages.ts evalIn) and installs nothing. With the switch off, or
// off a listing, the bar is as before; the band gets the same piece as a page item while it carries the bar.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";

const posted: Record<string, unknown>[] = [];
const evalIn = vi.hoisted(() => vi.fn(async (_tabId: string, _script: string): Promise<unknown> => null));
vi.mock("../pages", async (orig) => ({ ...(await orig<typeof import("../pages")>()), evalIn }));
vi.mock("../shell", async (orig) => ({ ...(await orig<typeof import("../shell")>()), postShell: (m: Record<string, unknown>) => { posted.push(m); } }));

import { Main } from "./Main";
import { mini, ready as init } from "../mini";
import { activeTab, boot, dispatch, settings } from "../state";
import { LISTING_READ_SCRIPT } from "../core/extHole";
import { resetExtHoleForTests } from "../extHole";

const LISTING = "https://chromewebstore.google.com/detail/ublock-origin/cjpalhdlnbpafiamejdnhcphjbkeiagm";
let root: HTMLElement;
let seq = 0;
type Handler = (input: unknown) => unknown;
const handlers = new Map<string, Handler>();
function must<T>(x: T | null | undefined): T {
  if (x == null) throw new Error("expected a value");
  return x;
}
let spy: { mockRestore(): void };

async function openAt(url: string) {
  const id = `xh-${++seq}`;
  await act(async () => { await dispatch({ type: "open", id, url, private: false, agent: false, activate: true, now: Date.now() }); });
  expect(activeTab.value?.id).toBe(id);
  return id;
}
const piece = () => root.querySelector<HTMLButtonElement>("[data-testid=ext-hole]");

beforeEach(async () => {
  posted.length = 0; handlers.clear(); evalIn.mockReset(); evalIn.mockResolvedValue(null); resetExtHoleForTests();
  await init(); await boot({ wipePrivate: false });
  const handle = mini.handle.bind(mini);
  spy = vi.spyOn(mini, "handle").mockImplementation(((name: string, fn: Handler) => { handlers.set(name, fn); return handle(name, fn as Parameters<typeof handle>[1]); }) as typeof mini.handle);
  root = document.createElement("div");
  document.body.append(root);
  await act(async () => { render(h(Main, {}), root); await new Promise((r) => setTimeout(r, 30)); });
});
afterEach(() => { render(null, root); root.remove(); spy.mockRestore(); settings.value = { ...settings.peek(), labsExtHole: false }; resetExtHoleForTests(); document.body.innerHTML = ""; });

it("draws nothing with the switch off, even on a listing", async () => {
  await openAt(LISTING);
  expect(piece()).toBeNull();
  expect(evalIn).not.toHaveBeenCalledWith(expect.anything(), LISTING_READ_SCRIPT);
});

it("on a listing with the switch on: the dashed piece, and its panel reads the listing from the page", async () => {
  settings.value = { ...settings.peek(), labsExtHole: true };
  const id = await openAt(LISTING);
  await vi.waitFor(() => expect(piece()).not.toBeNull());
  expect(evalIn).not.toHaveBeenCalledWith(expect.anything(), LISTING_READ_SCRIPT); // nothing is read before the person presses
  evalIn.mockImplementation(async (_t, script) => (script === LISTING_READ_SCRIPT ? { url: LISTING, ogTitle: "uBlock Origin", ogDescription: "Finally, an efficient blocker.", categories: [] } : null));
  await act(async () => { must(piece()).click(); });
  await vi.waitFor(() => expect(document.body.textContent).toContain("uBlock Origin blocks ads and trackers on the pages you visit."));
  expect(evalIn).toHaveBeenCalledWith(id, LISTING_READ_SCRIPT);
  expect(document.body.textContent).toContain("A Labs idea does this: X-ray");
});

it("not on a page that is not a listing", async () => {
  settings.value = { ...settings.peek(), labsExtHole: true };
  await openAt("https://example.com/");
  expect(piece()).toBeNull();
});

// What the band draws is pinned in core/toolbar.test.ts (the test view runs standalone, so it posts no state here).
it("a press on the band's piece opens the same panel", async () => {
  settings.value = { ...settings.peek(), labsExtHole: true };
  await openAt(LISTING);
  await act(async () => { await must(handlers.get("toolbar.hosted"))({ on: true, tabs: false }); await new Promise((r) => setTimeout(r, 30)); });
  expect(piece()).toBeNull(); // the in-pane bar stepped aside for the band
  await act(async () => { await must(handlers.get("toolbar.item"))({ id: "exthole" }); await new Promise((r) => setTimeout(r, 30)); });
  await vi.waitFor(() => expect(document.body.querySelector("[data-testid=ext-hole-panel]")).not.toBeNull());
});

it("does not read another listing until its own piece is pressed after a keyboard tab switch", async () => {
  const a = "https://chromewebstore.google.com/detail/fixture-a/aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
  const b = "https://chromewebstore.google.com/detail/fixture-b/bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb";
  const panel = () => document.body.querySelector("[data-testid=ext-hole-panel]");
  const listingCalls = () => evalIn.mock.calls.filter(([, script]) => script === LISTING_READ_SCRIPT).map(([id]) => id);
  let completeA!: (answer: unknown) => void;
  const readingA = new Promise<unknown>(resolve => { completeA = resolve; });
  await act(async () => { await must(handlers.get("toolbar.hosted"))({ on: false, tabs: false }); });
  settings.value = { ...settings.peek(), labsExtHole: true };
  const tabB = await openAt(b);
  const tabA = await openAt(a);
  evalIn.mockImplementation(async (id, script) => (
    script !== LISTING_READ_SCRIPT ? null
      : id === tabA ? readingA : { url: b, ogTitle: "Fixture translator", ogDescription: "Translate words.", categories: [] }
  ));
  await vi.waitFor(() => expect(piece()).not.toBeNull());
  const aPiece = must(piece());
  await act(() => { aPiece.focus(); aPiece.click(); });
  await vi.waitFor(() => expect(panel()?.textContent).toContain("Reading the listing on this page"));
  expect(listingCalls()).toEqual([tabA]);
  try {
    await act(() => {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "Tab", ctrlKey: true, shiftKey: true, cancelable: true }));
    });
    await vi.waitFor(() => expect(activeTab.peek()?.id).toBe(tabB));
    await act(async () => {
      completeA({ url: a, ogTitle: "Fixture archived A", ogDescription: "Store passwords.", categories: [] });
      await new Promise(resolve => setTimeout(resolve, 80));
    });
    expect(listingCalls()).toEqual([tabA]);
    expect(panel()).toBeNull();

    await act(() => { must(piece()).click(); });
    await vi.waitFor(() => expect(panel()?.textContent).toContain("Fixture translator"));
    expect(listingCalls()).toEqual([tabA, tabB]);
  } finally { completeA(null); }
});
