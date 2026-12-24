// @vitest-environment happy-dom
// Controls for what's playing in the top bar (Labs, the Browser's `labsPlayer`, off): when it shows, what it names, its presses, the
// person's voice, and that nothing is asked with the switch off, while Mini is locked or while the window is hidden.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";

const each = vi.fn();
const command = vi.fn(async () => ({ ok: true }));
vi.mock("../sidebar/commands", () => ({ sidebarQueryEach: (...a: unknown[]) => each(...a), sidebarCommand: (...a: unknown[]) => (command as never as (...x: unknown[]) => unknown)(...a), sidebarQuery: vi.fn(async () => null) }));
vi.mock("../../state/viewRows", async () => { const { signal } = await import("@preact/signals"); return { appViewsNow: signal(new Map()), viewRows: signal(new Map()) }; });

import { lockedNow, presenting } from "../../state/audience";
import { emptyActivities } from "@mini/sdk/activities";
import { activityState } from "../../state/islandActivities";
import { protection } from "../../state/lock";
import { ASK_MS, ASK_NEW_MS } from "../../state/player";
import { playerOn } from "../../state/playerLab";
import { sidebarEntries } from "../../state/sidebar";
import { appViewsNow } from "../../state/viewRows";
import { takeover } from "../voice/hostState";
import { PlayerPill, SEEK_REST_MS, titleRoom } from "./PlayerPill";
import { VOICE_OVER_MS, playerOpen, resetPlayerForTest, startPlayer } from "./store";

const APP = "dev.mini.browser";
const item = (o: object = {}) => ({ id: "t1", kind: "page", playing: true, since: 10, reach: true, title: "The harbour at night", by: "Tide tables", at: 250, length: 1920, seek: true, speed: true, rate: 1, ...o });
let answer: { players: unknown; note?: string } = { players: [] };
const rows = (audible = true, ...ids: string[]) => { sidebarEntries.value = (ids.length ? ids : ["t1"]).map((id) => ({ appId: APP, id, kind: "tab", title: `Tab ${id}`, url: `https://${id}.example/x`, state: { audible } })) as never; };
const root = document.createElement("div");
document.body.appendChild(root);
const wait = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
const pill = () => root.querySelector<HTMLElement>('[data-testid="player-pill"]');
const button = (name: RegExp) => [...document.querySelectorAll<HTMLButtonElement>("button")].find((b) => name.test(b.getAttribute("aria-label") ?? b.textContent ?? ""));
const click = async (name: RegExp) => { const b = button(name); expect(b, String(name)).toBeTruthy(); act(() => b?.click()); await wait(5); };
const asked = () => each.mock.calls.map((c) => c[1] as Record<string, unknown>);
const start = async (...players: object[]) => { answer = { players }; act(() => { rows(true, ...players.map((p) => (p as { id: string }).id)); playerOn.value = true; startPlayer(); }); await wait(5); };
const inFront = (...ids: string[]) => { (appViewsNow as { value: unknown }).value = new Map([[APP, { count: 1, sure: true, by: new Map(ids.map((i) => [i, "v1"])) }]]); };

beforeEach(() => {
  vi.useFakeTimers(); vi.setSystemTime(1_700_000_000_000);
  each.mockReset().mockImplementation(async () => [{ view: "v1", out: { ok: true, ...answer } }]);
  command.mockClear(); inFront();
  act(() => render(h(PlayerPill, {}), root));
});
afterEach(() => { act(() => { playerOn.value = false; }); resetPlayerForTest(); act(() => { render(null, root); presenting.value = false; takeover.value = "rest"; sidebarEntries.value = []; }); vi.useRealTimers(); });

