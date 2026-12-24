// @vitest-environment happy-dom
// Following a live card in the top bar (Labs, `labs.sitecards`, off): what the band shows, that it never goes to another device or
// the menu bar, and everything that takes it away. The real activity registry and the real row menu.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { emptyActivities } from "@mini/sdk/activities";
import { presenting } from "../../state/audience";
import { activityState, buildPresented, routeAct, withoutShellActivities, type RouteEnv } from "../../state/islandActivities";
import { FOLLOW_KEY, FOLLOW_MAX_MS, FOLLOW_MS } from "../../state/followCard";
import { labSiteCards } from "../../state/labSignals";
import { sidebarEntries } from "../../state/sidebar";
import type { SbEntry } from "../../state/sidebarModel";
import { apps } from "../../state/store";

vi.mock("./commands", () => ({ sidebarCommand: vi.fn(async () => ({ ok: true })), sidebarQuery: vi.fn(async () => null) }));
import { sidebarCommand, sidebarQuery } from "./commands";
import { followed, stopFollowing } from "./followCard";
import { EntryMenu } from "./rows";

const tab = (over: Partial<SbEntry> = {}): SbEntry => ({ appId: "dev.mini.browser", id: "t1", kind: "tab", title: "Your order", url: "https://shop.example/orders/9", ...over });
const live = (title: string, over = {}) => ({ ok: true, card: { state: "live", name: "My order", at: Date.now(), data: { kind: "list", items: [{ title, subtitle: "Status" }] }, ...over } });
const root = document.createElement("div");
document.body.appendChild(root);
const menu = (e: SbEntry) => act(() => render(h(EntryMenu, { m: { e, x: 1, y: 1 }, onClose: () => {}, onSnooze: () => {} }), root));
const item = (w: string) => [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find((r) => r.textContent?.includes(w));
const wait = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
const band = () => activityState.value.items[FOLLOW_KEY];
const follow = async () => { menu(tab()); act(() => { item("Follow its card in the top bar")?.click(); }); await wait(5); };
const env = { command: vi.fn() } as unknown as RouteEnv;

beforeEach(async () => {
  vi.useFakeTimers(); vi.setSystemTime(1_700_000_000_000);
  apps.value = [{ id: "dev.mini.browser", enabled: true, scope: { kind: "local" }, manifest: { name: "Browser", capabilities: [], views: [{ id: "main" }] } }] as never;
  activityState.value = emptyActivities(); labSiteCards.value = true; sidebarEntries.value = [tab()];
  vi.mocked(sidebarQuery).mockReset().mockResolvedValue(live("On the way")); vi.mocked(sidebarCommand).mockClear();
});
afterEach(() => { act(() => { stopFollowing(); render(null, root); }); labSiteCards.value = false; presenting.value = false; sidebarEntries.value = []; vi.useRealTimers(); });

it("shows the card's first fact in the band and the rest when opened, and reads the page again", async () => {
  await follow();
  expect(band()).toMatchObject({ title: "My order", subtitle: "shop.example", compact: { text: "On the way" }, expanded: { rows: [{ label: "Status", value: "On the way" }] } });
  vi.mocked(sidebarQuery).mockResolvedValue(live("Delivered"));
  await wait(FOLLOW_MS + 5);
  expect(band()?.compact?.text).toBe("Delivered");
});
it("stays in this window: not for a paired device or the menu bar", async () => {
  await follow();
  expect(buildPresented(withoutShellActivities(activityState.value), [], (x) => x, Date.now())).toEqual([]);
  expect(buildPresented(activityState.value, [], (x) => x, Date.now())).toHaveLength(1);
});
it("keeps an older fact, marked out of date, while the tab sleeps, and says why there is none", async () => {
  await follow();
  vi.mocked(sidebarQuery).mockResolvedValue(live("On the way", { state: "kept", note: "tab is asleep" }));
  await wait(FOLLOW_MS + 5);
  expect(band()?.staleAt).toBeLessThanOrEqual(Date.now());
  vi.mocked(sidebarQuery).mockResolvedValue({ ok: true, card: { state: "say", name: "My order", note: "Still loading." } });
  await wait(FOLLOW_MS + 5);
  expect(band()?.expanded).toEqual({ body: "Still loading." });
});
it("opens the tab on a press, and no app hears about it", async () => {
  await follow();
  expect(routeAct(env, "open", FOLLOW_KEY)).toBe("ok");
  expect(vi.mocked(sidebarCommand).mock.calls[0]?.slice(1)).toEqual(["activate"]);
  expect(routeAct(env, "action", FOLLOW_KEY, "made-up")).toBe("ignored");
  expect(env.command).not.toHaveBeenCalled();
});

describe("it leaves the band", () => {
  const gone = async () => { await wait(5); expect(band()).toBeUndefined(); };
  it("when the person stops it, there or in the tab's menu", async () => {
    await follow(); routeAct(env, "action", FOLLOW_KEY, "stop"); await gone(); expect(followed.value).toBeNull();
    await follow(); menu(tab()); act(() => { item("Stop following its card")?.click(); }); await gone(); expect(followed.value).toBeNull();
  });
  it("when its tab closes or turns private", async () => {
    await follow(); sidebarEntries.value = []; await gone(); expect(followed.value).toBeNull();
    sidebarEntries.value = [tab()]; await follow(); sidebarEntries.value = [tab({ private: true })]; await gone();
  });
  it("when the page has no card any more, but not when nobody answered", async () => {
    await follow();
    vi.mocked(sidebarQuery).mockResolvedValue(null); await wait(FOLLOW_MS + 5);
    expect(band()).toBeDefined();
    vi.mocked(sidebarQuery).mockResolvedValue({ ok: true, card: null }); await wait(FOLLOW_MS + 5); await gone();
  });
  it("when the switch goes off, and after eight hours", async () => {
    await follow(); labSiteCards.value = false; await gone(); expect(followed.value).toBeNull();
    labSiteCards.value = true; await follow();
    vi.setSystemTime(Date.now() + FOLLOW_MAX_MS); await wait(FOLLOW_MS + 5); await gone();
  });
  it("while presenting, and comes back after", async () => {
    await follow(); presenting.value = true; await gone();
    const asked = vi.mocked(sidebarQuery).mock.calls.length;
    await wait(FOLLOW_MS * 2); expect(sidebarQuery).toHaveBeenCalledTimes(asked);
    presenting.value = false; await wait(5); expect(band()).toBeDefined();
  });
  it("and an answer that comes too late does not bring it back", async () => {
    await follow();
    let answer: (v: unknown) => void = () => {};
    vi.mocked(sidebarQuery).mockImplementationOnce(() => new Promise((r) => { answer = r; }));
    await wait(FOLLOW_MS + 5); stopFollowing(); answer(live("Late")); await gone();
  });
});
