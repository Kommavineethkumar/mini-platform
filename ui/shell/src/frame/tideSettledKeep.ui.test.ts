// @vitest-environment happy-dom
// Tide (command.html#tide): the island's settled lines survive a reload (LABS-BUILT rounds fifty and fifty-two, "Not built:
// lines that survive a reload"). The window's own session storage keeps only which requests, where and when, never the
// words; after a reload with Tide on, one read of the host's list writes each line again, in the same words, only while the
// host's record still agrees. Nothing is answered, raised again, sent or snoozed, a first load reads nothing, and turning
// Tide off forgets what was kept.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import type { ApprovalRequest, MiniEvent } from "@mini/types";

vi.mock("./sidebar/commands", () => ({ sidebarCommand: vi.fn() }));
const decide = vi.hoisted(() => vi.fn());
vi.mock("../api/client", async (importOriginal) => {
  const mod = await importOriginal<typeof import("../api/client")>();
  return { ...mod, api: new Proxy(mod.api, { get: (t, k) => (k === "decide" ? decide : Reflect.get(t, k)) }) };
});

import { labTide } from "../state/labSignals";
import { eventTaps, islandOpen, pendingRequests, toasts } from "../state/store";
import { clearAnsweredTold, watchAnsweredRequests } from "../state/requestAnswered";
import { clearLapsedTold, watchLapsedRequests } from "../state/requestLapsed";
import { SETTLED_KEEP_MS, SETTLED_STORE_KEY, clearSettled, forgetSettled, keptSettledOf, noteSettled, settledLines } from "../state/tideSettled";
import { restoreSettled, settledLineOf, type SettledKeepDeps } from "../state/tideSettledKeep";
import { islandSettled } from "../state/tideSettledIsland";
import { presenter } from "../state/islandWire";
import { IslandCard } from "./Island";

const MIN = 60_000;
const T0 = Date.parse("2026-12-11T10:00:00Z");
const req = (over: Partial<ApprovalRequest> = {}): ApprovalRequest => ({
  id: "req_1", kind: "action", actor: { kind: "app", appId: "dev.release.bot" }, summary: "git push to harbour/api", risk: "medium",
  status: "pending", limits: {}, createdAt: T0 - 2 * MIN, expiresAt: T0 + 8 * MIN, routedTo: "user", detail: {}, ...over,
} as ApprovalRequest);
const phone = (over: Partial<ApprovalRequest> = {}, via = "phone"): ApprovalRequest =>
  req({ status: "allowed", decision: "allow_once", decidedBy: "user", decidedAt: T0, detail: { decidedVia: via }, ...over });
const lapsed = (over: Partial<ApprovalRequest> = {}): ApprovalRequest =>
  req({ id: "req_2", summary: "Delete the staging bucket", status: "expired", expiresAt: T0, ...over });
const decided = (r: ApprovalRequest, at = T0): MiniEvent => ({ type: "request.decided", at, request: r });
const fire = (ev: MiniEvent) => act(() => { for (const tap of [...eventTaps]) tap(ev); });

const PHONE_TEXT = "You allowed a request from Bot (not from Mini) on your phone: git push to harbour/api.";
const LAPSE_TEXT = "A request from Bot (not from Mini) expired: Delete the staging bucket. Nobody answered in time, so it was not allowed.";

let card: HTMLElement;
let stops: (() => void)[] = [];
const watch = () => { stops = [watchAnsweredRequests(), watchLapsedRequests()]; };
const unwatch = () => { for (const s of stops) s(); stops = []; };
const open = () => act(() => { islandOpen.value = true; render(h(IslandCard, {}), card); });
const lineText = () => [...card.querySelectorAll<HTMLElement>(".isl-settled")].map((l) => l.querySelector(".isl-settled-text")?.textContent ?? "");
const stored = () => sessionStorage.getItem(SETTLED_STORE_KEY);
/** What a reload does to this window: the page's memory goes, its session storage stays. */
const reload = () => { settledLines.value = []; toasts.value = []; clearAnsweredTold(); clearLapsedTold(); };
const deps = (records: ApprovalRequest[] | (() => Promise<ApprovalRequest[]>), reloaded = true) => {
  const list = vi.fn(typeof records === "function" ? records : () => Promise.resolve(records));
  return { list, reloaded: () => reloaded, now: () => Date.now() } satisfies SettledKeepDeps;
};
const settle = () => act(async () => { await Promise.resolve(); await Promise.resolve(); });