describe("when it shows", () => {
  it("with nothing playing it asks nothing and draws nothing", async () => {
    act(() => { rows(false); playerOn.value = true; startPlayer(); });
    await wait(60_000);
    expect(each).not.toHaveBeenCalled();
    expect(pill()).toBeNull();
  });
  it("names what plays in a tab that is not in front, and asks again only now and then", async () => {
    await start(item());
    expect(pill()?.textContent).toContain("The harbour at night");
    expect(button(/^The harbour at night, playing\. Go to the tab$/)).toBeTruthy();
    each.mockClear();
    await wait(ASK_MS * 4 + 50);
    expect(each.mock.calls.length).toBeLessThanOrEqual(5);
  });
  it("asks a new sound again as soon as it can count", async () => {
    await start();
    act(() => rows(true));
    answer = { players: [item()] };
    await wait(ASK_NEW_MS + 5);
    expect(pill()).toBeTruthy();
  });
  it("is not there while the tab itself is in front, and comes at once when the person leaves it", async () => {
    inFront("t1");
    await start(item());
    expect(pill()).toBeNull();
    act(() => inFront("other"));
    expect(pill()).toBeTruthy();
  });
  it("goes with the switch, and while Mini is locked", async () => {
    await start(item());
    const was = protection.value;
    act(() => { protection.value = { state: "locked" } as never; });
    expect(lockedNow.value).toBe(true);
    expect(pill()).toBeNull();
    act(() => { protection.value = was; });
    act(() => { playerOn.value = false; });
    expect(pill()).toBeNull();
    each.mockClear();
    await wait(30_000);
    expect(each).not.toHaveBeenCalled();
  });
  it("leaves when the Browser says it is over", async () => {
    await start(item({ playing: false, pausedAt: 1 }));
    act(() => rows(false));
    answer = { players: [] };
    await wait(ASK_MS + 5);
    expect(pill()).toBeNull();
  });
});

it("the title gives way to the island in the middle of the bar, and goes when it would say nothing", () => {
  const at = (o: object = {}) => titleRoom({ center: 776, island: 40, right: 1270, width: 400, title: 60, ...o });
  expect(at()).toBe(122);
  expect(at({ title: 122, width: 462 })).toBe(122); // the same room however wide the title is now
  expect(at({ width: 300 })).toBe(168);
  expect(at({ width: 500 })).toBe(0);
  expect(at({ island: 200 })).toBe(0);
});

describe("what it gives away", () => {
  it("while presenting, only that a tab plays, at once and in what it asks", async () => {
    await start(item());
    each.mockClear();
    act(() => { presenting.value = true; });
    expect(pill()?.textContent).toContain("A tab is playing");
    expect(document.body.innerHTML).not.toMatch(/harbour|Tide tables|t1\.example/);
    await wait(5);
    expect(asked()[0]).toMatchObject({ action: "player:list", plain: true });
  });
  it("a page's words are text", async () => {
    await start(item({ title: "<img src=x onerror=alert(1)>" }));
    expect(root.querySelector("img[onerror]")).toBeNull();
    expect(pill()?.textContent).toContain("<img src=x");
  });
  it("a private tab has pause and nothing about its page", async () => {
    await start({ id: "t1", kind: "private", playing: true, since: 1, reach: true, title: "Secret" });
    await click(/^More controls/);
    expect(document.body.textContent).toContain("A private tab is playing");
    expect(document.body.innerHTML).not.toMatch(/Secret|t1\.example|Mute|Speed|Position/);
    expect(button(/^Pause$/)).toBeTruthy();
  });
});

