// @vitest-environment happy-dom
// A decision the host refuses on the Requests page (TRUST-HOST.md "Decide", Part 2) is said in the approval card's plain words,
// and the buttons it rules out go away. Don't allow and Allow once stay; Allow once becomes the main button if the main one went.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import type { ApprovalRequest } from "@mini/types";
import { api, HostError } from "../../api/client";
import { cardFromLegacy } from "../../state/trustModel";
import { RequestsPage } from "../requests";
import { must } from "../../testSupport";

const req = (o: Partial<ApprovalRequest> = {}): ApprovalRequest => ({
  id: "req_1", kind: "action", action: "notes.create.v1", actor: { kind: "agent", runId: "run_42", appId: "dev.mini.agent" }, summary: "Make a note",
  detail: {}, risk: "medium", status: "pending", limits: {}, createdAt: Date.now(), expiresAt: Date.now() + 10 * 60_000, routedTo: "user", ...o,
});
const refusal = (reason: string) => new HostError(400, { code: "invalid_input" as never, message: `refused: ${reason}`, detail: { reason } });

let root: HTMLElement;
let decide: ReturnType<typeof vi.fn>;
let toast: ReturnType<typeof vi.fn>;
beforeEach(() => {
  vi.spyOn(api, "requests").mockImplementation(async () => [req()]);
  decide = vi.fn(async () => ({}) as never);
  vi.spyOn(api, "decide").mockImplementation(decide as never);
  toast = vi.fn();
  root = document.createElement("div"); document.body.appendChild(root);
});
afterEach(() => { act(() => { render(null, root); }); root.remove(); vi.restoreAllMocks(); });

const flush = async () => { for (let i = 0; i < 4; i++) await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); };
const mount = async () => { act(() => { render(h(RequestsPage, { navigate() {}, openApp() {}, toast }), root); }); await flush(); };
const labels = () => [...root.querySelectorAll<HTMLButtonElement>("button")].map((b) => b.textContent?.trim());
const button = (t: string) => [...root.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent?.trim() === t);
const press = async (t: string) => { await act(async () => { button(t)!.click(); }); await flush(); };

