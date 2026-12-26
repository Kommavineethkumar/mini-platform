// @vitest-environment happy-dom
// Tide (command.html#tide): the settled line on the island (LABS-BUILT, "Not built: the answered-elsewhere line on the
// island"). A request this window was showing as waiting that is answered on the phone, by an admin of the organization,
// or that lapses, keeps one line in the island's card for a while in every window that showed it, whichever window raised
// the notice. It only shows: the button only opens Requests, the close only forgets the line, and nothing is answered,
// hidden, snoozed or sent. While someone else may be looking it says only where the request was settled.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import type { ApprovalRequest, MiniEvent } from "@mini/types";

vi.mock("./sidebar/commands", () => ({ sidebarCommand: vi.fn() }));
const nav = vi.hoisted(() => vi.fn());
vi.mock("../state/store", async (importOriginal) => {
  const mod = await importOriginal<typeof import("../state/store")>();
  return { ...mod, navigate: nav };
});
const pages = vi.hoisted(() => ({ list: [{ id: "requests" }] as { id: string }[] }));
vi.mock("../state/pages", async (importOriginal) => {
  const mod = await importOriginal<typeof import("../state/pages")>();
  return { ...mod, getPages: () => pages.list };
});
const steer = vi.hoisted(() => vi.fn());
const decide = vi.hoisted(() => vi.fn());
vi.mock("../api/client", async (importOriginal) => {
  const mod = await importOriginal<typeof import("../api/client")>();
  return { ...mod, api: new Proxy(mod.api, { get: (t, k) => (k === "decide" ? decide : k === "invoke" ? steer : Reflect.get(t, k)) }) };
});

import { labGlance, labTide, labTideSnooze } from "../state/labSignals";
import { eventTaps, islandOpen, pendingRequests, toasts } from "../state/store";
import { clearAnsweredTold, watchAnsweredRequests } from "../state/requestAnswered";
import { clearLapsedTold, watchLapsedRequests } from "../state/requestLapsed";
import { SETTLED_KEEP_MS, SETTLED_MAX, clearSettled, noteSettled, settledLines, settledShort, settledShown } from "../state/tideSettled";
import { glanceManual } from "../state/glanceSafeStore";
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
const decided = (r: ApprovalRequest, at = T0): MiniEvent => ({ type: "request.decided", at, request: r });
const fire = (ev: MiniEvent) => act(() => { for (const tap of [...eventTaps]) tap(ev); });

let card: HTMLElement;
let stops: (() => void)[] = [];
const watch = () => { stops = [watchAnsweredRequests(), watchLapsedRequests()]; };
const unwatch = () => { for (const s of stops) s(); stops = []; };
const open = () => act(() => { islandOpen.value = true; render(h(IslandCard, {}), card); });
const lines = () => [...card.querySelectorAll<HTMLElement>(".isl-settled")];
const lineText = () => lines().map((l) => l.querySelector(".isl-settled-text")?.textContent ?? "");
const button = (el: Element, text: string) => [...el.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent === text || b.getAttribute("aria-label") === text);
const press = (b: HTMLElement | undefined) => act(() => { if (!b) throw new Error("missing button"); b.click(); });

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date(T0));
  presenter.value = "builtin";
  labTide.value = true;
  toasts.value = [];
  pendingRequests.value = [req()];
  clearSettled();
  clearAnsweredTold();
  clearLapsedTold();
  nav.mockReset();
  steer.mockReset();
  decide.mockReset();
  pages.list = [{ id: "requests" }];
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
  labTideSnooze.value = false;
  labGlance.value = false;
  glanceManual.value = "you";
  pendingRequests.value = [];
  toasts.value = [];
  clearSettled();
  vi.useRealTimers();
});

describe("the settled line's words", () => {
  it("say only where, never who asked or what, for a shielded window", () => {
    expect(settledShort("phone", "action")).toBe("A request was answered on your phone.");
    expect(settledShort("lock", "action")).toBe("A request was answered on your phone's lock screen.");
    expect(settledShort("org", "question")).toBe("A question was answered by an admin of your organisation.");
    expect(settledShort("lapsed", "action")).toBe("A request expired with no answer.");
  });

  it("keeps the newest few, one per request, for a while", () => {
    for (let i = 0; i < SETTLED_MAX + 2; i++) noteSettled({ id: `r${i}`, text: `t${i}`, short: "s", icon: "check", how: "phone", at: T0 + i });
    expect(settledLines.value.map((l) => l.id)).toEqual(["r4", "r3", "r2"]);
    noteSettled({ id: "r3", text: "again", short: "s", icon: "x", how: "org", at: T0 + 10 });
    expect(settledLines.value.map((l) => l.text)).toEqual(["again", "t4", "t2"]);
    expect(settledShown(settledLines.value, T0 + SETTLED_KEEP_MS + 11)).toEqual([]);
    expect(settledShown(settledLines.value, T0 + SETTLED_KEEP_MS - 1).length).toBe(3);
  });
});

