// @vitest-environment happy-dom
// A decision the host refuses on the Requests page (TRUST-HOST.md "Decide", Part 2) is said in the approval card's plain words,
// and the buttons it rules out go away. Don't allow and Allow once stay; Allow once becomes the main button if the main one went.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import type { ApprovalRequest } from "@mini/types";
import { api, HostError } from "../../api/client";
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
