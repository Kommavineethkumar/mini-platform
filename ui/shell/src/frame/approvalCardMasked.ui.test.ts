// @vitest-environment happy-dom
// Round two hundred and twenty-one: the shell's own review of a waiting request (the approval card in the review dialog, its
// "Request details", the request toast and island line, and the Requests page) shows a value from the call with every card
// or routing number the shared rule finds masked (state/stainNumber.ts, the Agent's `numberMasked` and `numbersMasked`), in
// text, titles and accessible names alike, always before a cut; with no lab, as the card has none. The request, its input and
// the decision sent are unchanged: a yes still approves the real call.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import type { ApprovalRequest } from "@mini/types";
import { api } from "../api/client";
import { layout, pendingRequests, reviewRequestId } from "../state/store";
import { numberMasked, numbersMasked } from "../state/stainNumber";
import { CLICK_GUARD_MS, cardFor, detailMasked, linesMasked, shownText } from "../state/trustModel";
import { glanceRequest } from "../state/glanceSafe";
import { RequestsPage } from "../pages/requests";
import { RequestReview, requestToasts } from "./Overlays";
import { must } from "../testSupport";

/** Full digits that must never show: a card number written four ways, and a routing number written two. */
const FULL = ["4242 4242", "4242.4242", "4242/4242", "4242_4242", "4242-4242", "4242424242424242", "5555 5555", "021000021", "021/000"];
const AGENT = { kind: "agent", runId: "run_1", appId: "dev.mini.agent" } as const;
const req = (o: Partial<ApprovalRequest>): ApprovalRequest => ({
  id: "req_m", kind: "action", actor: AGENT, appId: "dev.mini.agent", summary: "Send card 4242 4242 4242 4242 to billing",
  risk: "medium", status: "pending", limits: {}, createdAt: Date.now(), expiresAt: Date.now() + 600_000, routedTo: "user", ...o,
} as ApprovalRequest);
const send = () => req({
  action: "mail.send.v1",
  detail: { input: { to: ["4242.4242.4242.4242", "021/000/021", "billing@ferries.example"], body: "Card 4242_4242_4242_4242, exp 12/28", amount: 4242424242424242, sent: "10.12.2026" } },
});
const everything = (el: ParentNode) => [el.textContent ?? "", ...[...el.querySelectorAll("[title],[aria-label]")].flatMap((e) => [e.getAttribute("title") ?? "", e.getAttribute("aria-label") ?? ""])].join("\n");
const noDigits = (text: string, what: string) => { for (const full of FULL) expect(text, `${what}: ${full}`).not.toContain(full); };

describe("the shell's copy of the masking rule", () => {
  it("is the Agent's: a whole card or routing number tight, a card number in words in place, the rest as written", () => {
    expect(numberMasked("4242.4242.4242.4242")).toBe("•••• 4242");
    expect(numberMasked("021/000/021")).toBe("•••••• 021");
    expect(numberMasked("10.12.2026")).toBeUndefined();
    expect(numbersMasked("4242_4242_4242_4242")).toBe("•••• 4242");
    expect(numbersMasked("Pay 4242 - 4242 - 4242 - 4242 and 5555/5555/5555/4444 by 10.12.2026")).toBe("Pay •••• 4242 and •••• 4444 by 10.12.2026");
    for (const v of ["10.12.2026", "+44 20 7946 0958", "192.168.1.1", "EUR 4242.42", "refunds@cards.example", "order 021000021", ""]) {
      expect(numbersMasked(v), v).toBe(v);
    }
    // round two hundred and twenty-four: a labelled routing number inside other words is masked by its last three
    expect(numbersMasked("routing 021000021 is labelled")).toBe("routing •••••• 021 is labelled");
  });

  it("masks every string (line by line) and whole number in a detail, keeps its keys and shape, and changes nothing given", () => {
    const d = { input: { to: ["4242.4242.4242.4242", "me@home.example"], card: 4242424242424242, n: 3, note: "a\n021000021\nCard 5555 5555 5555 4444" }, ok: true, at: null };
    const before = structuredClone(d);
    expect(detailMasked(d)).toEqual({ input: { to: ["•••• 4242", "me@home.example"], card: "•••• 4242", n: 3, note: "a\n•••••• 021\nCard •••• 4444" }, ok: true, at: null });
    expect(d).toEqual(before);
    expect(linesMasked("021000021\n10.12.2026")).toBe("•••••• 021\n10.12.2026");
    expect(shownText("token: abc")).toBe("(looks like a secret, hidden)");
  });

  it("masks a request's summary on the toast and island line, and says nothing more while someone else may be looking", () => {
    expect(glanceRequest({ summary: "Pay 4242/4242/4242/4242", actor: "Agent", kindLabel: "Pay" }, "you").text).toBe("Pay •••• 4242");
    expect(glanceRequest({ summary: "Pay 4242/4242/4242/4242", actor: "Agent", kindLabel: "Pay" }, "beside").text).toBe("Agent is asking you something");
  });
});

