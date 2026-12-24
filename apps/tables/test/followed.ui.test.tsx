// @vitest-environment happy-dom
// The line over a table that follows a web page (src/Followed.tsx): what the last change was and its rows, why it is paused, going on,
// stopping with Undo, and what waited for unsaved changes going in after the save.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { openBook, TestGrid } from "./book";
import { FakeHost } from "./host";
import type { PageLink } from "../src/pageLink";

const fx = vi.hoisted(() => ({ host: null as unknown as FakeHost }));
vi.mock("@mini/sdk", () => ({ get mini() { return fx.host.mini; } }));
vi.mock("../src/parts", async (load) => {
  const real = await load<typeof import("../src/parts")>();
  return { ...real, Grid: TestGrid, openTable: (b: Uint8Array, n: string, o?: object) => (n.endsWith(".xlsx") ? openBook(b) : real.openTable(b, n, o)) };
});
const { App } = await import("../src/App");
const { changedWords, whenWords } = await import("../src/Followed");
const { everyPlace, forgetPlaces } = await import("../src/api");

const host = new FakeHost(), NOW = new Date(2026, 11, 24, 17, 5).getTime(), STAMP = "2026-12-24 16:58", KEY = "ws-a|tables:page:w_rates1";
fx.host = host;
let root: HTMLDivElement;
const wait = (ms = 20) => act(async () => { await new Promise((r) => setTimeout(r, ms)); });
const text = () => root.querySelector(".line")?.textContent ?? "";
const button = (name: string) => [...document.querySelectorAll<HTMLElement>('button, [role="menuitem"]')].find((b) => (b.getAttribute("aria-label") ?? b.querySelector(".t")?.firstChild?.textContent ?? b.textContent) === name);
const press = async (name: string) => { const b = button(name); if (!b) throw new Error(`no ${name} in ${text()}`); await act(async () => { b.click(); }); await wait(); };
const link = (more: Partial<PageLink> = {}): PageLink => ({ v: 1, id: "w_rates1", path: "Rates.csv", url: "https://www.bank.example/rates", title: "Money", name: "Rates today", key: ["Currency"], at: STAMP, changedAt: STAMP, mark: "On the page", rows: 3, said: { changed: 1, added: 1, gone: 0, back: 0, kept: 0, alike: 0, fresh: [] }, ...more });
const open = async (l: PageLink) => { host.kv.set(KEY, l); host.params = { path: "Rates.csv" }; await act(async () => { render(<App />, root); }); await wait(); await wait(); };
const updates = () => host.asked.filter((a) => a.action.startsWith("tables.page.")).map((a) => [a.action.slice(12, -3), a.input]);

beforeEach(() => {
  host.reset(); forgetPlaces();
  host.put("Rates.csv", `Currency,Rate,On the page\nUSD,1.10,${STAMP} Changed: Rate was 1.09\nGBP,0.83,\nSEK,11.02,${STAMP} New\n`);
  vi.spyOn(Date, "now").mockImplementation(() => NOW);
  root = document.createElement("div"); document.body.append(root);
});
afterEach(async () => { act(() => render(null, root)); for (const p of everyPlace()) p.desk.flush(); root.remove(); document.getElementById("mini-overlay-root")?.replaceChildren(); vi.restoreAllMocks(); });

it("says where the table is from and what changed last, and shows those rows", async () => {
  await open(link());
  expect(text()).toContain("Follows “Rates today” on bank.example. Changed today at 16:58: 1 row changed, 1 new.");
  expect(root.querySelectorAll('[data-cell$=":0"]')).toHaveLength(3);
  await press("Show them");
  expect([...root.querySelectorAll<HTMLInputElement>('[data-cell$=":0"]')].map((c) => c.value ?? c.textContent)).toHaveLength(2);
  expect(button("Show them")).toBeFalsy();
  await press("Show every row");
  expect(root.querySelectorAll('[data-cell$=":0"]')).toHaveLength(3);
  // A later change: what was looked for would hide its rows.
  await press("Show them");
  host.kv.set(KEY, link({ changedAt: "2026-12-24 17:00" }));
  await act(async () => { host.tell("storage.changed", { key: "tables:page:w_rates1", workspace: "ws-a" }); }); await wait(); await wait();
  expect(root.querySelectorAll('[data-cell$=":0"]')).toHaveLength(3);
  expect(button("Show them")).toBeTruthy();
  await press("More about the page"); await press("Open the page");
  expect(host.sent).toEqual([{ intent: "open.url", data: { url: "https://www.bank.example/rates" } }]);
});