describe("Hands on the desk in Requests", () => {
  const desktop = (op: string) => req({ kind: "capability", capability: "host.desktop", action: `cap:host.desktop.${op}`, task: "run_42", detail: { op } });

  it.each(["snapshot", "windows", "press", "setValue"])("does not add lasting choices to the one-use %s card", async (op) => {
    const r = desktop(op);
    vi.mocked(api.requests).mockResolvedValue([{ ...r, detail: { op, card: cardFromLegacy(r) } }]);
    await mount();
    expect(labels()).toEqual(expect.arrayContaining(["Don't allow", "Allow once"]));
    expect(button("More ways to allow")).toBeUndefined();
    expect(button("Allow for this task")).toBeUndefined();
    expect(button("Always allow")).toBeUndefined();
    expect(decide).not.toHaveBeenCalled();
  });

  it("does not restore Allow once if the card permits only refusal", async () => {
    const r = desktop("snapshot");
    const card = cardFromLegacy(r);
    vi.mocked(api.requests).mockResolvedValue([{ ...r, detail: { op: "snapshot", card: { ...card, offers: card.offers.filter((o) => o.id === "deny") } } }]);
    await mount();
    expect(button("Don't allow")).toBeTruthy();
    expect(button("Allow once")).toBeUndefined();
    expect(button("More ways to allow")).toBeUndefined();
    expect(decide).not.toHaveBeenCalled();
  });

  it.each(["action", "capability", "card", "offers"])("keeps only refusal when the desktop request lacks %s", async (field) => {
    const r = desktop("snapshot");
    const card = cardFromLegacy(r);
    r.detail.card = field === "card" ? undefined : field === "offers" ? { ...card, offers: undefined } : card;
    if (field === "action") r.action = undefined;
    if (field === "capability") r.capability = undefined;
    vi.mocked(api.requests).mockResolvedValue([r]);
    await mount();
    expect(button("Don't allow")).toBeTruthy();
    expect(button("Allow once")).toBeUndefined();
    expect(button("More ways to allow")).toBeUndefined();
    expect(decide).not.toHaveBeenCalled();
  });

  it("keeps the next desktop request the person selected when an earlier decision finishes", async () => {
    const a = desktop("snapshot");
    const pending = (id: string, summary: string) => {
      const r = { ...a, id, summary };
      return { ...r, detail: { ...r.detail, card: cardFromLegacy(r) } };
    };
    const first = pending("req_first", "Read Desktop snapshot one");
    const second = pending("req_second", "Read Desktop snapshot two");
    const third = pending("req_third", "Read Desktop snapshot three");
    let result = [first, second, third];
    vi.mocked(api.requests).mockImplementation(async () => result);
    let finish = () => {};
    decide.mockImplementationOnce(() => new Promise((resolve) => { finish = () => resolve({}); }));
    await mount();
    const detail = () => root.querySelector(".rq-head h2")?.textContent;
    expect(detail()).toBe(first.summary);
    await press("Allow once");
    expect(decide).toHaveBeenCalledExactlyOnceWith(first.id, "allow_once", undefined);

    const row = [...root.querySelectorAll<HTMLButtonElement>("button.row")].find((b) => b.textContent?.includes(third.summary));
    act(() => { must(row, third.summary).click(); });
    expect(detail()).toBe(third.summary);

    result = [{ ...first, status: "allowed", decision: "allow_once" }, second, third];
    await act(async () => { finish(); });
    await flush();
    expect(toast).toHaveBeenCalledWith("Allowed once");
    expect(detail()).toBe(third.summary);
    expect(decide).toHaveBeenCalledTimes(1);

    await press("Allow once");
    expect(decide).toHaveBeenLastCalledWith(third.id, "allow_once", undefined);
  });

  it.each([false, true])("keeps keyboard focus when a Desktop decision settles without carrying it to another request (moved: %s)", async (moved) => {
    const desktopCard = (op: string, title: string, expiresAfter: number) => {
      const r = { ...desktop(op), id: `req_${expiresAfter}`, summary: title, expiresAt: Date.now() + expiresAfter };
      return { ...r, detail: { ...r.detail, card: cardFromLegacy(r) } };
    };
    const first = desktopCard("snapshot", "Read snapshot one", 40_000);
    const second = desktopCard("snapshot", "Read snapshot two", 50_000);
    const pressCard = desktopCard("press", "Press the test control", 60_000);
    let result = [first, second];
    vi.mocked(api.requests).mockImplementation(async () => result);
    let finish = () => {};
    decide.mockImplementationOnce(() => new Promise((resolve) => { finish = () => resolve({}); }));
    await mount();
    const detail = () => root.querySelector(".rq-head h2")?.textContent;
    expect(detail()).toBe(first.summary);
    const once = must(button("Allow once"), "first snapshot decision");
    act(() => { once.focus(); });
    await press("Allow once");
    expect(decide).toHaveBeenCalledExactlyOnceWith(first.id, "allow_once", undefined);
    const other = must([...root.querySelectorAll<HTMLButtonElement>("button.row")].find((b) => b.textContent?.includes(second.summary)), "second snapshot row");
    if (moved) act(() => { other.focus(); });
    result = [{ ...first, status: "allowed", decision: "allow_once" }, second, pressCard];
    await act(async () => { finish(); });
    await flush();
    await act(async () => { await new Promise(requestAnimationFrame); });
    expect(detail()).toBe(second.summary);
    expect(toast).toHaveBeenCalledWith("Allowed once");
    expect(document.activeElement).toBe(moved ? other : root.querySelector("h1"));
    expect(decide).toHaveBeenCalledExactlyOnceWith(first.id, "allow_once", undefined);

    const next = must([...root.querySelectorAll<HTMLButtonElement>("button.row")].find((b) => b.textContent?.includes(pressCard.summary)), "press row");
    act(() => { next.focus(); next.click(); });
    await flush();
    expect(detail()).toBe(pressCard.summary);
    expect(button("More ways to allow")).toBeUndefined();
    expect(button("Always allow")).toBeUndefined();
    expect(button("Allow for this task")).toBeUndefined();
    expect(button("Allow once")).toBeTruthy();
    expect(decide).toHaveBeenCalledExactlyOnceWith(first.id, "allow_once", undefined);
  });

  it.each([false, true])("keeps keyboard position when the Desktop request's time runs out (moved: %s)", async (moved) => {
    vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout", "setInterval", "clearInterval"] });
    const outside = document.createElement("button");
    document.body.appendChild(outside);
    try {
      const request = { ...desktop("snapshot"), expiresAt: Date.now() + 1_500 };
      vi.mocked(api.requests).mockResolvedValue([{ ...request, detail: { ...request.detail, card: cardFromLegacy(request) } }]);
      act(() => { render(h(RequestsPage, { navigate() {}, openApp() {}, toast }), root); });
      await act(async () => { await vi.advanceTimersByTimeAsync(20); });
      const allow = must(button("Allow once"), "snapshot decision");
      const heading = must(root.querySelector<HTMLElement>(".rq-head h2"), "snapshot title");
      act(() => { allow.focus(); });
      expect(document.activeElement).toBe(allow);
      if (moved) act(() => { outside.focus(); });
      await act(async () => { await vi.advanceTimersByTimeAsync(2_000); });
      expect(button("Allow once")).toBeUndefined();
      expect(root.textContent).toContain("This request expired.");
      expect(decide).not.toHaveBeenCalled();
      expect(document.activeElement).toBe(moved ? outside : heading);
    } finally {
      outside.remove();
      vi.useRealTimers();
    }
  });

  it.each([false, true])("keeps keyboard position when a refused Desktop control disappears (moved: %s)", async (moved) => {
    const r = desktop("snapshot");
    vi.mocked(api.requests).mockResolvedValue([{ ...r, detail: { ...r.detail, card: cardFromLegacy(r) } }]);
    let finish = () => {};
    decide.mockImplementationOnce(() => new Promise((_, reject) => { finish = () => reject(refusal("blocked")); }));
    await mount();

    const allow = must(button("Allow once"), "Allow once");
    const heading = must(root.querySelector<HTMLElement>(".rq-head h2"), "request title");
    const outside = document.createElement("button");
    document.body.appendChild(outside);
    try {
      act(() => { allow.focus(); });
      expect(document.activeElement).toBe(allow);
      await press("Allow once");
      if (moved) act(() => { outside.focus(); });
      await act(async () => { finish(); });
      await flush();

      expect(button("Allow once")).toBeUndefined();
      expect(root.textContent).toContain("This can only be declined.");
      expect(decide).toHaveBeenCalledExactlyOnceWith(r.id, "allow_once", undefined);
      expect(document.activeElement).toBe(moved ? outside : heading);
    } finally {
      outside.remove();
    }
  });

  it("keeps an explicit task offer for a task, without adding Always", async () => {
    const r = desktop("snapshot");
    const card = cardFromLegacy(r);
    const offers = [...card.offers, { id: "task", decision: "allow_task", label: "Allow for this task" }];
    r.detail.card = { ...card, kind: "guest", risk: "low", offers };
    vi.mocked(api.requests).mockResolvedValue([{ ...r, risk: "low", via: "mcp" }]);
    await mount();
    await press("More ways to allow");
    expect(button("Allow for this task")).toBeTruthy();
    expect(button("Always allow")).toBeUndefined();
    expect(decide).not.toHaveBeenCalled();
  });
});