describe("the approval card the shell builds", () => {
  it("masks the title, every cell and the preview before any cut, and leaves the request as it is", () => {
    const r = send();
    const before = structuredClone(r);
    const card = cardFor(r);
    expect(card.title).toBe("Send card •••• 4242 to billing");
    expect(card.where.text).toBe("Mail · •••• 4242 +2 others");
    expect(card.preview?.text).toBe("•••• 4242\n•••••• 021\nbilling@ferries.example");
    expect(r).toEqual(before);
  });

  it("masks a long place before it is cut, so no part of the number shows", () => {
    const r = req({ action: "files.delete.v1", summary: "Delete the statement", detail: { input: { path: "/Users/me/Documents/billing/cards/4242-4242-4242-4242/statement.pdf" } } });
    const card = cardFor(r);
    expect(card.where.text).toContain("•••• 4242");
    expect(card.where.text).not.toMatch(/4242-|-4242/);
  });

  it("masks a command and its folder, line by line in the preview", () => {
    const r = req({ action: "terminal.run.v1", summary: "Run a script", detail: { input: { command: "pay --card 4242.4242.4242.4242\n021000021", cwd: "/tmp/4242424242424242" } } });
    const card = cardFor(r);
    expect(card.what.text).toBe("Run: pay --card •••• 4242\n•••••• 021");
    expect(card.preview?.text).toBe("pay --card •••• 4242\n•••••• 021");
    expect(card.where.text).toBe("Terminal · /tmp/•••• 4242");
  });

  it("masks a host card's words as the host sent them, its offers and decisions untouched", () => {
    const r = req({
      action: "pay.send.v1",
      detail: {
        card: {
          v: 1, kind: "pay", risk: "high", title: "Pay with 4242 4242 4242 4242",
          what: { text: "Card 4242.4242.4242.4242", sub: "or 5555 5555 5555 4444", source: "mini" },
          where: { text: "021/000/021", source: "mini" }, cost: { text: "EUR 42.42", source: "mini" },
          undo: { text: "Can't be undone", state: "no", source: "mini" },
          preview: { kind: "text", text: "card: 4242_4242_4242_4242\n021000021\ndate: 10.12.2026" },
          offers: [{ id: "deny", decision: "deny", label: "Don't allow" }, { id: "once", decision: "allow_once", label: "Allow once", primary: true }],
          flags: [], routedTo: "user", expiresAt: Date.now() + 600_000,
        },
      },
    });
    const before = structuredClone(r);
    const card = cardFor(r);
    expect([card.title, card.what.text, card.what.sub, card.where.text, card.cost.text]).toEqual(["Pay with •••• 4242", "Card •••• 4242", "or •••• 4444", "•••••• 021", "EUR 42.42"]);
    expect(card.preview?.text).toBe("card: •••• 4242\n•••••• 021\ndate: 10.12.2026");
    expect(card.offers.map((o) => o.decision)).toEqual(["deny", "allow_once"]);
    expect(r).toEqual(before);
  });
});

describe("in the shell", () => {
  let root: HTMLElement;
  beforeEach(() => {
    root = document.createElement("div"); document.body.appendChild(root);
    layout.value = { ...layout.value, items: [] };
  });
  afterEach(() => {
    act(() => { render(null, root); }); root.remove();
    pendingRequests.value = []; reviewRequestId.value = null;
    vi.restoreAllMocks();
  });

  it("the review dialog shows every word, name and request detail masked, and Allow once approves the real request", async () => {
    const decide = vi.spyOn(api, "decide").mockImplementation((async () => ({})) as never);
    vi.spyOn(api, "requests").mockImplementation(async () => pendingRequests.value);
    const r = send();
    const before = structuredClone(r);
    pendingRequests.value = [r]; reviewRequestId.value = r.id;
    act(() => { render(h(RequestReview, { id: r.id }), root); });
    const dialog = must(document.querySelector(".mini-dialog"), "dialog");
    const all = everything(document.body);
    expect(all).toContain("Send card •••• 4242 to billing");
    // "Request details" (closed, still in the page) is masked too, its other words as written
    const raw = must(dialog.querySelector(".ac-raw .mono-box"), "request details").textContent ?? "";
    expect(raw).toContain("\"•••• 4242\"");
    expect(raw).toContain("\"•••••• 021\"");
    expect(raw).toContain("Card •••• 4242, exp 12/28");
    expect(raw).toContain("10.12.2026");
    noDigits(all, "dialog");
    await act(async () => { await new Promise((res) => setTimeout(res, CLICK_GUARD_MS + 50)); });
    await act(async () => { must(dialog.querySelector<HTMLButtonElement>(".trust-once"), "Allow once").click(); });
    expect(decide).toHaveBeenCalledWith(r.id, "allow_once", undefined);
    expect(r).toEqual(before);
  });

  it("the request toast shows the summary masked", () => {
    pendingRequests.value = [send()];
    const t = must(requestToasts().find((x) => x.id === "req:req_m"), "toast");
    expect(t.text).toBe("Send card •••• 4242 to billing");
  });

  it("the Requests page shows the summary and what the request carries masked", async () => {
    vi.spyOn(api, "requests").mockImplementation(async () => [send()]);
    act(() => { render(h(RequestsPage, { navigate() {}, openApp() {}, toast() {} }), root); });
    for (let i = 0; i < 4; i++) await act(async () => { await new Promise((res) => setTimeout(res, 0)); });
    const text = everything(root);
    expect(text).toContain("Send card •••• 4242 to billing");
    expect(text).toContain("•••••• 021");
    expect(text).toContain("Card •••• 4242, exp 12/28");
    expect(text).toContain("10.12.2026");
    noDigits(text, "Requests");
  });
});
