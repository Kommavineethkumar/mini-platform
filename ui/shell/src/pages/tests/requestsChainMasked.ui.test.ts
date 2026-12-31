// @vitest-environment happy-dom
// Round two hundred and thirty-three: the Requests page's chain names a vault item with a card or routing number in its name
// masked ("Vault · Visa •••• 4242"), and Activity's line for any event (not only a request's) masks one too, in the list, its
// titles and the sheet's heading. The request, the event, Activity's search and Export JSON are as written.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { Icon } from "@mini/kit";
import type { ActivityEvent, ApprovalRequest } from "@mini/types";
import { api } from "../../api/client";
import { ActivityPage } from "../activity";
import { applyFilter, eventSummaryShown, exportPayload } from "../activity/logic";
import type { PageProps } from "../common/shell";
import { RequestsPage } from "../requests";
import { chain } from "../requests/logic";

const FULL = ["4242 4242", "4242424242424242", "4242-4242", "021000021", "5555 5555"];
const everything = (el: ParentNode) => [el.textContent ?? "", ...[...el.querySelectorAll("[title],[aria-label]")].flatMap((e) => [e.getAttribute("title") ?? "", e.getAttribute("aria-label") ?? ""])].join("\n");
const noDigits = (text: string, what: string) => { for (const full of FULL) expect(text, `${what}: ${full}`).not.toContain(full); };

const AGENT = { kind: "agent", runId: "run_1", appId: "dev.mini.agent" } as const;
const cred = (item: Record<string, unknown>): ApprovalRequest => ({
  id: "req_v", kind: "credential", actor: AGENT, summary: "Fill a saved card on ferries.example", detail: { item },
  risk: "high", status: "pending", limits: {}, createdAt: Date.now(), expiresAt: Date.now() + 600_000, routedTo: "user",
} as ApprovalRequest);

let root: HTMLElement;
beforeEach(() => { root = document.createElement("div"); document.body.appendChild(root); });
afterEach(() => { act(() => { render(null, root); }); root.remove(); for (const d of document.querySelectorAll("[role=dialog]")) d.remove(); vi.restoreAllMocks(); });
const flush = async (n = 4) => { for (let i = 0; i < n; i++) await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); };

describe("the Requests page's chain", () => {
  it("names a vault item with a card or routing number in its name masked, and the request is unchanged", () => {
    const r = cred({ title: "Visa 4242 4242 4242 4242" });
    const before = structuredClone(r);
    expect(chain(r, {}).map((n) => n.label)).toEqual(["You", "Agent", "Vault · Visa •••• 4242"]);
    expect(chain(cred({ title: "4242-4242-4242-4242" }), {}).pop()?.label).toBe("Vault · •••• 4242");
    expect(chain(cred({ title: "Payroll, routing 021000021" }), {}).pop()?.label).toBe("Vault · Payroll, routing •••••• 021");
    expect(chain(cred({ site: "4242424242424242" }), {}).pop()?.label).toBe("Vault · •••• 4242");
    expect(r).toEqual(before);
  });

  it("leaves a name with no card or routing number as written", () => {
    expect(chain(cred({ title: "github.com · vinny" }), {}).pop()?.label).toBe("Vault · github.com · vinny");
    expect(chain(cred({ title: "Order 021000021, version 1.2.3" }), {}).pop()?.label).toBe("Vault · Order 021000021, version 1.2.3");
    expect(chain(cred({}), {}).pop()?.label).toBe("Vault");
  });

  it("shows the chain masked on the page", async () => {
    vi.spyOn(api, "requests").mockImplementation(async () => [cred({ title: "Visa 4242 4242 4242 4242", site: "ferries.example" })]);
    act(() => { render(h(RequestsPage, { navigate() {}, openApp() {}, toast() {} }), root); });
    await flush();
    const who = root.querySelector('[aria-label="Who is asking"]');
    expect(who?.textContent).toContain("Vault · Visa •••• 4242");
    noDigits(everything(root), "Requests");
  });
});