it("is put away until there is something new, and is not over another file", async () => {
  await open(link());
  await act(async () => { root.querySelector<HTMLElement>('.line button[aria-label="Dismiss"], .line .mini-banner-x, .line button[aria-label="Close"]')?.click(); }); await wait();
  expect(text()).toBe("");
  host.kv.set(KEY, link({ changedAt: "2026-12-24 17:00" }));
  await act(async () => { host.tell("storage.changed", { key: "tables:page:w_rates1", workspace: "ws-a" }); }); await wait();
  expect(text()).toContain("today at 17:00");
  host.put("Other.csv", "a,b\n1,2\n");
  await act(async () => { await host.hand({ path: "Other.csv" }); }); await wait();
  expect(text()).toBe("");
});

it("says why it is paused, and goes on with the page as it is when the person says so", async () => {
  const held = { why: "columns" as const, words: "The table on the page has no column “Rate” any more. It has “Price” now.", wait: false, anyway: true as const, since: STAMP };
  host.answer = (action) => { if (action === "tables.page.update.v1") host.kv.set(KEY, link()); return { path: "Rates.csv", at: STAMP, changed: 1, added: 0, gone: 0, back: 0, kept: 0 }; };
  await open(link({ held }));
  expect(text()).toContain("This table is paused.");
  expect(text()).toContain(`${held.words} It follows “Rates today” on bank.example, and nothing was written since today at 16:58.`);
  await press("Go on with the page as it is now");
  expect(updates()).toEqual([["update", { id: "w_rates1", anyway: true }]]);
  expect(text()).toContain("Follows “Rates today”");
});

it("stops with an Undo, and leaves the file alone", async () => {
  const before = host.text("Rates.csv");
  host.answer = (_a, input) => { const { back } = input as { back?: boolean }; host.kv.set(KEY, link(back ? {} : { stopped: 5 })); return { done: true }; };
  await open(link());
  await press("More about the page"); await press("Stop following");
  expect([text(), host.toasts.at(-1)]).toEqual(["", { text: "This table no longer follows the page", action: "Undo" }]);
  await act(async () => { host.press(); }); await wait();
  expect(updates()).toEqual([["stop", { id: "w_rates1" }], ["stop", { id: "w_rates1", back: true }]]);
  expect([text().includes("Follows"), host.text("Rates.csv")]).toEqual([true, before]);
});

it("puts in what waited once the person has saved", async () => {
  await open(link({ held: { why: "unsaved", words: "Rates.csv has changes in Tables that are not saved yet. The page's changes wait until you save them or take them back.", wait: true, since: STAMP } }));
  // Nothing is unsaved here any more.
  expect(updates()).toEqual([["update", { id: "w_rates1" }]]);
  host.asked.length = 0;
  const cell = document.querySelector<HTMLInputElement>('[data-cell="0:0"]') as HTMLInputElement;
  await act(async () => { cell.value = "US dollar"; cell.dispatchEvent(new Event("input", { bubbles: true })); cell.dispatchEvent(new Event("change", { bubbles: true })); }); await wait();
  expect(text()).toContain("not saved yet");
  expect(updates()).toEqual([]);
  await act(async () => { window.dispatchEvent(new KeyboardEvent("keydown", { key: "s", metaKey: true, bubbles: true })); }); await wait(60);
  expect(updates()).toEqual([["update", { id: "w_rates1" }]]);
});

it("asks again when the draft of the save is still there at the first look", async () => {
  const held = { why: "unsaved" as const, words: "The page's changes wait until you save them.", wait: true, since: STAMP };
  let left = 2;
  host.answer = () => { if (left--) return { path: "Rates.csv", ...held }; host.kv.set(KEY, link()); return { path: "Rates.csv", at: STAMP, changed: 1, added: 0, gone: 0, back: 0, kept: 0 }; };
  await open(link({ held }));
  await wait(1400);
  expect(updates()).toHaveLength(3);
  expect(text()).not.toContain(held.words);
});

it("puts days and counts in words", () => {
  expect([whenWords(STAMP, NOW), whenWords("2026-12-23 09:00", NOW), whenWords("2026-12-03 09:00", NOW)]).toEqual(["today at 16:58", "yesterday at 09:00", expect.stringMatching(/3.*at 09:00$/)]);
  expect(changedWords({ at: STAMP }, NOW)).toBe("Nothing changed up to today at 16:58.");
  expect(changedWords({ at: STAMP, changedAt: STAMP, fresh: ["Buy"], said: { changed: 0, added: 0, gone: 2, back: 1, kept: 1, alike: 2, fresh: [] } }, NOW)).toBe("Changed today at 16:58: 2 not on the page any more, 1 back, 1 cell left as you wrote it. 2 rows can’t be told apart, so they stay as they are. The page also has a new column: Buy.");
});