describe("the Requests page's decision bar", () => {
  it("moves the focus to the first way it showed when More ways to allow is pressed", async () => {
    await mount();
    act(() => { must(button("More ways to allow"), "More ways to allow").focus(); });
    await press("More ways to allow");
    expect(button("More ways to allow")).toBeUndefined();
    expect(document.activeElement).toBe(button("Allow for this task"));
  });

  it("keeps the countdown in tabular numerals, as a time", async () => {
    await mount();
    const t = root.querySelector<HTMLTimeElement>(".rq-head time.num");
    expect(t).toBeTruthy();
    expect(t?.dateTime).toMatch(/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/);
    expect(t?.textContent).toMatch(/\d/);
  });

  it("names who is asking as a group, and tells a failed check from a caution by glyph and word, not colour alone", async () => {
    vi.spyOn(api, "requests").mockImplementation(async () => [req({ detail: { checks: [{ ok: true, text: "Signed" }, { ok: "warn", text: "New site" }, { ok: false, text: "Expired key" }] } })]);
    await mount();
    expect(root.querySelector('[aria-label="Who is asking"]')?.getAttribute("role")).toBe("group");
    const checks = [...root.querySelectorAll<HTMLElement>(".req-check")];
    expect(checks.map((c) => c.textContent)).toEqual(["Passed: Signed", "Caution: New site", "Failed: Expired key"]);
    const glyphs = checks.map((c) => c.querySelector("svg")?.outerHTML);
    expect(new Set(glyphs).size).toBe(3);
  });
});

describe("a refused decision on the Requests page", () => {
  it("says the plain sentence and keeps only what the refusal leaves", async () => {
    decide.mockRejectedValueOnce(refusal("stained"));
    await mount();
    // Simple first: the longer-lasting choices wait behind one button.
    expect(labels()).toEqual(expect.arrayContaining(["Don't allow", "Allow once", "More ways to allow"]));
    expect(button("Always allow")).toBeUndefined();
    await press("More ways to allow");
    expect(labels()).toEqual(expect.arrayContaining(["Don't allow", "Allow once", "Allow for this task", "Always allow"]));
    await press("Allow for this task");
    expect(root.textContent).toContain("This has text from other sites, so it can only be allowed once.");
    expect(root.textContent).not.toContain("refused: stained");
    expect(button("Allow for this task")).toBeUndefined();
    expect(button("Always allow")).toBeUndefined();
    expect(button("Don't allow")).toBeTruthy();
    expect(button("Allow once")!.className).toContain("primary");
    expect(toast).not.toHaveBeenCalled();
    await press("Allow once");
    expect(decide).toHaveBeenLastCalledWith("req_1", "allow_once", undefined);
    expect(toast).toHaveBeenCalledWith("Allowed once");
  });

  it("leaves only Don't allow, not the main button, for a blocked request", async () => {
    decide.mockRejectedValueOnce(refusal("blocked"));
    await mount();
    await press("Allow once");
    expect(root.textContent).toContain("This can only be declined.");
    expect(button("Allow once")).toBeUndefined();
    expect(button("Don't allow")!.className).not.toContain("primary");
  });

  it("shows any other error as before", async () => {
    decide.mockRejectedValueOnce(new HostError(409, { code: "conflict" as never, message: "This request is already allowed." }));
    await mount();
    await press("More ways to allow");
    await press("Always allow");
    expect(root.textContent).toContain("This request is already allowed.");
    expect(button("Always allow")).toBeTruthy();
  });
});