describe("the Requests page's detail, read without colour", () => {
  const glyph = (name: string) => { const el = document.createElement("div"); render(h(Icon, { name, size: 14 }), el); return el.innerHTML; };
  const show = async (r: ApprovalRequest) => {
    vi.spyOn(api, "requests").mockImplementation(async () => [r]);
    act(() => { render(h(RequestsPage, { navigate() {}, openApp() {}, toast() {} }), root); });
    await flush();
  };

  it("names the 'Who is asking' chain as a group", async () => {
    await show(cred({ title: "Visa 4242 4242 4242 4242" }));
    const who = root.querySelector('[aria-label="Who is asking"]');
    expect(who?.getAttribute("role")).toBe("group");
  });

  it("gives a failed check its own glyph and a spoken word, apart from a caution and a pass", async () => {
    const r = { ...cred({}), detail: { checks: [{ ok: true, text: "Site matches" }, { ok: "warn", text: "New payee" }, { ok: false, text: "Card expired" }] } } as ApprovalRequest;
    await show(r);
    const rows = [...root.querySelectorAll(".req-check")];
    expect(rows.map((x) => x.querySelector(".sr-only")?.textContent)).toEqual(["Passed: ", "Caution: ", "Failed: "]);
    expect(rows.map((x) => x.textContent)).toEqual(["Passed: Site matches", "Caution: New payee", "Failed: Card expired"]);
    const icons = rows.map((x) => x.querySelector("svg")?.parentElement?.innerHTML);
    expect(icons).toEqual([glyph("check"), glyph("warn"), glyph("x")]);
    expect(icons[2]).not.toBe(icons[1]);
  });

  it("keeps a pending request's countdown in a tabular <time> that carries when it runs out", async () => {
    const r = cred({});
    await show(r);
    const time = root.querySelector(".rq-head time.num[datetime]");
    expect(time?.getAttribute("datetime")).toBe(new Date(r.expiresAt).toISOString());
    expect(time?.textContent).not.toBe("");
  });
});

describe("Activity's line for an event that is not a request", () => {
  const ev = (id: string, kind: string, summary: string): ActivityEvent => ({ id, at: Date.now() - 60_000, actor: AGENT, kind, summary, result: "ok", detail: { card: "4242 4242 4242 4242" } });
  const events = () => [ev("1", "action.invoke", "Paid card 4242 4242 4242 4242 for the ferry"), ev("2", "capability.call", "Read routing 021000021 for payroll"), ev("3", "app.installed", "Installed Notes 1.2.3")];

  it("is masked as a request's is; the event is unchanged", () => {
    const list = events();
    const before = structuredClone(list);
    expect(list.map(eventSummaryShown)).toEqual(["Paid card •••• 4242 for the ferry", "Read routing •••••• 021 for payroll", "Installed Notes 1.2.3"]);
    expect(list).toEqual(before);
  });

  it("but the search reads the log as written, and Export JSON keeps it as written", () => {
    const list = events();
    expect(applyFilter(list, { actor: "all", app: "", q: "\"4242 4242 4242 4242 for\"", range: "90d" }).map((e) => e.id)).toEqual(["1"]);
    const body = exportPayload(list, {}).body;
    expect(body).toContain("Paid card 4242 4242 4242 4242 for the ferry");
    expect(body).toContain("Read routing 021000021 for payroll");
  });

  it("shows no card or routing number in the list, its titles or the sheet's heading", async () => {
    vi.spyOn(api, "activity").mockResolvedValue(events());
    vi.spyOn(api, "activityStats").mockResolvedValue({ days: [], totals: {} });
    vi.spyOn(api, "agents").mockResolvedValue([]);
    const props = { navigate: vi.fn(), openApp: () => {}, toast: () => {}, params: {} } as unknown as PageProps;
    act(() => { render(h(ActivityPage, props), root); });
    await flush(6);
    const rows = [...root.querySelectorAll<HTMLElement>("tbody tr")];
    const text = rows.map((r) => r.textContent ?? "").join("\n");
    expect(text).toContain("Paid card •••• 4242 for the ferry");
    expect(text).toContain("Read routing •••••• 021 for payroll");
    expect(text).toContain("Installed Notes 1.2.3");
    noDigits(everything(root), "activity list");
    await act(async () => { rows.find((r) => r.textContent?.includes("Paid card"))?.click(); });
    await flush(3);
    const sheet = [...document.querySelectorAll<HTMLElement>("[role=dialog]")].find((d) => d.textContent?.includes("Make a rule"));
    expect(sheet?.textContent).toContain("Paid card •••• 4242 for the ferry");
  });
});
