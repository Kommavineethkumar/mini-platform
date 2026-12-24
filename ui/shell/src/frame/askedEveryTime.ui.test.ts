// @vitest-environment happy-dom
// A call that is asked every time (`asks: "every-time"`, CONTRACT § 4.2): the host's lists are on the card in the review and on the
// Requests page, only one run can be allowed, a compact surface never answers it, and what the agent wrote is nowhere.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import type { ApprovalRequest } from "@mini/types";
import { api } from "../api/client";
import { RequestsPage } from "../pages/requests/index";
import { pendingRequests, reviewRequestId } from "../state/store";
import { cardFor, cardKey, inPlace } from "../state/trustModel";
import { RequestReview } from "./Overlays";

const card = (servers: string[]) => ({
  v: 1, kind: "run", risk: "medium", title: "Run “Orders”", who: { kind: "agent", name: "Agent" },
  what: { text: "8 requests, 2 change data" }, where: { text: servers[0] }, cost: { text: "Free" }, undo: { text: "Can't be undone", state: "no" },
  facts: [{ title: "Sends 8 requests", lines: ["Sign in", "Create order"], more: 6 }, { title: `Goes to ${servers.length} servers`, lines: servers }, { title: 4, lines: "wrong shape" }],
  factNotes: ["2 of them change data on the server: “Sign in” and “Create order”."], flags: [],
  offers: [{ id: "deny", decision: "deny", label: "Don't run" }, { id: "once", decision: "allow_once", label: "Run once", primary: true }],
});
const req = (servers = ["127.0.0.1:4010", "shop.example"]): ApprovalRequest => ({
  id: "req_e", kind: "action", actor: { kind: "agent", runId: "run_1", appId: "dev.mini.agent" }, summary: "Agent wants to run “Orders”", risk: "medium",
  status: "pending", limits: {}, createdAt: Date.now(), expiresAt: Date.now() + 600_000, routedTo: "user", action: "testing.run.v1", task: "t1",
  detail: { everyTime: true, input: {}, card: card(servers) },
});

let root: HTMLElement;
beforeEach(() => {
  vi.spyOn(api, "requests").mockImplementation(async () => [req()]);
  root = document.createElement("div"); document.body.appendChild(root);
});
afterEach(() => {
  act(() => { render(null, root); }); root.remove();
  pendingRequests.value = []; reviewRequestId.value = null; vi.restoreAllMocks();
});
const texts = (sel: string) => [...document.querySelectorAll(sel)].map((x) => x.textContent?.trim() ?? "");
const lists = () => texts(".ac-facts h4").map((t, i) => [t, [...document.querySelectorAll(".ac-facts ul")[i].children].map((x) => x.textContent)]);
const SHOWN = [["Sends 8 requests", ["Sign in", "Create order", "and 6 more"]], ["Goes to 2 servers", ["127.0.0.1:4010", "shop.example"]]];

describe("a call that is asked every time", () => {
  it("shows every list whole in the review, and takes one run or none", () => {
    pendingRequests.value = [req()]; reviewRequestId.value = "req_e";
    act(() => { render(h(RequestReview, { id: "req_e" }), root); });
    expect(lists()).toEqual(SHOWN);
    expect(texts(".ac-facts p")).toEqual(["2 of them change data on the server: “Sign in” and “Create order”."]);
    expect(texts(".trust-offer")).toEqual(["Don't run", "Run once"]);
  });

  it("shows the same on the Requests page, with no limits to set and no lasting yes", async () => {
    act(() => { render(h(RequestsPage, { navigate() {}, openApp() {}, toast() {}, params: { id: "req_e" } }), root); });
    for (let i = 0; i < 4; i++) await act(async () => { await new Promise((r) => setTimeout(r, 0)); });
    expect(lists()).toEqual(SHOWN);
    expect(texts("button")).toEqual(expect.arrayContaining(["Don't run", "Run once"]));
    expect(texts("button").filter((t) => /always|allow|chat|session|task/i.test(t))).toEqual([]);
    expect(document.querySelector(".req-limits")).toBeNull();
  });

  it("is never answered in a toast, the island or the menu bar", () => {
    expect(inPlace(cardFor(req()))).toBe(false);
    expect(inPlace({ ...cardFor(req()), facts: undefined })).toBe(true);
  });

  it("holds the buttons again when a server on the card changes", () => {
    expect(cardKey(cardFor(req()))).not.toBe(cardKey(cardFor(req(["127.0.0.1:4010", "other.example"]))));
  });
});
