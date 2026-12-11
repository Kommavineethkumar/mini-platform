// @vitest-environment happy-dom
// Labs Stain on the Requests page's list: a waiting request that carries a value a page showed says "Carries a value from
// {site}" in its row, only with the lab on, never the value; a decided one and the lab off show nothing.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import type { ApprovalRequest } from "@mini/types";
import { api } from "../../api/client";
import { stainLabOn } from "../../state/stainLab";
import { RequestsPage } from "../requests";
import { must } from "../../testSupport";

const RAW = "refunds@claims.example";
const SITE = "harbourferries.example";
const stain = { from: [SITE], foundBy: "host", values: [{ kind: "address", value: RAW, at: "to", from: [SITE] }] };
const req = (id: string, o: Partial<ApprovalRequest> = {}): ApprovalRequest => ({
  id, kind: "action", action: "mail.send.v1", actor: { kind: "agent", runId: "run_42", appId: "dev.mini.agent" }, summary: `Send the claim ${id}`,
  detail: { input: { to: RAW }, stain }, risk: "medium", status: "pending", limits: {}, createdAt: Date.now(), expiresAt: Date.now() + 10 * 60_000, routedTo: "user", ...o,
});

let root: HTMLElement;
beforeEach(() => {
  vi.spyOn(api, "requests").mockImplementation(async () => [req("a"), req("b", { detail: { input: {} } })]);
  root = document.createElement("div"); document.body.appendChild(root);
});
afterEach(() => { act(() => { render(null, root); }); root.remove(); stainLabOn.value = false; vi.restoreAllMocks(); });

const flush = async () => { for (let i = 0; i < 4; i++) await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); };
const mount = async () => { act(() => { render(h(RequestsPage, { navigate() {}, openApp() {}, toast() {} }), root); }); await flush(); };
const rows = () => [...root.querySelectorAll<HTMLButtonElement>("button.row")];
const hintsIn = (el: Element) => [...el.querySelectorAll("[data-stain-hint]")].map((x) => x.textContent);

describe("the Requests list's Stain hint", () => {
  it("is on the stained waiting row with the lab on, and leaks no value into the list", async () => {
    stainLabOn.value = true;
    await mount();
    const [a, b] = rows();
    expect(hintsIn(must(a))).toEqual([`Carries a value from ${SITE}`]);
    expect(hintsIn(must(b))).toEqual([]);
    for (const r of rows()) expect(r.innerHTML).not.toContain(RAW);
  });

  it("is not there with the lab off", async () => {
    await mount();
    expect(rows().flatMap(hintsIn)).toEqual([]);
  });
});