describe("presses", () => {
  it("pause and play are one press, and the title goes to the tab", async () => {
    await start(item());
    answer = { players: [item({ playing: false, pausedAt: 5 })] };
    await click(/^Pause$/);
    expect(asked().at(-1)).toMatchObject({ action: "player:do", id: "t1", do: "pause" });
    expect(button(/^Play$/)).toBeTruthy();
    await click(/Go to the tab$/);
    expect((command.mock.calls[0] as unknown[]).slice(1)).toEqual(["activate"]);
  });
  it("the panel has the rest: place in words, back, forward, speed, mute", async () => {
    await start(item());
    await click(/^More controls$/);
    const slider = document.querySelector<HTMLInputElement>('input[type="range"]');
    if (!slider) throw new Error("no slider");
    expect([slider.getAttribute("aria-label"), slider.getAttribute("aria-valuetext")]).toEqual(["Position", "4 minutes 10 seconds of 32 minutes"]);
    await click(/^Back 10 s$/);
    expect(asked().at(-1)).toMatchObject({ do: "skip", to: -10 });
    await click(/^Forward 30 s$/);
    expect(asked().at(-1)).toMatchObject({ do: "skip", to: 30 });
    await click(/^1\.5×$/);
    expect(asked().at(-1)).toMatchObject({ do: "rate", to: 1.5 });
    await click(/^Mute tab$/);
    expect(asked().at(-1)).toMatchObject({ do: "mute" });
    act(() => { slider.value = "900"; slider.dispatchEvent(new Event("input", { bubbles: true })); slider.value = "1000"; slider.dispatchEvent(new Event("input", { bubbles: true })); });
    await wait(SEEK_REST_MS + 5);
    expect(asked().filter((a) => a.do === "seek")).toEqual([expect.objectContaining({ to: 1000 })]);
  });
  it("says in words what the page did not take", async () => {
    await start(item());
    await click(/^More controls$/);
    answer = { players: [item()], note: "This page keeps its own speed." };
    await click(/^2×$/);
    expect(document.querySelector('.pl-said[role="status"]')?.textContent).toBe("This page keeps its own speed.");
  });
  it("a live stream has no slider, no skipping and no speed", async () => {
    await start(item({ at: undefined, length: undefined, seek: false, speed: false }));
    await click(/^More controls$/);
    expect(document.querySelector('input[type="range"]')).toBeNull();
    expect(button(/^(Back|Forward) /)).toBeUndefined();
    expect(document.body.textContent).toContain("Live, so there is no position to move to.");
  });
  it("a page Mini can't reach has mute and the way to it", async () => {
    await start(item({ reach: false, at: undefined, length: undefined, seek: false, speed: false }));
    expect(button(/^Mute tab$/)).toBeTruthy();
    expect(button(/^Pause$/)).toBeUndefined();
  });
  it("Pause all is there only with two playing, beside a short list of the others", async () => {
    await start(item(), item({ id: "t2", title: "Second", since: 5, playing: false, pausedAt: 6 }));
    await click(/^More controls, and 1 more tab$/);
    expect(document.querySelector('[aria-label="Also playing"]')?.textContent).toContain("Second");
    expect(button(/^Pause all$/)).toBeUndefined();
    answer = { players: [item(), item({ id: "t2", title: "Second", since: 5 })] };
    await wait(1100);
    await click(/^Pause all$/);
    expect(asked().at(-1)).toMatchObject({ action: "player:pauseAll" });
  });
  it("closes on Escape and gives focus back", async () => {
    await start(item());
    button(/^More controls$/)?.focus();
    await click(/^More controls$/);
    expect(document.querySelector('[role="dialog"][aria-label="What\'s playing"]')).toBeTruthy();
    act(() => { document.activeElement?.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })); });
    await wait(300);
    expect(playerOpen.value).toBe(false);
  });
});

describe("the person's voice comes first", () => {
  it("tells the Browser when Voice comes up and once it is really over", async () => {
    await start(item());
    each.mockClear();
    act(() => { takeover.value = "bar"; });
    await wait(5);
    expect(asked().filter((a) => a.action === "player:hold")).toEqual([expect.objectContaining({ on: true })]);
    act(() => { takeover.value = "rest"; });
    await wait(VOICE_OVER_MS / 2);
    act(() => { takeover.value = "bar"; });
    await wait(VOICE_OVER_MS * 2);
    expect(asked().filter((a) => a.action === "player:hold")).toHaveLength(1);
    act(() => { takeover.value = "rest"; });
    await wait(VOICE_OVER_MS + 5);
    expect(asked().filter((a) => a.action === "player:hold").at(-1)).toMatchObject({ on: false });
  });
  it("knows Voice from its own activity too, and a call of any app, but not another app's recording", async () => {
    await start(item());
    each.mockClear();
    const live = (appId: string, kind: string) => act(() => { activityState.value = { ...emptyActivities(), items: { [`${appId}/x`]: { key: `${appId}/x`, appId, id: "x", kind, title: "x", priority: "normal" } } } as never; });
    const holds = () => asked().filter((a) => a.action === "player:hold").map((a) => a.on);
    live("dev.acme.recorder", "recording");
    await wait(5);
    expect(holds()).toEqual([]);
    live("dev.mini.voice", "recording");
    await wait(5);
    expect(holds()).toEqual([true]);
    act(() => { activityState.value = emptyActivities(); });
    await wait(VOICE_OVER_MS + 5);
    live("dev.acme.calls", "call");
    await wait(5);
    expect(holds()).toEqual([true, false, true]);
    act(() => { activityState.value = emptyActivities(); });
    await wait(VOICE_OVER_MS + 5);
  });
  it("says nothing when nothing plays", async () => {
    act(() => { rows(false); playerOn.value = true; startPlayer(); takeover.value = "bar"; });
    await wait(50);
    expect(each).not.toHaveBeenCalled();
  });
});