describe("the island keeps a line for a request settled away from this window", () => {
  it("answered on the phone: the waiting row gives way to what was decided and where", () => {
    open();
    expect(card.querySelector(".isl-need")).not.toBeNull();
    expect(lines()).toHaveLength(0);
    fire(decided(phone()));
    act(() => { pendingRequests.value = []; });
    expect(card.querySelector(".isl-need")).toBeNull();
    expect(lineText()).toEqual(["You allowed a request from Bot (not from Mini) on your phone: git push to harbour/api."]);
    expect(lines()[0]?.dataset.how).toBe("phone");
  });

  it("an admin's no and a lapse each leave a line; an answer given here leaves none", () => {
    pendingRequests.value = [req(), req({ id: "req_2", summary: "Delete the staging bucket" }), req({ id: "req_3", summary: "Send the invoice" })];
    open();
    fire(decided(req({ status: "denied", decision: "deny", decidedBy: "org:acme", routedTo: "org:acme" })));
    fire(decided(req({ id: "req_2", summary: "Delete the staging bucket", status: "expired", expiresAt: T0 }), T0 + 1000));
    fire(decided(req({ id: "req_3", summary: "Send the invoice", status: "allowed", decidedBy: "user" })));
    act(() => { pendingRequests.value = []; });
    expect(lineText()).toEqual([
      "A request from Bot (not from Mini) expired: Delete the staging bucket. Nobody answered in time, so it was not allowed.",
      "An admin of your organisation did not allow a request from Bot (not from Mini): git push to harbour/api.",
    ]);
    expect(lines().map((l) => l.querySelector(".isl-settled-icon")?.getAttribute("data-icon"))).toEqual(["clock", "x"]);
  });

  it("every window keeps the line, even one that did not raise the notice", () => {
    // Another window told: this one's notice waits on the one-window channel, but its line is already there.
    fire(decided(phone()));
    expect(settledLines.value.map((l) => l.id)).toEqual(["req_1"]);
  });

  it("only shows: nothing is answered, sent or snoozed, and the line never offers Tell the agent", () => {
    labTideSnooze.value = true;
    pendingRequests.value = [req({ actor: { kind: "agent", appId: "dev.mini.agent", runId: "run_1" } as ApprovalRequest["actor"] })];
    open();
    fire(decided(req({ actor: { kind: "agent", appId: "dev.mini.agent", runId: "run_1" } as ApprovalRequest["actor"], status: "expired", expiresAt: T0 })));
    act(() => { pendingRequests.value = []; });
    const l = lines()[0];
    expect(l).toBeDefined();
    expect(button(l as HTMLElement, "Tell the agent")).toBeUndefined();
    expect([...(l as HTMLElement).querySelectorAll("button")].map((b) => b.textContent || b.getAttribute("aria-label"))).toEqual(["Show in Requests", "Forget this line"]);
    expect(steer).not.toHaveBeenCalled();
    expect(decide).not.toHaveBeenCalled();
  });

  it("Show in Requests only opens the request and closes the card", () => {
    open();
    fire(decided(phone()));
    act(() => { pendingRequests.value = []; });
    press(button(lines()[0] as HTMLElement, "Show in Requests"));
    expect(nav).toHaveBeenCalledWith("requests/req_1");
    expect(islandOpen.value).toBe(false);
    expect(decide).not.toHaveBeenCalled();
  });

  it("no Show in Requests when Mini has no Requests page", () => {
    pages.list = [];
    open();
    fire(decided(phone()));
    act(() => { pendingRequests.value = []; });
    expect(button(lines()[0] as HTMLElement, "Show in Requests")).toBeUndefined();
  });

  it("the close forgets only the line", () => {
    open();
    fire(decided(phone()));
    act(() => { pendingRequests.value = []; });
    press(button(lines()[0] as HTMLElement, "Forget this line"));
    expect(lines()).toHaveLength(0);
    expect(nav).not.toHaveBeenCalled();
    expect(decide).not.toHaveBeenCalled();
  });

  it("goes after a while", () => {
    open();
    fire(decided(phone()));
    act(() => { pendingRequests.value = []; });
    expect(lines()).toHaveLength(1);
    vi.setSystemTime(new Date(T0 + SETTLED_KEEP_MS + 1));
    act(() => { islandOpen.value = false; });
    open();
    expect(lines()).toHaveLength(0);
  });

  it("says only where while someone else may be looking", () => {
    labGlance.value = true;
    glanceManual.value = "beside";
    open();
    fire(decided(phone({}, "lock")));
    act(() => { pendingRequests.value = []; });
    expect(lineText()).toEqual(["A request was answered on your phone's lock screen."]);
    expect(card.textContent).not.toContain("harbour");
  });

  it("nothing with Tide off, and turning Tide off forgets the lines", () => {
    open();
    fire(decided(phone()));
    act(() => { pendingRequests.value = []; });
    expect(lines()).toHaveLength(1);
    act(() => { labTide.value = false; });
    expect(lines()).toHaveLength(0);
    unwatch(); // what Overlays does when Tide goes off
    expect(settledLines.value).toEqual([]);
  });
});
