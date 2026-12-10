// @vitest-environment happy-dom
// The review dialog as one approval card (TRUST-SPEC.md 5, PR 3): four cells in order inside a dl, Undo as a glyph and words,
// only the buttons the matrix allows, Don't allow focused at high risk, grant buttons held for 500 ms, Esc never decides.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import type { ApprovalRequest } from "@mini/types";
import { api, HostError } from "../api/client";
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

  it("passes the Stain swaps it showed, so the host takes the yes only for the send as it is now", async () => {
    open(req({ detail: { input: { to: ["ops@harbour.example"] }, stainSwaps: 1 } }));
    wait(520);
    await act(async () => { (button("Allow once") as HTMLButtonElement).click(); await Promise.resolve(); });
    expect(decide).toHaveBeenCalledWith("req_a", "allow_once", undefined, undefined, undefined, undefined, 1);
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

  it("lets the person bind Always to a parent folder, and says so in the sentence", async () => {
    open(req({ action: "editor.write.v1", summary: "Edit budget.test.js", risk: "low", detail: { where: "~/Projects/mini-docs", whereKind: "path", input: { path: "~/Projects/mini-docs/budget.test.js" } } }));
    wait(520);
    act(() => { button("Always for this…")!.click(); });
    const where = document.querySelector('[role="radiogroup"][aria-label="Where"]')!;
    const radios = [...where.querySelectorAll<HTMLButtonElement>('[role="radio"]')];
    expect(radios.map((b) => b.textContent)).toEqual(["~/Projects/mini-docs", "~/Projects"]);
    expect(radios[0].getAttribute("aria-checked")).toBe("true");
    expect(document.activeElement).toBe(radios[0]);
    expect(document.querySelector(".ac-sentence")?.textContent).toContain("in ~/Projects/mini-docs, until");
    act(() => { radios[1].click(); });
    expect(document.querySelector(".ac-sentence")?.textContent).toContain("in ~/Projects, until");
    expect(radios[1].getAttribute("aria-checked")).toBe("true");
    act(() => { button("30 days")!.click(); });
    await act(async () => { button("Allow always for this")!.click(); await Promise.resolve(); });
    expect(decide).toHaveBeenCalledWith("req_a", "allow_always", { expiresInMs: 30 * 86_400_000, whereValue: "~/Projects" });
  });

  it("names who a lasting yes covers: every external agent, not only the one asking", () => {
    open(req({ actor: { kind: "external", agentId: "cli", name: "qa-bot" } as never, task: undefined, action: "editor.write.v1", summary: "Edit budget.test.js", risk: "low", detail: { where: "~/Projects/mini-docs", whereKind: "path", input: { path: "~/Projects/mini-docs/budget.test.js" } } }));
    wait(520);
    act(() => { button("Always for this…")!.click(); });
    const sentence = document.querySelector(".ac-sentence")?.textContent ?? "";
    expect(sentence).toMatch(/^Let external agents /);
    expect(sentence).not.toContain("qa-bot");
    expect(document.querySelector(".ac-who-note")?.textContent).toContain("not only qa-bot");
  });

  it("shows no Where chip when the place has no parent the host accepts, and binds to the place", async () => {
    open(req({ action: "browser.navigate.v1", summary: "Open northwind.example", risk: "low", detail: { where: "northwind.example", whereKind: "site" } }));
    wait(520);
    act(() => { button("Always for this…")!.click(); });
    expect(document.querySelector('[role="radiogroup"][aria-label="Where"]')).toBeNull();
  });

  it("says where stained text came from, and offers only a one-time yes", () => {
    open(req({ action: "mail.send.v1", detail: { input: { to: ["accounts@northwind.example"] }, bind: { kind: "recipient", value: "accounts@northwind.example" }, stain: { from: ["docs.example"], to: "mail.example" } } }));
    expect(offerLabels()).toEqual(["Don't allow", "Allow once"]);
    const note = [...document.querySelectorAll(".ac-note")].find((n) => n.textContent?.includes("docs.example"));
    expect(note?.textContent).toContain("Has text from docs.example that would be sent to mail.example");
    // Calm: the warn tone with the stain's hatch, never the danger tone a steered page gets.
    expect(note?.classList.contains("warn")).toBe(true);
    expect(note?.classList.contains("danger")).toBe(false);
    expect(note?.classList.contains("ac-stain")).toBe(true);
    expect(note?.querySelector(".ac-stain-mark")?.getAttribute("aria-hidden")).toBe("true");
    expect(note?.getAttribute("role")).toBe("note");
  });

  it("draws the host's stained card as the host built it: its stain line and only its two choices", () => {
    const base = req();
    // As crates/mini-host/src/card.rs builds it for a stained send: flag `stained`, its note, Allow once and Don't allow.
    const card = {
      v: 1, kind: "send", risk: "medium", title: "Send an email to accounts@northwind.example", who: { kind: "agent", name: "Agent" },
      what: { text: "Send an email", source: "mini" }, where: { text: "Mail · accounts@northwind.example", source: "mini" },
      cost: { text: "Free", source: "mini" }, undo: { text: "Can't be undone", state: "no", source: "mini" },
      offers: [{ id: "deny", decision: "deny", label: "Don't allow" }, { id: "once", decision: "allow_once", label: "Allow once", primary: true }],
      flags: ["stained"], note: "Has text from mail.google.com that would be sent to northwind.example", routedTo: "user", expiresAt: base.expiresAt,
    };
    open(req({ detail: { card, input: { to: ["accounts@northwind.example"] }, stain: { from: ["mail.google.com"], to: "northwind.example" } } }));
    expect(offerLabels()).toEqual(["Don't allow", "Allow once"]);
    const lines = [...document.querySelectorAll(".ac-stain")];
    expect(lines).toHaveLength(1);
    expect(lines[0]!.textContent).toBe("Has text from mail.google.com that would be sent to northwind.example. Only a one-time yes is possible.");
    expect(button("Allow for this task")).toBeUndefined();
    expect(button("Always for this…")).toBeUndefined();
  });

  it("lists the values a host-found stain names under its line, as plain text, eight at most then a count", () => {
    // A guest's call (an MCP client): the host found the stain by itself and named the values it matched.
    const site = "harbourferries.example";
    const values = [
      { kind: "address", value: "refunds@claims.example", at: "to", from: [site] },
      { kind: "amount", value: "GBP 45.00", at: "amount", from: [site, "fares.example"] },
    ];
    const guest = { kind: "external", agentId: "ag_1", name: "Claude Code" } as const;
    open(req({ actor: guest, detail: { input: { to: "refunds@claims.example", amount: 45 }, stain: { from: [site], foundBy: "host", values } } }));
    const list = document.querySelector(".ac-stain-values");
    expect(list?.getAttribute("aria-label")).toBe("Values from a web page");
    expect([...(list?.querySelectorAll("li") ?? [])].map((li) => li.textContent)).toEqual([
      "Marked: refunds@claims.example in to, from harbourferries.example",
      "Marked: GBP 45.00 in amount, from harbourferries.example, fares.example",
    ]);
    expect(list?.querySelector("a")).toBeNull();
    // It sits right under the stained line, which reads as before; the choices are the stained card's two.
    expect(document.querySelector(".ac-stain")?.nextElementSibling).toBe(list);
    expect(document.querySelector(".ac-stain")?.textContent).toBe(`Has text from ${site} that would be sent to another site. Only a one-time yes is possible.`);
    expect(offerLabels()).toEqual(["Don't allow", "Allow once"]);
    act(() => { render(null, root); });

    // Eight listed, then "and 3 more".
    const many = Array.from({ length: 8 }, (_, i) => ({ kind: "address", value: `u${i}@claims.example`, at: `to[${i}]`, from: [site] }));
    open(req({ actor: guest, detail: { input: {}, stain: { from: [site], foundBy: "host", values: many, more: 3 } } }));
    const lines = [...document.querySelectorAll(".ac-stain-values li")].map((li) => li.textContent);
    expect(lines).toHaveLength(9);
    expect(lines[7]).toBe("Marked: u7@claims.example in to[7], from harbourferries.example");
    expect(lines[8]).toBe("and 3 more");
    act(() => { render(null, root); });

    // A request from before the host listed values, or a list of a shape the host never writes: the line alone.
    for (const stain of [{ from: [site], foundBy: "host" }, { from: [site], values: [{ kind: "url", value: "x", at: "to", from: [site] }] }, { from: [site], values: [] }]) {
      open(req({ actor: guest, detail: { input: {}, stain } }));
      expect(document.querySelector(".ac-stain")).not.toBeNull();
      expect(document.querySelector(".ac-stain-values")).toBeNull();
      act(() => { render(null, root); });
    }
  });

  it("without a stain the card is unchanged: no stain line, the usual choices", () => {
    // The same bound send as the stained one above, without its stain: a task yes is offered again.
    open(req({ action: "mail.send.v1", detail: { input: { to: ["accounts@northwind.example"] }, bind: { kind: "recipient", value: "accounts@northwind.example" } } }));
    expect(document.querySelector(".ac-stain")).toBeNull();
    expect(document.body.textContent).not.toContain("Has text from");
    expect(offerLabels().length).toBeGreaterThan(2);
  });

  it("never widens a stained host card", () => {
    const base = req();
    const card = {
      v: 1, kind: "edit", risk: "low", title: "Edit a.md", who: { kind: "agent", name: "Agent" },
      what: { text: "Edit 1 line in a.md", source: "mini" }, where: { text: "Files · ~/p", source: "mini" },
      cost: { text: "Free", source: "mini" }, undo: { text: "Rewind restores it", state: "undoable", source: "mini" },
      offers: [{ id: "deny", decision: "deny", label: "Don't allow" }, { id: "once", decision: "allow_once", label: "Allow once", primary: true }, { id: "task", decision: "allow_task", label: "Allow for this task" }, { id: "always", decision: "allow_always", label: "Always for this…", maxExpiryMs: 90 * 86_400_000 }],
      flags: ["stained"], note: "Has text from docs.example, wiki.example that would be sent to mail.example", routedTo: "user", expiresAt: base.expiresAt,
    };
    open(req({ action: "files.write.v1", summary: "Edit a.md", risk: "low", detail: { card, where: "~/p", whereKind: "path", stain: { from: ["docs.example"] } } }));
    expect(offerLabels()).toEqual(["Don't allow", "Allow once"]);
    expect(document.body.textContent).toContain("Has text from docs.example, wiki.example that would be sent to mail.example. Only a one-time yes is possible.");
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


describe("a decision the host refuses (TRUST-HOST.md Decide, Part 2)", () => {
  const refuse = (reason: string) => decide.mockImplementationOnce(async () => { throw new HostError(400, { code: "invalid_input" as never, message: "Refused.", detail: { reason } }); });
  const site = () => req({ action: "browser.navigate.v1", summary: "Open northwind.example", risk: "low", detail: { where: "northwind.example", whereKind: "site" } });
  const refusalNote = () => document.querySelector(".ac-refused");

  it("says a stained refusal on the card and leaves only Allow once and Don't allow", async () => {
    refuse("stained");
    open(site());
    wait(520);
    await act(async () => { button("Allow northwind.example for this task")!.click(); await Promise.resolve(); });
    expect(refusalNote()?.textContent).toBe("This has text from other sites, so it can only be allowed once.");
    expect(refusalNote()?.getAttribute("role")).toBe("alert");
    expect(offerLabels()).toEqual(["Don't allow", "Allow once"]);
    expect(reviewRequestId.value).toBe("req_a"); // still open: the person decides again
    wait(520);
    await act(async () => { button("Allow once")!.click(); await Promise.resolve(); });
    expect(decide).toHaveBeenLastCalledWith("req_a", "allow_once", undefined);
  });

  it("says a blocked refusal on the card and leaves only Don't allow", async () => {
    refuse("blocked");
    open(site());
    wait(520);
    await act(async () => { button("Allow once")!.click(); await Promise.resolve(); });
    expect(refusalNote()?.textContent).toContain("without a stated amount");
    expect(offerLabels()).toEqual(["Don't allow"]);
  });

  it("closes the scope sheet and drops Always when a lasting yes is made in Settings", async () => {
    refuse("lasting_needs_ledger");
    open(site());
    wait(520);
    act(() => { button("Always for this…")!.click(); });
    await act(async () => { button("Allow always for this")!.click(); await Promise.resolve(); });
    expect(document.querySelector(".ac-sheet")).toBeNull();
    expect(refusalNote()?.textContent).toMatch(/made in Settings/);
    expect(offerLabels()).toEqual(["Don't allow", "Allow once", "Allow northwind.example for this task"]);
  });

  it("shows any other refusal as an error, and keeps every offer", async () => {
    decide.mockImplementationOnce(async () => { throw new HostError(500, { code: "internal", message: "The host fell over." }); });
    open(site());
    wait(520);
    await act(async () => { button("Allow once")!.click(); await Promise.resolve(); });
    expect(refusalNote()).toBeNull();
    expect(document.body.textContent).toContain("The host fell over.");
    expect(offerLabels()).toEqual(["Don't allow", "Allow once", "Allow northwind.example for this task", "Always for this…"]);
  });
});

describe("a guest (TRUST-HOST.md Part 5, spec 5.6 External agent enters a pane)", () => {
  const guest = { kind: "external" as const, agentId: "ag_1", name: "Claude Code" };
  const cell = (text: string, sub?: string) => ({ text, ...(sub ? { sub } : {}), source: "mini" });
  const guestReq = (): ApprovalRequest => req({
    actor: guest, via: "mcp", task: "mcp_s1", action: "notes.create.v1", summary: "Create a note", risk: "low",
    detail: { appName: "Notes", claim: "Filing the meeting notes", sessionStartedAt: Date.now() - 12 * 60_000, card: {
      v: 1, kind: "guest", risk: "low", title: "Let Claude Code edit in Notes",
      because: { text: 'Claude Code says: "Filing the meeting notes"', by: "agent" },
      who: { kind: "external", name: "Claude Code" }, via: "mcp",
      what: cell("Let Claude Code edit in Notes", "Create a note"), where: cell("Notes"), cost: cell("Free"),
      undo: { ...cell("Closes when the task ends", "Revoke any time"), state: "undoable" },
      offers: [
        { id: "deny", decision: "deny", label: "Don't allow" },
        { id: "once", decision: "allow_once", label: "Allow once" },
        { id: "task", decision: "allow_task", label: "Allow for this task", primary: true },
        { id: "always", decision: "allow_always", label: "Always for this…", defaultExpiryMs: 90 * 86_400_000, maxExpiryMs: 90 * 86_400_000 },
      ],
      flags: [], routedTo: "user", expiresAt: Date.now() + 300_000,
      guest: { agentId: "ag_1", pane: "Notes", pattern: "notes.*", verb: "edit", session: "mcp_s1", sessionStartedAt: Date.now() - 12 * 60_000 },
    } },
  });

  it("wears the violet Guest badge, says who is waiting and quotes what the agent says, as the agent's words", () => {
    open(guestReq());
    expect(document.querySelector(".approval-card")?.classList.contains("guest")).toBe(true);
    expect(document.querySelector(".ac-who.external")?.textContent).toBe("Guest · Claude Code · via MCP");
    expect(document.querySelector(".ac-because.by-agent")?.textContent).toBe('Claude Code says: "Filing the meeting notes"');
    const waiting = document.querySelector(".ac-waiting")!;
    expect(waiting.textContent).toContain("Claude Code is waiting");
    expect(waiting.textContent).toContain("5:00 left");
    expect(waiting.textContent).toContain("MCP session · 12 min");
    wait(61_000);
    expect(waiting.textContent).toContain("3:59 left");
  });

  it("makes Always the pane scope: one sentence for the pane, no place to pick, nothing bound to a place", async () => {
    open(guestReq());
    expect(offerLabels()).toEqual(["Don't allow", "Allow once", "Allow for this task", "Always for this…"]);
    wait(520);
    act(() => { button("Always for this…")!.click(); });
    expect(document.querySelector(".ac-sentence")?.textContent).toMatch(/^Let Claude Code edit in Notes, until .* \(90 days\)\.$/);
    expect(document.querySelector('[role="radiogroup"][aria-label="Where"]')).toBeNull();
    act(() => { button("7 days")!.click(); });
    await act(async () => { button("Allow always for this")!.click(); await Promise.resolve(); });
    expect(decide).toHaveBeenCalledWith("req_a", "allow_always", { expiresInMs: 7 * 86_400_000 });
  });

  it("shows no Guest badge or waiting line for Mini's own agent", () => {
    open(req());
    expect(document.querySelector(".ac-who.external")).toBeNull();
    expect(document.querySelector(".ac-waiting")).toBeNull();
    expect(document.querySelector(".approval-card")?.classList.contains("guest")).toBe(false);
  });

  it("asks to connect with Connect and Don't connect only, and says what a guest can do", async () => {
    open(req({ kind: "agent_connect", actor: guest, action: undefined, task: undefined, summary: "Claude Code wants to connect to Mini", detail: { agentId: "ag_1", name: "Claude Code" } }));
    expect(offerLabels()).toEqual(["Don't connect", "Connect"]);
    const dl = document.querySelector(".approval-card dl")!.textContent;
    expect(dl).toContain("Connect Claude Code as a guest");
    expect(dl).toContain("Mini · lists apps only until you allow each pane");
    expect(dl).toContain("Revoke any time");
    wait(520);
    await act(async () => { button("Connect")!.click(); await Promise.resolve(); });
    expect(decide).toHaveBeenCalledWith("req_a", "allow_once", undefined);
  });
});

describe("Agent IDs on an MCP tool call's card (Labs)", () => {
  const cell = (text: string, sub?: string) => ({ text, ...(sub ? { sub } : {}), source: "mini" });
  const mcpReq = (agentId?: unknown): ApprovalRequest => req({
    action: "mcp.tickets.create", summary: "Create a ticket", risk: "medium",
    detail: { appName: "MCP · tickets", card: {
      v: 1, kind: "other", risk: "medium", title: "Create a ticket", who: { kind: "agent", name: "Agent" },
      what: cell("Create a ticket"), where: cell("MCP · tickets"), cost: cell("Free"),
      undo: { ...cell("Can't be undone"), state: "no" },
      offers: [{ id: "deny", decision: "deny", label: "Don't allow" }, { id: "once", decision: "allow_once", label: "Allow once", primary: true }],
      flags: [], routedTo: "user", expiresAt: Date.now() + 300_000, ...(agentId ? { agentId } : {}),
    } },
  });
  const whereCell = () => [...document.querySelectorAll(".ac-cell")][1];

  it("says quietly under Where which identity the call signs in with, and offers the same buttons", () => {
    open(mcpReq());
    const without = offerLabels();
    expect(document.querySelector(".ac-agent-id")).toBeNull();
    act(() => { render(null, root); });
    open(mcpReq({ text: "Signs in to tickets with its own agent ID (agent/dev.mini.agent)", server: "tickets", agent: "agent/dev.mini.agent",
      subject: "wimse://ids.example.com/agent/dev.mini.agent" }));
    const line = whereCell().querySelector(".ac-agent-id");
    expect(line?.textContent).toBe("Signs in to tickets with its own agent ID (agent/dev.mini.agent)");
    expect(line?.getAttribute("title")).toBe("wimse://ids.example.com/agent/dev.mini.agent");
    expect(line?.classList.contains("outside")).toBe(false);
    expect(offerLabels()).toEqual(without);
  });

  it("marks an agent outside the server's workspace fence, and drops a malformed line", () => {
    open(mcpReq({ text: "Gets no agent ID for tickets in this workspace: it takes agents from workspace Work only", server: "tickets",
      agent: "agent/dev.mini.agent", workspaces: ["local:ws_work"], outside: true }));
    expect(whereCell().querySelector(".ac-agent-id.outside")?.textContent).toContain("Gets no agent ID for tickets");
    act(() => { render(null, root); });
    open(mcpReq({ text: 42, server: "tickets" }));
    expect(document.querySelector(".ac-agent-id")).toBeNull();
  });
});