/** Two requests this window showed as waiting: one answered on the phone, one that lapsed. */
const settleTwo = () => {
  pendingRequests.value = [req(), req({ id: "req_2", summary: "Delete the staging bucket" })];
  fire(decided(phone()));
  vi.setSystemTime(new Date(T0 + 1000));
  fire(decided(lapsed(), T0 + 1000));
  act(() => { pendingRequests.value = []; });
};

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date(T0));
  sessionStorage.clear();
  presenter.value = "builtin";
  labTide.value = true;
  toasts.value = [];
  pendingRequests.value = [];
  clearSettled();
  clearAnsweredTold();
  clearLapsedTold();
  decide.mockReset();
  card = document.createElement("div");
  document.body.appendChild(card);
  watch();
});
afterEach(() => {
  act(() => { render(null, card); });
  card.remove();
  unwatch();
  islandOpen.value = false;
  labTide.value = false;
  pendingRequests.value = [];
  toasts.value = [];
  clearSettled();
  sessionStorage.clear();
  vi.useRealTimers();
});

describe("what a reload keeps", () => {
  it("only which requests, where and when: never the words", () => {
    settleTwo();
    const raw = stored() ?? "";
    expect(JSON.parse(raw)).toEqual([{ id: "req_2", how: "lapsed", at: T0 + 1000 }, { id: "req_1", how: "phone", at: T0 }]);
    expect(raw).not.toContain("harbour");
    expect(raw).not.toContain("staging");
    expect(raw).not.toContain("release");
  });

  it("follows the close of a line and forgets everything when Tide goes off", () => {
    settleTwo();
    forgetSettled("req_2");
    expect(JSON.parse(stored() ?? "[]")).toEqual([{ id: "req_1", how: "phone", at: T0 }]);
    forgetSettled("req_1");
    expect(stored()).toBeNull();
    settleTwo();
    expect(stored()).not.toBeNull();
    unwatch(); // what Overlays does when Tide goes off
    expect(stored()).toBeNull();
  });

  it("reads only well-formed entries still within their time, newest first, a few at most", () => {
    const now = T0 + 5 * MIN;
    expect(keptSettledOf(null, now)).toEqual([]);
    expect(keptSettledOf("{not json", now)).toEqual([]);
    expect(keptSettledOf(JSON.stringify({ id: "a" }), now)).toEqual([]);
    const raw = JSON.stringify([
      { id: "old", how: "phone", at: now - SETTLED_KEEP_MS },
      { id: "later", how: "phone", at: now + 10 * MIN },
      { id: "odd", how: "email", at: now },
      { id: "", how: "org", at: now },
      { id: "nan", how: "org", at: "soon" },
      "req_9",
      { id: "a", how: "org", at: now - 3 },
      { id: "a", how: "phone", at: now - 1 },
      { id: "b", how: "lock", at: now - 2 },
      { id: "c", how: "lapsed", at: now - 1 },
      { id: "d", how: "phone", at: now - 4 },
    ]);
    expect(keptSettledOf(raw, now)).toEqual([{ id: "c", how: "lapsed", at: now - 1 }, { id: "b", how: "lock", at: now - 2 }, { id: "a", how: "org", at: now - 3 }]);
  });
});

describe("after a reload", () => {
  it("the island shows the same lines again, read from the host, with their own times", async () => {
    settleTwo();
    open();
    const before = lineText();
    expect(before).toEqual([LAPSE_TEXT, PHONE_TEXT]);
    reload();
    act(() => { islandOpen.value = false; });
    open();
    expect(lineText()).toEqual([]);
    const d = deps([phone(), lapsed(), req({ id: "req_other", status: "allowed" })]);
    restoreSettled(d);
    await settle();
    expect(d.list).toHaveBeenCalledTimes(1);
    act(() => { islandOpen.value = false; });
    open();
    expect(lineText()).toEqual(before);
    expect(settledLines.value.map((l) => l.at)).toEqual([T0 + 1000, T0]);
    // The Island app gets them too.
    expect(islandSettled().map((a) => a.title)).toEqual(before);
    // Nothing is told again, answered or sent.
    expect(toasts.value).toEqual([]);
    expect(decide).not.toHaveBeenCalled();
  });

  it("they still go when they would have gone", async () => {
    settleTwo();
    reload();
    restoreSettled(deps([phone(), lapsed()]));
    await settle();
    vi.setSystemTime(new Date(T0 + SETTLED_KEEP_MS + 1));
    open();
    expect(lineText()).toEqual([LAPSE_TEXT]);
    vi.setSystemTime(new Date(T0 + SETTLED_KEEP_MS + 1001));
    act(() => { islandOpen.value = false; });
    open();
    expect(lineText()).toEqual([]);
  });

  it("drop a line the host no longer agrees with, one gone from the host, or one waiting again", async () => {
    pendingRequests.value = [req(), req({ id: "req_2" }), req({ id: "req_3" }), req({ id: "req_4" })];
    fire(decided(phone()));
    fire(decided(phone({ id: "req_2" }, "lock")));
    fire(decided(phone({ id: "req_3" })));
    act(() => { pendingRequests.value = []; });
    fire(decided(phone({ id: "req_4" }))); // not waiting here: no line
    expect(JSON.parse(stored() ?? "[]")).toHaveLength(3);
    reload();
    pendingRequests.value = [req({ id: "req_3" })];
    // req_1 is now said to be answered here, req_2 is still on the lock screen, req_3 waits again.
    restoreSettled(deps([phone({}, "main"), phone({ id: "req_2" }, "lock"), req({ id: "req_3" })]));
    await settle();
    expect(settledLines.value.map((l) => [l.id, l.how, l.text])).toEqual([
      ["req_2", "lock", "You allowed a request from Bot (not from Mini) on your phone's lock screen: git push to harbour/api."],
    ]);
    expect(JSON.parse(stored() ?? "[]")).toEqual([{ id: "req_2", how: "lock", at: T0 }]);
  });

  it("a line noted since the reload stays, and newer news about the same request wins", async () => {
    settleTwo();
    reload();
    let answer: (v: ApprovalRequest[]) => void = () => undefined;
    const d = deps(() => new Promise<ApprovalRequest[]>((res) => { answer = res; }));
    restoreSettled(d);
    vi.setSystemTime(new Date(T0 + 2 * MIN));
    pendingRequests.value = [req({ id: "req_5", summary: "Send the invoice" })];
    fire(decided(phone({ id: "req_5", summary: "Send the invoice", status: "denied", decision: "deny" })));
    noteSettled({ id: "req_1", how: "org", at: T0 + 2 * MIN, icon: "x", text: "newer", short: "s" });
    act(() => { pendingRequests.value = []; });
    answer([phone(), lapsed()]);
    await settle();
    expect(settledLines.value.map((l) => [l.id, l.text])).toEqual([
      ["req_1", "newer"],
      ["req_5", "You did not allow a request from Bot (not from Mini) on your phone: Send the invoice."],
      ["req_2", LAPSE_TEXT],
    ]);
    expect(JSON.parse(stored() ?? "[]").map((k: { id: string }) => k.id)).toEqual(["req_1", "req_5", "req_2"]);
  });
});

