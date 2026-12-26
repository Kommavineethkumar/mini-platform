// @vitest-environment happy-dom
// Tide (command.html#tide) and a request answered somewhere else (FLOWS.md NTF-13, "Remote answers needs-you": the desktop
// said nothing when the phone answered). With Tide on, a request this window showed as waiting that the person answers on
// their paired phone (or its lock screen), or that an admin of their organization answers, leaves one plain notice saying
// what was decided and where, whose only button opens it on the Requests page. Answers given on this Mac are not told, a
// lapse is not told here, and nothing here answers, hides, snoozes or undoes a request.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import type { ApprovalRequest, MiniEvent } from "@mini/types";

vi.mock("@mini/kit", async (importOriginal) => {
  const kit = await importOriginal<typeof import("@mini/kit")>();
  return { ...kit, ToastStack: () => null };
});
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

import { labTide } from "../state/labSignals";
import { apps, eventTaps, layout, pendingRequests, toasts } from "../state/store";
import { answeredOf, answeredText, answeredWhere, clearAnsweredTold } from "../state/requestAnswered";
import { clearLapsedTold } from "../state/requestLapsed";
import { Toasts } from "./Overlays";

const MIN = 60_000;
const T0 = Date.parse("2026-12-10T10:00:00Z");
const req = (over: Partial<ApprovalRequest> = {}): ApprovalRequest => ({
  id: "req_1", kind: "action", actor: { kind: "app", appId: "dev.release.bot" }, summary: "git push to harbour/api", risk: "medium",
  status: "pending", limits: {}, createdAt: T0 - 2 * MIN, expiresAt: T0 + 8 * MIN, routedTo: "user", detail: {}, ...over,
} as ApprovalRequest);
const phone = (over: Partial<ApprovalRequest> = {}, via = "phone"): ApprovalRequest =>
  req({ status: "allowed", decision: "allow_once", decidedBy: "user", decidedAt: T0, detail: { decidedVia: via }, ...over });
const decided = (r: ApprovalRequest): MiniEvent => ({ type: "request.decided", at: T0, request: r });
const fire = (ev: MiniEvent) => act(() => { for (const tap of [...eventTaps]) tap(ev); });
const name = (id: string) => (id === "dev.release.bot" ? "Release bot" : undefined);

let root: HTMLElement;
const draw = () => act(() => { render(h(Toasts, {}), root); });

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date(T0));
  toasts.value = [];
  pendingRequests.value = [];
  clearAnsweredTold();
  clearLapsedTold();
  nav.mockReset();
  pages.list = [{ id: "requests" }];
  root = document.createElement("div");
  document.body.appendChild(root);
});
afterEach(() => {
  act(() => { render(null, root); });
  root.remove();
  labTide.value = false;
  pendingRequests.value = [];
  toasts.value = [];
  apps.value = [];
  vi.useRealTimers();
});

describe("what counts as answered elsewhere", () => {
  it("the phone, its lock screen, or the organisation; never this computer's own surfaces", () => {
    expect(answeredWhere(phone())).toBe("phone");
    expect(answeredWhere(phone({}, "lock"))).toBe("lock");
    expect(answeredWhere(req({ status: "allowed", decidedBy: "org:acme", routedTo: "org:acme" }))).toBe("org");
    for (const via of ["menubar", "island", "dashboard"]) expect(answeredWhere(phone({}, via))).toBeNull();
    expect(answeredWhere(req({ status: "allowed", decidedBy: "user" }))).toBeNull(); // this window
    expect(answeredWhere(req({ detail: null }))).toBeNull();
    expect(answeredWhere(req({ detail: "plain words" }))).toBeNull();
  });

  it("only a decided request this window was showing as waiting, and never a lapse", () => {
    const waiting = [req()];
    expect(answeredOf(decided(phone()), waiting)?.where).toBe("phone");
    expect(answeredOf(decided(phone()), [])).toBeNull();
    expect(answeredOf(decided(phone({ status: "expired" })), waiting)).toBeNull();
    expect(answeredOf({ type: "request.updated", at: T0, request: phone() }, waiting)).toBeNull();
    expect(answeredOf({ type: "request.decided", at: T0 }, waiting)).toBeNull();
  });

  it("says what was decided, by whom and where", () => {
    expect(answeredText(phone(), "phone", name)).toBe("You allowed a request from Release bot on your phone: git push to harbour/api.");
    expect(answeredText(phone({ status: "denied", decision: "deny" }), "lock", name))
      .toBe("You did not allow a request from Release bot on your phone's lock screen: git push to harbour/api.");
    expect(answeredText(phone({ kind: "question", decision: "answer", summary: "Which branch?" }), "phone", name))
      .toBe("You answered a question from Release bot on your phone: Which branch?");
    expect(answeredText(phone({ kind: "question", status: "denied", decision: "deny", summary: "" }), "phone", name))
      .toBe("You cancelled a question from Release bot on your phone.");
    expect(answeredText(req({ status: "allowed", decision: "allow_once" }), "org", name))
      .toBe("An admin of your organisation allowed a request from Release bot: git push to harbour/api.");
    expect(answeredText(req({ status: "denied", decision: "deny", actor: { kind: "user" } as ApprovalRequest["actor"] }), "org", name))
      .toBe("An admin of your organisation did not allow your request: git push to harbour/api.");
  });
});

