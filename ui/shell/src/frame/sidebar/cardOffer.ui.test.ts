// @vitest-environment happy-dom
// A live card Mini suggests, in the sidebar (Labs, `labs.sitecards`): when a look at a tab ends, when nothing may be shown, and the
// person's answers. The Browser's side is a stand-in.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { presenting } from "../../state/audience";
import { LEFT_MS, OFFER_STAYS_MS } from "../../state/cardOffer";
import { labSiteCards } from "../../state/labSignals";
import { entries, sidebarEntries } from "../../state/sidebar";
import type { SbEntry } from "../../state/sidebarModel";
import { apps, layout } from "../../state/store";

vi.mock("./commands", () => ({ sidebarCommand: vi.fn(async () => ({ ok: true })), sidebarQuery: vi.fn(async () => null) }));
import { sidebarCommand, sidebarQuery } from "./commands";
import { AFTER_MS, CardOffer } from "./CardOffer";
import { offered } from "./cardOffers";

const B = "dev.mini.browser";
const tab = (id: string, active = false, over: Partial<SbEntry> = {}): SbEntry => ({ appId: B, id, kind: "tab", title: id, url: `https://${id}.example/`, state: { active }, ...over });
const OFFER = { ok: true, offer: { name: "Your order", host: "shop.example", why: "You looked at this page 5 times today.", at: 1, data: { kind: "list", items: [{ title: "On the way" }] }, copies: [] } };
const asks = () => vi.mocked(sidebarQuery).mock.calls.map((c) => c[2] as Record<string, unknown>);
const show = (...list: SbEntry[]) => act(() => { sidebarEntries.value = list; });
const pane = (appId: string) => ({ mode: 1 as const, items: [{ id: "v", appId, viewId: "main", slot: "pane" as const, col: 0 as const }] });
const wait = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
const press = async (label: string) => { const b = [...root.querySelectorAll("button")].find((x) => x.textContent === label); if (!b) throw new Error(`no ${label}`); await act(async () => { b.click(); await vi.advanceTimersByTimeAsync(20); }); };
/** Look at shop for eight seconds, then go to news. */
const lookAway = async () => { show(tab("shop", true), tab("news")); await wait(8_000); show(tab("shop"), tab("news", true)); await wait(LEFT_MS + 50); };

let root: HTMLElement;
beforeEach(() => {
  vi.useFakeTimers(); vi.setSystemTime(1_700_000_000_000);
  vi.mocked(sidebarQuery).mockReset().mockImplementation(async (_app, _cmd, a) => (a.id === "shop" ? OFFER : { ok: true, offer: null })); vi.mocked(sidebarCommand).mockClear();
  apps.value = [{ id: B, enabled: true, scope: { kind: "local" }, manifest: { name: "Browser", capabilities: [], views: [{ id: "main" }] } }] as never;
  labSiteCards.value = true; layout.value = pane(B) as typeof layout.value;
  root = document.createElement("div"); document.body.appendChild(root);
  act(() => render(h(CardOffer, null), root));
});
afterEach(() => { act(() => render(null, root)); root.remove(); labSiteCards.value = false; presenting.value = false; sidebarEntries.value = []; vi.useRealTimers(); });

it("tells the Browser how long the look was, and shows the card it answers with", async () => {
  await lookAway();
  expect(entries.value).toHaveLength(2);
  expect(asks()).toEqual([{ id: "shop", action: "site:offer", ms: 8_000, may: true }]);
  expect(root.textContent).toContain("Keep this card for shop.example?");
  expect(root.textContent).toContain("On the way");
  expect(root.textContent).toContain("You looked at this page 5 times today. It would show when you rest on the tab.");
});
it("does not take a press on the pane beside it, or another address in the tab, for the end of a look", async () => {
  show(tab("shop", true)); await wait(5_000);
  show(tab("shop", true, { selected: false })); show(tab("shop", true, { url: "https://shop.example/next" })); await wait(2_000);
  expect(asks()).toEqual([]);
  act(() => { layout.value = pane("dev.mini.notes") as typeof layout.value; }); await wait(LEFT_MS + 50);
  expect(asks()).toEqual([expect.objectContaining({ id: "shop", ms: 2_000 })]);
});
it("shows nothing while presenting, and asks for nothing with the switch off or for a private tab", async () => {
  presenting.value = true; await lookAway();
  expect(asks()).toEqual([expect.objectContaining({ may: false })]);
  expect(root.textContent).toBe("");
  presenting.value = false; vi.mocked(sidebarQuery).mockClear(); act(() => { labSiteCards.value = false; });
  await lookAway(); expect(asks()).toEqual([]);
  act(() => { labSiteCards.value = true; }); show(tab("shop", true, { private: true })); await wait(8_000); show(tab("news", true)); await wait(LEFT_MS + 50);
  expect(asks()).toEqual([]);
});
it("keeps the card on Keep card, and says where it is", async () => {
  await lookAway(); vi.mocked(sidebarQuery).mockResolvedValue({ ok: true, done: true });
  await press("Keep card");
  expect(asks().at(-1)).toEqual({ id: "shop", action: "site:offer:keep" });
  expect(root.textContent).toBe("Card kept. Rest the pointer on its tab to see it.");
  await wait(AFTER_MS + 50); expect(root.textContent).toBe("");
});
it("says so when it could not be kept, and leaves the offer there", async () => {
  await lookAway(); vi.mocked(sidebarQuery).mockResolvedValue(null);
  await press("Keep card");
  expect(root.textContent).toContain("That didn't work. Try again.");
  expect(offered.value).not.toBeNull();
});
it("goes on Not now, and offers to stop suggesting", async () => {
  await lookAway(); vi.mocked(sidebarQuery).mockResolvedValue({ ok: true, done: true });
  await press("Not now");
  expect(asks().at(-1)).toEqual({ id: "shop", action: "site:offer:no" });
  await press("Stop suggesting cards");
  expect(asks().at(-1)).toEqual({ id: "shop", action: "site:offer:off" });
  expect(root.textContent).toContain("Mini won't suggest cards.");
});
it("brings the tab forward on Change…", async () => {
  await lookAway(); vi.mocked(sidebarQuery).mockResolvedValue({ ok: true, done: true });
  await press("Change…");
  expect(sidebarCommand).toHaveBeenCalledWith(expect.objectContaining({ id: "shop" }), "activate");
  expect(asks().at(-1)).toEqual({ id: "shop", action: "site:offer:change" });
  expect(root.textContent).toBe("");
});
it("goes with its tab, when the tab moves on, and by itself in the end", async () => {
  await lookAway(); show(tab("news", true)); expect(offered.value).toBeNull();
  await lookAway(); show(tab("shop", false, { url: "https://shop.example/2" }), tab("news", true)); expect(offered.value).toBeNull();
  await lookAway(); expect(offered.value).not.toBeNull(); await wait(OFFER_STAYS_MS + 50); expect(offered.value).toBeNull();
});