describe("restores nothing and reads nothing", () => {
  it("on a first load, which never had lines", async () => {
    settleTwo();
    reload();
    const d = deps([phone(), lapsed()], false);
    restoreSettled(d);
    await settle();
    expect(d.list).not.toHaveBeenCalled();
    expect(settledLines.value).toEqual([]);
  });

  it("with nothing kept", async () => {
    const d = deps([phone()]);
    restoreSettled(d);
    await settle();
    expect(d.list).not.toHaveBeenCalled();
  });

  it("with Tide off, or Tide turned off while the host is read", async () => {
    settleTwo();
    reload();
    labTide.value = false;
    const off = deps([phone(), lapsed()]);
    restoreSettled(off);
    expect(off.list).not.toHaveBeenCalled();
    labTide.value = true;
    let answer: (v: ApprovalRequest[]) => void = () => undefined;
    restoreSettled(deps(() => new Promise<ApprovalRequest[]>((res) => { answer = res; })));
    labTide.value = false;
    answer([phone(), lapsed()]);
    await settle();
    expect(settledLines.value).toEqual([]);
  });

  it("once stopped, or when the host can't be read", async () => {
    settleTwo();
    reload();
    let answer: (v: ApprovalRequest[]) => void = () => undefined;
    const stop = restoreSettled(deps(() => new Promise<ApprovalRequest[]>((res) => { answer = res; })));
    stop();
    answer([phone(), lapsed()]);
    await settle();
    expect(settledLines.value).toEqual([]);
    restoreSettled(deps(() => Promise.reject(new Error("host lost"))));
    await settle();
    expect(settledLines.value).toEqual([]);
  });
});

describe("a kept line written again", () => {
  it("needs the record to agree with how it was settled", () => {
    const name = () => undefined;
    expect(settledLineOf({ id: "req_2", how: "lapsed", at: T0 }, lapsed(), name)?.text).toBe(LAPSE_TEXT);
    expect(settledLineOf({ id: "req_2", how: "lapsed", at: T0 }, lapsed({ status: "denied" }), name)).toBeNull();
    expect(settledLineOf({ id: "req_1", how: "phone", at: T0 }, phone(), name)).toMatchObject({ icon: "check", text: PHONE_TEXT, short: "A request was answered on your phone.", at: T0 });
    expect(settledLineOf({ id: "req_1", how: "org", at: T0 }, req({ status: "denied", decision: "deny", decidedBy: "org:acme" }), name)?.icon).toBe("x");
    expect(settledLineOf({ id: "req_1", how: "phone", at: T0 }, req({ status: "pending" }), name)).toBeNull();
    expect(settledLineOf({ id: "req_1", how: "phone", at: T0 }, phone({}, "lock"), name)).toBeNull();
    expect(settledLineOf({ id: "req_9", how: "phone", at: T0 }, phone(), name)).toBeNull();
  });
});
