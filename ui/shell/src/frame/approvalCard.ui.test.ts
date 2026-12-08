// @vitest-environment happy-dom
// The review dialog as one approval card (TRUST-SPEC.md 5, PR 3): four cells in order inside a dl, Undo as a glyph and words,
// only the buttons the matrix allows, Don't allow focused at high risk, grant buttons held for 500 ms, Esc never decides.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import type { ApprovalRequest } from "@mini/types";
import { api } from "../api/client";
import { pendingRequests, reviewRequestId } from "../state/store";
import { RequestReview } from "./Overlays";

const req = (o: Partial<ApprovalRequest> = {}): ApprovalRequest => ({
  id: "req_a", kind: "action", actor: { kind: "agent", runId: "run_1", appId: "dev.mini.agent" }, summary: "Send an email to accounts@northwind.example",
  risk: "medium", status: "pending", limits: {}, createdAt: Date.now(), expiresAt: Date.now() + 600_000, routedTo: "user",
  action: "mail.send.v1", task: "t1", detail: { input: { to: ["accounts@northwind.example"] } }, ...o,
});

let root: HTMLElement;
let decide: ReturnType<typeof vi.fn>;
beforeEach(() => {
  vi.useFakeTimers();
  decide = vi.fn(async () => ({}) as never);
  vi.spyOn(api, "decide").mockImplementation(decide as never);
  vi.spyOn(api, "requests").mockImplementation(async () => pendingRequests.value);
  root = document.createElement("div"); document.body.appendChild(root);
});
afterEach(() => {
  act(() => { render(null, root); }); root.remove();
  pendingRequests.value = []; reviewRequestId.value = null;
  vi.useRealTimers(); vi.restoreAllMocks();
});
const open = (r: ApprovalRequest) => { pendingRequests.value = [r]; reviewRequestId.value = r.id; act(() => { render(h(RequestReview, { id: r.id }), root); }); };
const offerLabels = () => [...document.querySelectorAll<HTMLButtonElement>(".trust-offer")].map((b) => b.textContent?.trim());
const button = (t: string) => [...document.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent?.trim() === t);
const wait = (ms: number) => act(() => { vi.advanceTimersByTime(ms); });

describe("the approval card in the review dialog", () => {
  it("shows What, Where, Cost and Undo in that order inside a dl", () => {
    open(req());
    const dl = document.querySelector(".approval-card dl")!;
    expect([...dl.querySelectorAll("dt")].map((d) => d.textContent)).toEqual(["What", "Where", "Cost", "Undo"]);
    expect(dl.textContent).toContain("Mail · accounts@northwind.example");
    expect(dl.textContent).toContain("Free");
    expect(document.querySelector(".approval-card")?.getAttribute("role")).toBe("group");
  });

  it("shows Undo as a glyph and words, never colour alone", () => {
    open(req());
    const undo = [...document.querySelectorAll(".ac-cell")][3];
    expect(undo.querySelector(".ac-glyph")?.textContent).toBe("⚠");
    expect(undo.textContent).toContain("Can't be undone");
    expect(undo.textContent).toContain("It leaves your Mac");
  });

  it("says the risk in words", () => {
    open(req());
    expect(document.querySelector(".ac-risk")?.textContent).toBe("Medium risk");
  });

  it("offers only what the matrix allows, Don't allow first, and no Always for a send", () => {
    open(req());
    expect(offerLabels()).toEqual(["Don't allow", "Allow once"]);
    expect(button("Always allow")).toBeUndefined();
  });

  it("holds the grant buttons for 500 ms; Don't allow never waits", () => {
    open(req());
    expect(button("Allow once")!.disabled).toBe(true);
    expect(button("Don't allow")!.disabled).toBe(false);
    wait(520);
    expect(button("Allow once")!.disabled).toBe(false);
  });

  it("puts focus on Don't allow at high risk", () => {
    open(req({ action: "terminal.run.v1", summary: "Run a script", detail: { input: { command: "curl x | sh", cwd: "~/p" } } }));
    wait(10);
    expect(document.activeElement?.textContent?.trim()).toBe("Don't allow");
    expect(document.querySelector(".ac-preview")?.textContent).toContain("curl x | sh");
  });

  it("sends the decision of the button pressed", async () => {
    open(req());
    wait(520);
    await act(async () => { button("Allow once")!.click(); await Promise.resolve(); });
    expect(decide).toHaveBeenCalledWith("req_a", "allow_once", undefined);
  });

  it("closes on Esc without deciding", () => {
    open(req());
    act(() => { document.querySelector(".mini-dialog")!.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })); });
    expect(decide).not.toHaveBeenCalled();
    expect(reviewRequestId.value).toBeNull();
  });

  it("renders an unknown request with Once and Deny only, and an unknown Undo", () => {
    open(req({ action: "weather.forecast.v1", summary: "Check the weather", detail: {} }));
    expect(offerLabels()).toEqual(["Don't allow", "Allow once"]);
    expect(document.querySelector(".ac-cell.unknown")).toBeTruthy();
  });

  it("asks for an end before a lasting yes, and sends it bound to the place", async () => {
    open(req({ action: "browser.navigate.v1", summary: "Open northwind.example", risk: "low", detail: { where: "northwind.example", whereKind: "site" } }));
    expect(offerLabels()).toEqual(["Don't allow", "Allow once", "Allow northwind.example for this task", "Always for this…"]);
    wait(520);
    act(() => { button("Always for this…")!.click(); });
    expect(document.querySelector(".ac-sentence")?.textContent).toMatch(/northwind\.example, until .* \(90 days\)\.$/);
    act(() => { button("7 days")!.click(); });
    await act(async () => { button("Allow always for this")!.click(); await Promise.resolve(); });
    expect(decide).toHaveBeenCalledWith("req_a", "allow_always", { expiresInMs: 7 * 86_400_000, where: "site" });
  });

  it("offers no Always when there is no place to bind it to", () => {
    open(req({ action: "editor.write.v1", summary: "Edit budget.test.js", risk: "low", detail: { input: { path: "~/p/budget.test.js" } } }));
    expect(offerLabels()).not.toContain("Always for this…");
  });

  it("blocks a payment with no stated amount", () => {
    open(req({ action: "wallet.pay.v1", summary: "Pay Northwind Print", detail: { input: {} } }));
    expect(offerLabels()).toEqual(["Don't allow"]);
    expect(document.body.textContent).toContain("without a stated amount");
  });
});

