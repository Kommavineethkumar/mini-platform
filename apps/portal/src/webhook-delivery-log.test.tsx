// @vitest-environment happy-dom
// PTL-40: a SIEM webhook shows its delivery log (when, which event, what came of it) from the portal's own record, and
// "Send test event" says the event was queued instead of claiming it arrived.
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { deliveryEvent, deliveryResult, normDelivery, testWebhookWords } from "./governance";
import { DeliveryLog, WebhooksSection } from "./sections/Governance";
import type { Webhook } from "./types";

const must = <T,>(v: T | null | undefined, what = "value"): T => { if (v == null) throw new Error(`missing ${what}`); return v; };

const state = vi.hoisted(() => ({ rows: [] as unknown[] | null, calls: [] as string[], req: [] as string[] }));
const request = vi.hoisted(() => vi.fn());
const testEvent = vi.hoisted(() => vi.fn());
vi.mock("./session", () => ({ useSession: () => ({ org: { id: "acme" } }) }));
vi.mock("./host", async (orig) => ({ ...(await orig<typeof import("./host")>()), mini: { portal: { request } } }));
vi.mock("./portal", async (orig) => ({
  ...(await orig<typeof import("./portal")>()),
  webhooks: async () => [hook, secondHook],
  testWebhook: testEvent,
  webhookDeliveries: async (o: string, id: string) => {
    state.calls.push(`${o} ${id}`);
    const { normDelivery: norm } = await import("./governance");
    return state.rows === null ? null : state.rows.map(norm);
  },
}));

describe("delivery words", () => {
  it("reads the portal's delivery rows and keeps the payload out", () => {
    const d = normDelivery({ id: "whd1", webhookId: "wh1", eventAction: "webhook.test", payload: { secret: "x" }, signature: "sha256=ab", status: "failed", attempts: 2, lastError: "503 Service Unavailable", createdAt: 10, deliveredAt: null });
    expect(d).toEqual({ id: "whd1", event: "webhook.test", status: "failed", attempts: 2, error: "503 Service Unavailable", createdAt: 10, deliveredAt: null });
    expect(normDelivery(null)).toMatchObject({ status: "pending", attempts: 0, error: null });
  });
  it("words each result with a tone, and says when it took more than one try", () => {
    expect(deliveryResult({ status: "delivered", attempts: 1, error: null })).toEqual({ label: "Delivered", tone: "ok", detail: "" });
    expect(deliveryResult({ status: "delivered", attempts: 3, error: null })).toMatchObject({ label: "Delivered after 3 tries", tone: "warn" });
    expect(deliveryResult({ status: "failed", attempts: 1, error: "503" })).toEqual({ label: "Failed", tone: "danger", detail: "503" });
    expect(deliveryResult({ status: "pending", attempts: 0, error: null })).toMatchObject({ label: "Waiting to send", tone: "neutral" });
    expect(deliveryResult({ status: "pending", attempts: 1, error: "timeout" })).toEqual({ label: "Retrying", tone: "warn", detail: "timeout" });
    expect(deliveryEvent("webhook.test")).toBe("Test event");
    expect(deliveryEvent("member.remove")).toBe("member.remove");
    expect(deliveryEvent("")).toBe("Audit event");
  });
  it("says a queued test event is queued, not delivered", () => {
    expect(testWebhookWords({ ok: true, queued: true })).toEqual({ text: "Test event queued. It shows in the delivery log once it is sent.", tone: "ok" });
    expect(testWebhookWords({ ok: true, status: 200 })).toEqual({ text: "Test event delivered (200)", tone: "ok" });
    expect(testWebhookWords({ ok: false, status: 503, error: "down" })).toEqual({ text: "The receiver did not accept the test event (503): down", tone: "error" });
  });
});

describe("the client call", () => {
  it("asks the portal's delivery route and treats a missing route as no log", async () => {
    const portal = await vi.importActual<typeof import("./portal")>("./portal");
    request.mockImplementation(async (_account: string, _method: string, path: string) => {
      state.req.push(path);
      return { deliveries: [{ id: "d1", eventAction: "webhook.test", status: "delivered", attempts: 1, createdAt: 5, deliveredAt: 6 }] };
    });
    portal.setAccount("acct");
    const rows = await portal.webhookDeliveries("acme", "wh 1");
    expect(rows).toEqual([{ id: "d1", event: "webhook.test", status: "delivered", attempts: 1, error: null, createdAt: 5, deliveredAt: 6 }]);
    expect(state.req.at(-1)).toBe("/orgs/acme/webhooks/wh%201/deliveries?limit=20");
    request.mockRejectedValueOnce({ code: "not_found", status: 404, message: "Not found" });
    expect(await portal.webhookDeliveries("acme", "wh1")).toBeNull();
  });
  it("marks a test event the portal only queued", async () => {
    const portal = await vi.importActual<typeof import("./portal")>("./portal");
    request.mockResolvedValueOnce({ delivery: { id: "whd", status: "pending", signature: "sha256=x" }, queued: true });
    portal.setAccount("acct");
    expect(await portal.testWebhook("acme", "wh1")).toMatchObject({ queued: true });
  });
});