describe("the notice, under Tide", () => {
  it("with Tide on, an answer on the phone leaves one private notice whose button only opens the request", () => {
    labTide.value = true;
    apps.value = [{ id: "dev.release.bot", enabled: true, manifest: { id: "dev.release.bot", name: "Release bot" } }] as unknown as typeof apps.value;
    pendingRequests.value = [req()];
    draw();
    fire(decided(phone()));
    expect(toasts.value).toHaveLength(1);
    const t = toasts.value[0];
    expect(t.text).toBe("You allowed a request from Release bot on your phone: git push to harbour/api.");
    expect(t.private).toBe(true);
    expect(t.icon).toBe("check");
    expect(t.action).toBe("Show in Requests");
    expect(nav).not.toHaveBeenCalled();
    t.onAction?.();
    expect(nav).toHaveBeenCalledWith("requests/req_1");
    // the same event again (a reconnect replays it) tells nothing new
    fire(decided(phone()));
    expect(toasts.value).toHaveLength(1);
  });

  it("an organisation's answer is told; a no carries the cross", () => {
    labTide.value = true;
    pendingRequests.value = [req({ routedTo: "org:acme" })];
    draw();
    fire(decided(req({ routedTo: "org:acme", status: "denied", decision: "deny", decidedBy: "org:acme" })));
    expect(toasts.value).toHaveLength(1);
    expect(toasts.value[0].text).toBe("An admin of your organisation did not allow a request from Bot (not from Mini): git push to harbour/api.");
    expect(toasts.value[0].icon).toBe("x");
  });

  it("answers given on this computer, and lapses, are not told here", () => {
    labTide.value = true;
    pendingRequests.value = [req()];
    draw();
    fire(decided(req({ status: "allowed", decision: "allow_once", decidedBy: "user" })));
    fire(decided(phone({}, "island")));
    fire(decided(phone({}, "menubar")));
    expect(toasts.value).toHaveLength(0);
  });

  it("with Tide off nothing is told, and turning it off stops watching", () => {
    pendingRequests.value = [req()];
    draw();
    fire(decided(phone()));
    expect(toasts.value).toHaveLength(0);
    labTide.value = true;
    draw();
    labTide.value = false;
    draw();
    fire(decided(phone()));
    expect(toasts.value).toHaveLength(0);
  });

  it("while the Requests page is open, or with no Requests page, the notice has no button", () => {
    labTide.value = true;
    pendingRequests.value = [req(), req({ id: "req_2" })];
    draw();
    const before = layout.value;
    layout.value = { ...before, items: [...before.items, { id: "p1", appId: "core", viewId: "requests" } as (typeof before.items)[number]] };
    try {
      fire(decided(phone()));
      expect(toasts.value).toHaveLength(1);
      expect(toasts.value[0].action).toBeUndefined();
    } finally { layout.value = before; }
    pages.list = [];
    fire(decided(phone({ id: "req_2" })));
    expect(toasts.value).toHaveLength(2);
    expect(toasts.value[1].action).toBeUndefined();
  });

  it("the notice changes nothing about the request: it only tells", () => {
    labTide.value = true;
    const waiting = [req()];
    pendingRequests.value = waiting;
    draw();
    fire(decided(phone()));
    expect(pendingRequests.value).toBe(waiting);
    expect(nav).not.toHaveBeenCalled();
  });
});