const root = document.createElement("div");
const flush = async () => { for (let i = 0; i < 5; i++) await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); };
const hook: Webhook = { id: "wh1", url: "https://siem.example.test/ingest" };
const secondHook: Webhook = { id: "wh2", url: "https://second.example.test/ingest" };
beforeEach(() => { state.rows = []; state.calls = []; document.body.append(root); });
afterEach(() => { render(null, root); root.remove(); });

describe("the delivery log", () => {
  it("lists each delivery with its event and result", async () => {
    state.rows = [
      { id: "d2", eventAction: "webhook.test", status: "delivered", attempts: 1, createdAt: Date.UTC(2026, 11, 3, 10, 11), deliveredAt: Date.UTC(2026, 11, 3, 10, 11) },
      { id: "d1", eventAction: "member.remove", status: "failed", attempts: 1, lastError: "503 Service Unavailable", createdAt: Date.UTC(2026, 11, 3, 10, 6), deliveredAt: null },
    ];
    act(() => render(h(DeliveryLog, { org: "acme", webhook: hook, gen: 0 }), root));
    await flush();
    expect(state.calls).toEqual(["acme wh1"]);
    const text = root.textContent ?? "";
    expect(text).toContain("Test event");
    expect(text).toContain("Delivered");
    expect(text).toContain("member.remove");
    expect(text).toContain("Failed");
    expect(text).toContain("503 Service Unavailable");
    expect(root.querySelector("[aria-label='Deliveries to https://siem.example.test/ingest']")).toBeTruthy();
  });
  it("reads again when a test event was sent", async () => {
    act(() => render(h(DeliveryLog, { org: "acme", webhook: hook, gen: 0 }), root));
    await flush();
    act(() => render(h(DeliveryLog, { org: "acme", webhook: hook, gen: 1 }), root));
    await flush();
    expect(state.calls).toEqual(["acme wh1", "acme wh1"]);
  });
  it("says so when nothing was sent, or the portal keeps no log", async () => {
    act(() => render(h(DeliveryLog, { org: "acme", webhook: hook, gen: 0 }), root));
    await flush();
    expect(root.textContent).toContain("Nothing sent to this webhook yet");
    state.rows = null;
    act(() => render(h(DeliveryLog, { org: "acme", webhook: hook, gen: 2 }), root));
    await flush();
    expect(root.textContent).toContain("keeps no delivery log");
  });
});


it("queues a test event once per webhook while other destinations remain independent", async () => {
  const finish = new Map<string, () => void>();
  testEvent.mockReset().mockImplementation((_org: string, id: string) =>
    new Promise(resolve => { finish.set(id, () => resolve({ queued: true })); }));
  try {
    await act(() => render(h(WebhooksSection, { editable: true }), root));
    await flush();
    const actions = () => [...root.querySelectorAll("button")].filter(b => b.textContent === "Send test event" || b.textContent === "Sending…");
    const [first, second] = actions();
    if (!first || !second) throw new Error("Missing test-event buttons");
    await act(() => { first.click(); first.click(); second.click(); });
    expect(testEvent.mock.calls).toEqual([["acme", "wh1"], ["acme", "wh2"]]);
    expect(actions().map(b => b.disabled)).toEqual([true, true]);
    await act(async () => finish.get("wh2")?.());
    await flush();
    expect(actions().map(b => b.disabled)).toEqual([true, false]);
    expect(state.calls).toEqual(["acme wh2"]);
  } finally {
    for (const resolve of finish.values()) resolve();
    await flush();
    testEvent.mockReset();
  }
});

it("does not replace the log the operator opened while another test event was pending", async () => {
  let complete!: (result: { queued: boolean }) => void;
  testEvent.mockReset().mockImplementation(() => new Promise(resolve => { complete = resolve; }));
  await act(() => render(h(WebhooksSection, { editable: true }), root));
  await flush();
  const rows = root.querySelectorAll("li.portal-row");
  const button = (n: number, label: string) => must(Array.from(rows[n].querySelectorAll("button")).find(b => b.textContent === label), label);
  await act(() => button(0, "Send test event").click());
  await act(() => button(1, "Delivery log").click());
  await flush();
  expect(state.calls).toEqual(["acme wh2"]);
  expect(button(1, "Hide delivery log")).toBeDefined();

  await act(() => complete({ queued: true }));
  await flush();
  expect(button(1, "Hide delivery log")).toBeDefined();
  expect(button(0, "Delivery log")).toBeDefined();
  expect(state.calls).toEqual(["acme wh2"]);
  expect(testEvent.mock.calls).toEqual([["acme", "wh1"]]);
});
