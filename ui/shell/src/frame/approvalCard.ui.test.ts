// @vitest-environment happy-dom
// The review dialog as one approval card (TRUST-SPEC.md 5, PR 3): four cells in order inside a dl, Undo as a glyph and words,
// only the buttons the matrix allows, Don't allow focused at high risk, grant buttons held for 500 ms, Esc never decides.
import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import type { ApprovalRequest, MiniEvent, StainKept } from "@mini/types";
import { api, HostError } from "../api/client";
import { AGENT_APP } from "../state/labs";
import { cardFromLegacy } from "../state/trustModel";
import { apps, contexts, eventTaps, pendingRequests, reviewRequestId } from "../state/store";
import { RequestReview } from "./Overlays";
import { must } from "../testSupport";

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
  pendingRequests.value = []; reviewRequestId.value = null; contexts.value = null;
  vi.useRealTimers(); vi.restoreAllMocks();
});
const open = (r: ApprovalRequest) => { pendingRequests.value = [r]; reviewRequestId.value = r.id; act(() => { render(h(RequestReview, { id: r.id }), root); }); };
const offerLabels = () => [...document.querySelectorAll<HTMLButtonElement>(".trust-offer")].map((b) => b.textContent?.trim());
const button = (t: string | RegExp) => [...document.querySelectorAll<HTMLButtonElement>("button")].find((b) => { const s = b.textContent?.trim() ?? ""; return typeof t === "string" ? s === t : t.test(s); });
const wait = (ms: number) => act(() => { vi.advanceTimersByTime(ms); });
const MORE = "More ways to allow";
/** Once the card may be pressed: show the longer ways to allow, and wait out the guard they start. */
const moreWays = () => { wait(520); act(() => { must(button(MORE), "More ways to allow").click(); }); wait(520); };

describe("the approval card in the review dialog", () => {
  it("shows What, Where, Cost and Undo in that order inside a dl", () => {
    open(req());
    const dl = document.querySelector(".approval-card dl")!;
    expect([...dl.querySelectorAll("dt")].map((d) => d.textContent)).toEqual(["What", "Where", "Cost", "Undo"]);
    expect(dl.textContent).toContain("Mail · accounts@northwind.example");
    expect(dl.textContent).toContain("Free");
    expect(document.querySelector(".approval-card")?.getAttribute("role")).toBe("group");
  });

  it("says what is private in a call and who would see it, and offers only a yes for once", () => {
    const line = "Has “Dentist, Dr Rao” from your Schedule. Everyone in Launch would see it.";
    const cell = (text: string) => ({ text, source: "mini" });
    const card = {
      v: 1, kind: "edit", risk: "low", title: "Add a task to the board", who: { kind: "agent", name: "Mini" }, what: cell("Add “Pricing page”"), where: cell("Board"), cost: cell("Free"),
      undo: { state: "undoable", text: "You can undo this", source: "mini" }, flags: ["private"], private: line, routedTo: "user", expiresAt: Date.now() + 60_000,
      offers: [{ id: "deny", decision: "deny", label: "Don't allow" }, { id: "once", decision: "allow_once", label: "Allow once", primary: true }],
    };
    open(req({ action: "teamboard.task.create.v1", risk: "low", detail: { input: { title: "Pricing page" }, card } as never }));
    expect([...document.querySelectorAll(".ac-note")].map((n) => n.textContent)).toEqual([line]);
    expect(offerLabels()).toEqual(["Don't allow", "Allow once"]);
    expect(button(MORE)).toBeUndefined();
  });

  it("shows Undo as a glyph and words, never colour alone", () => {
    open(req());
    const undo = [...document.querySelectorAll(".ac-cell")][3];
    expect(undo.querySelector(".ac-glyph")?.textContent).toBe("⚠");
    expect(undo.textContent).toContain("Can't be undone");
    expect(undo.textContent).toContain("It leaves your computer");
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

  it.each([false, true])("only closes the Desktop snapshot review whose decision finished (newer review: %s)", async (superseded) => {
    const snap = (id: string, summary: string): ApprovalRequest => {
      const r = req({ id, summary, kind: "capability", capability: "host.desktop", action: "cap:host.desktop.snapshot", detail: { op: "snapshot" } });
      return { ...r, detail: { ...r.detail, card: cardFromLegacy(r) } };
    };
    const first = snap("req_first_snapshot", "Read first synthetic snapshot");
    const latest = snap("req_latest_snapshot", "Read newer synthetic snapshot");
    let settle = () => {};
    const held = new Promise((resolve) => { settle = () => resolve({}); });
    decide.mockImplementationOnce(() => held);
    const Reviews = () => {
      const id = reviewRequestId.value;
      return id ? h(RequestReview, { id }) : null;
    };
    act(() => {
      pendingRequests.value = [first];
      reviewRequestId.value = first.id;
      render(h(Reviews, {}), root);
    });
    wait(550);
    expect(offerLabels()).toEqual(["Don't allow", "Allow once"]);
    await act(async () => { must(button("Allow once"), "first snapshot once").click(); });
    expect(decide).toHaveBeenCalledExactlyOnceWith(first.id, "allow_once", undefined);

    if (superseded) {
      act(() => {
        pendingRequests.value = [first, latest];
        reviewRequestId.value = latest.id;
      });
      wait(550);
      expect(root.textContent).toContain(latest.summary);
      expect(offerLabels()).toEqual(["Don't allow", "Allow once"]);
    }
    await act(async () => {
      pendingRequests.value = superseded ? [latest] : [];
      settle();
      await held;
    });
    expect(decide).toHaveBeenCalledExactlyOnceWith(first.id, "allow_once", undefined);
    if (!superseded) {
      expect(reviewRequestId.value).toBeNull();
      expect(button("Allow once")).toBeUndefined();
      return;
    }
    expect(reviewRequestId.value).toBe(latest.id);
    expect(root.textContent).toContain(latest.summary);
    let settleLatest = () => {};
    const late = new Promise((resolve) => { settleLatest = () => resolve({}); });
    decide.mockImplementationOnce(() => late);
    await act(async () => { must(button("Allow once"), "newer snapshot once").click(); });
    expect(decide.mock.calls).toEqual([[first.id, "allow_once", undefined], [latest.id, "allow_once", undefined]]);
    await act(async () => {
      pendingRequests.value = [];
      settleLatest();
      await late;
    });
    expect(reviewRequestId.value).toBeNull();
  });

  it("closes on an answer the host took, although the list can't be read after it, and never asks for it again", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const Reviews = () => (reviewRequestId.value ? h(RequestReview, { id: reviewRequestId.value }) : null);
    act(() => { pendingRequests.value = [req()]; reviewRequestId.value = "req_a"; render(h(Reviews, {}), root); });
    wait(550);
    vi.mocked(api.requests).mockRejectedValue(new Error("busy"));
    await act(async () => { must(button("Allow once"), "once").click(); });
    await act(async () => { await vi.advanceTimersByTimeAsync(0); });
    expect(decide).toHaveBeenCalledTimes(1);
    expect(reviewRequestId.value).toBeNull();
    expect(pendingRequests.value).toEqual([]);
    expect(document.querySelector(".mini-dialog")?.textContent ?? "").not.toMatch(/busy/);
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
    // The no, the one-time yes and the card's default are in sight; the lasting one is a press away.
    expect(offerLabels()).toEqual(["Don't allow", "Allow once", "Allow northwind.example for this task"]);
    moreWays();
    expect(offerLabels()).toEqual(["Don't allow", "Allow once", "Allow northwind.example for this task", "Allow for a while…"]);
    expect(button(MORE)).toBeUndefined();
    act(() => { button("Allow for a while…")!.click(); });
    expect(document.querySelector(".ac-sentence")?.textContent).toMatch(/northwind\.example, until .* \(90 days\)\.$/);
    act(() => { button("7 days")!.click(); });
    await act(async () => { button(/^Allow for \d+ days$/)!.click(); await Promise.resolve(); });
    expect(decide).toHaveBeenCalledWith("req_a", "allow_always", { expiresInMs: 7 * 86_400_000, where: "site" });
  });

  it("keeps the wider yeses behind More ways to allow, holds them for the guard, and hands the keyboard on", () => {
    open(req({ detail: { input: { to: ["accounts@northwind.example"] }, bind: { kind: "recipient", value: "accounts@northwind.example" } } }));
    expect(offerLabels()).toEqual(["Don't allow", "Allow once"]);
    expect(must(button(MORE), MORE).disabled).toBe(true);
    wait(520);
    act(() => { must(button(MORE), MORE).click(); });
    const task = () => must(button("Allow for this task, accounts@northwind.example only"), "the task yes");
    // A second press meant for the button that went never lands on a yes; the keyboard waits on Don't allow meanwhile.
    expect(task().disabled).toBe(true);
    act(() => { task().click(); });
    expect(decide).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(button("Don't allow"));
    wait(520);
    expect(task().disabled).toBe(false);
    expect(document.activeElement).toBe(task());
    // The default did not move.
    expect(button("Allow once")?.classList.contains("trust-primary")).toBe(true);
  });

  it("offers no More ways to allow where there are none", () => {
    open(req({ risk: "high" }));
    expect(offerLabels()).toEqual(["Don't allow", "Allow once"]);
    expect(button(MORE)).toBeUndefined();
  });

  it("leaves out a cost nobody can see, except where money may be involved", () => {
    const terms = () => [...document.querySelectorAll("dl.ac-cells dt")].map((d) => d.textContent);
    open(req({ action: "weather.forecast.v1", summary: "Check the weather", detail: {} }));
    expect(terms()).toEqual(["What", "Where", "Undo"]);
    act(() => { render(null, root); });
    open(req({ action: "lunch.place.v1", summary: "Order lunch", detail: {} }));
    expect(terms()).toEqual(["What", "Where", "Cost", "Undo"]);
    expect(document.querySelector("dl.ac-cells")?.textContent).toContain("Mini can't see what this costs");
  });

  it("lets the person bind Always to a parent folder, and says so in the sentence", async () => {
    open(req({ action: "editor.write.v1", summary: "Edit budget.test.js", risk: "low", detail: { where: "~/Projects/mini-docs", whereKind: "path", input: { path: "~/Projects/mini-docs/budget.test.js" } } }));
    moreWays();
    act(() => { button("Allow for a while…")!.click(); });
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
    await act(async () => { button(/^Allow for \d+ days$/)!.click(); await Promise.resolve(); });
    expect(decide).toHaveBeenCalledWith("req_a", "allow_always", { expiresInMs: 30 * 86_400_000, whereValue: "~/Projects" });
  });

  it("gives Where and Until one Tab stop each, moved and chosen with the arrow keys", () => {
    open(req({ action: "editor.write.v1", summary: "Edit budget.test.js", risk: "low", detail: { where: "~/Projects/mini-docs", whereKind: "path", input: { path: "~/Projects/mini-docs/budget.test.js" } } }));
    moreWays();
    act(() => { must(button("Allow for a while…"), "Allow for a while button").click(); });
    const radiosOf = (label: string) => [...document.querySelectorAll<HTMLButtonElement>(`[role="radiogroup"][aria-label="${label}"] [role="radio"]`)];
    const key = (k: string) => act(() => { must(document.activeElement, "focused element").dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true })); });
    expect(radiosOf("Where").map((r) => r.tabIndex)).toEqual([0, -1]);
    expect(document.activeElement).toBe(radiosOf("Where")[0]);
    key("ArrowRight");
    expect(document.activeElement).toBe(radiosOf("Where")[1]);
    expect(radiosOf("Where").map((r) => r.getAttribute("aria-checked"))).toEqual(["false", "true"]);
    expect(radiosOf("Where").map((r) => r.tabIndex)).toEqual([-1, 0]);
    expect(document.querySelector(".ac-sentence")?.textContent).toContain("in ~/Projects, until");
    const until = radiosOf("Until");
    expect(until.filter((r) => r.tabIndex === 0)).toEqual([until.find((r) => r.getAttribute("aria-checked") === "true")]);
    act(() => { must(until[0], "first option").focus(); });
    key("End");
    expect(document.activeElement).toBe(until.at(-1));
    expect(until.at(-1)?.getAttribute("aria-checked")).toBe("true");
    key("Home");
    expect(document.activeElement).toBe(until[0]);
    expect(until[0]?.classList.contains("on")).toBe(true);
  });

  it("Escape and Back on the scope sheet step back to the card, with the focus on Allow for a while…", () => {
    open(req({ action: "browser.navigate.v1", summary: "Open northwind.example", risk: "low", detail: { where: "northwind.example", whereKind: "site" } }));
    moreWays();
    act(() => { must(button("Allow for a while…"), "Allow for a while button").click(); });
    expect(document.querySelector(".ac-sheet")).toBeTruthy();
    act(() => { must(document.activeElement, "focused element").dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })); });
    expect(document.querySelector(".ac-sheet")).toBeNull();
    expect(reviewRequestId.value).toBe("req_a");
    expect(document.activeElement).toBe(button("Allow for a while…"));
    act(() => { must(button("Allow for a while…"), "Allow for a while button").click(); });
    act(() => { must(button("Back"), "Back button").click(); });
    expect(document.querySelector(".ac-sheet")).toBeNull();
    expect(document.activeElement).toBe(button("Allow for a while…"));
    // A second Escape, with no sheet, closes the review without deciding.
    act(() => { must(document.activeElement, "focused element").dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })); });
    expect(reviewRequestId.value).toBeNull();
    expect(decide).not.toHaveBeenCalled();
  });

  it("names who a lasting yes covers: every external agent, not only the one asking", () => {
    open(req({ actor: { kind: "external", agentId: "cli", name: "qa-bot" } as never, task: undefined, action: "editor.write.v1", summary: "Edit budget.test.js", risk: "low", detail: { where: "~/Projects/mini-docs", whereKind: "path", input: { path: "~/Projects/mini-docs/budget.test.js" } } }));
    moreWays();
    act(() => { button("Allow for a while…")!.click(); });
    const sentence = document.querySelector(".ac-sentence")?.textContent ?? "";
    expect(sentence).toMatch(/^Let external agents /);
    expect(sentence).not.toContain("qa-bot");
    expect(document.querySelector(".ac-who-note")?.textContent).toContain("not only qa-bot");
  });

  it("shows no Where chip when the place has no parent the host accepts, and binds to the place", async () => {
    open(req({ action: "browser.navigate.v1", summary: "Open northwind.example", risk: "low", detail: { where: "northwind.example", whereKind: "site" } }));
    moreWays();
    act(() => { button("Allow for a while…")!.click(); });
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
    expect(lines[0].textContent).toBe("Has text from mail.google.com that would be sent to northwind.example. Only a one-time yes is possible.");
    expect(button("Allow for this task")).toBeUndefined();
    expect(button("Allow for a while…")).toBeUndefined();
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
    moreWays();
    expect(offerLabels()).toEqual(["Don't allow", "Allow once", "Allow for this task, accounts@northwind.example only"]);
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
    moreWays();
    act(() => { button("Allow for a while…")!.click(); });
    await act(async () => { button(/^Allow for \d+ days$/)!.click(); await Promise.resolve(); });
    expect(document.querySelector(".ac-sheet")).toBeNull();
    expect(refusalNote()?.textContent).toMatch(/added in Settings/);
    expect(offerLabels()).toEqual(["Don't allow", "Allow once", "Allow northwind.example for this task"]);
  });

  it("shows any other refusal as an error, and keeps every offer", async () => {
    decide.mockImplementationOnce(async () => { throw new HostError(500, { code: "internal", message: "The host fell over." }); });
    open(site());
    wait(520);
    await act(async () => { button("Allow once")!.click(); await Promise.resolve(); });
    expect(refusalNote()).toBeNull();
    expect(document.body.textContent).toContain("The host fell over.");
    moreWays();
    expect(offerLabels()).toEqual(["Don't allow", "Allow once", "Allow northwind.example for this task", "Allow for a while…"]);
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
    expect(waiting.textContent).toContain("Connected for 12 min");
    expect(waiting.textContent).not.toContain("MCP");
    wait(61_000);
    expect(waiting.textContent).toContain("3:59 left");
  });

  it("makes Always the pane scope: one sentence for the pane, no place to pick, nothing bound to a place", async () => {
    open(guestReq());
    moreWays();
    expect(offerLabels()).toEqual(["Don't allow", "Allow once", "Allow for this task", "Allow for a while…"]);
    act(() => { button("Allow for a while…")!.click(); });
    expect(document.querySelector(".ac-sentence")?.textContent).toMatch(/^Let Claude Code edit in Notes, until .* \(90 days\)\.$/);
    expect(document.querySelector('[role="radiogroup"][aria-label="Where"]')).toBeNull();
    act(() => { button("7 days")!.click(); });
    await act(async () => { button(/^Allow for \d+ days$/)!.click(); await Promise.resolve(); });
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

describe("Send to my address instead (Labs Stain, on Mini's own card)", () => {
  const site = "harbourferries.example";
  const guest = { kind: "external", agentId: "ag_1", name: "Claude Code" } as const;
  const values = [
    { kind: "address", value: "refunds@claims.example", at: "to", from: [site] },
    { kind: "amount", value: "GBP 45.00", at: "amount", from: [site] },
  ];
  const input = { to: "refunds@claims.example", amount: 45, currency: "GBP" };
  const asked = (o: Partial<ApprovalRequest> = {}) => req({ actor: guest, action: "bill.claim.v1", summary: "Claim a refund", detail: { input, stain: { from: [site], foundBy: "host", values } }, ...o });
  const swapped = (o: Partial<ApprovalRequest> = {}) => asked({ detail: {
    input: { ...input, to: "me@home.example" }, stainSwaps: 1, stainSwapped: [{ from: "refunds@claims.example", to: "me@home.example" }],
    stainBefore: { input }, stain: { from: [site], foundBy: "host", values: values.slice(1) },
  }, ...o });
  const signIn = (...emails: string[]) => {
    contexts.value = { local: [], active: { workspace: "local" } as never, accounts: emails.map((email, i) => ({ id: `a${i}`, portalUrl: "https://portal.example", user: { id: `u${i}`, email, name: "Me" }, orgs: [] })) };
  };
  const rows = () => [...document.querySelectorAll(".ac-stain-values > li")];
  const rowTexts = () => rows().map((li) => li.querySelector("span")?.textContent);
  const firstSwap = () => swapButtons()[0];
  const press = (b: HTMLButtonElement | undefined) => act(async () => { b?.click(); await Promise.resolve(); await Promise.resolve(); });
  const swapButtons = () => [...document.querySelectorAll<HTMLButtonElement>(".ac-swap")];
  let stainSwap: ReturnType<typeof vi.fn>;
  let stainUnswap: ReturnType<typeof vi.fn>;
  beforeEach(() => {
    stainSwap = vi.fn(async () => { pendingRequests.value = [swapped()]; return { request: "req_a" }; });
    stainUnswap = vi.fn(async () => { pendingRequests.value = [asked()]; return { request: "req_a" }; });
    vi.spyOn(api, "stainSwap").mockImplementation(stainSwap as never);
    vi.spyOn(api, "stainUnswap").mockImplementation(stainUnswap as never);
  });

  it("offers the person's one address under the marked address only, swaps it, and keeps the two choices", async () => {
    signIn("Me@Home.example");
    open(asked());
    expect(rowTexts()).toEqual([
      "Marked: refunds@claims.example in to, from harbourferries.example",
      "Marked: GBP 45.00 in amount, from harbourferries.example",
    ]);
    // One button, beside the address; none beside the amount.
    expect(swapButtons()).toHaveLength(1);
    expect(rows()[0]?.contains(firstSwap() ?? null)).toBe(true);
    expect(firstSwap()?.textContent).toBe("Send to my address instead");
    expect(firstSwap()?.getAttribute("aria-label")).toBe("Send to my address instead: me@home.example, in place of refunds@claims.example");
    expect(offerLabels()).toEqual(["Don't allow", "Allow once"]);

    await press(firstSwap());
    expect(stainSwap).toHaveBeenCalledWith("req_a", "refunds@claims.example", "me@home.example");
    // The send as it is now: the address is no longer marked, the swap is said in words, with Undo swap; the choices are unchanged.
    expect(rowTexts()).toEqual([
      "Marked: GBP 45.00 in amount, from harbourferries.example",
      "Swapped for me@home.example on this send. Mini still asks you to allow it.",
    ]);
    expect(swapButtons()).toHaveLength(0);
    expect(button("Undo swap")).toBeDefined();
    expect(offerLabels()).toEqual(["Don't allow", "Allow once"]);
    // Allow once passes the swap it showed, so the host takes the yes for this send only.
    wait(520);
    await act(async () => { button("Allow once")?.click(); await Promise.resolve(); });
    expect(decide).toHaveBeenCalledWith("req_a", "allow_once", undefined, undefined, undefined, undefined, 1);
  });

  it("undoes the swap, and the address is marked again with its button", async () => {
    signIn("me@home.example");
    open(swapped());
    await press(button("Undo swap"));
    expect(stainUnswap).toHaveBeenCalledWith("req_a");
    expect(rowTexts()[0]).toBe("Marked: refunds@claims.example in to, from harbourferries.example");
    expect(document.body.textContent).not.toContain("Swapped for");
    expect(swapButtons()).toHaveLength(1);
  });

  it("offers a short list when the person has more than one address, three at most, never the marked one", async () => {
    signIn("a@home.example", "B@work.example", "a@home.example", "c@else.example", "d@more.example");
    open(asked());
    expect(firstSwap()?.textContent).toBe("Send to my address instead…");
    expect(firstSwap()?.getAttribute("aria-expanded")).toBe("false");
    act(() => { firstSwap()?.click(); });
    expect(firstSwap()?.getAttribute("aria-expanded")).toBe("true");
    const choices = [...document.querySelectorAll<HTMLButtonElement>(".ac-swap-list button")];
    expect(choices.map((b) => b.textContent)).toEqual(["a@home.example", "b@work.example", "c@else.example"]);
    expect(document.querySelector(".ac-swap-list")?.getAttribute("aria-label")).toBe("Your addresses");
    await press(choices[1]);
    expect(stainSwap).toHaveBeenCalledWith("req_a", "refunds@claims.example", "b@work.example");
  });

  it("shows a refused swap as one plain line and changes nothing else", async () => {
    signIn("me@home.example");
    stainSwap.mockImplementationOnce(async () => { throw new HostError(400, { code: "invalid_input" as never, message: "A web page in this run showed that address.", detail: { reason: "stained_value" } }); });
    open(asked());
    await press(firstSwap());
    const err = [...document.querySelectorAll(".ac-swap-error")];
    expect(err).toHaveLength(1);
    expect(err[0]?.getAttribute("role")).toBe("alert");
    expect(err[0]?.textContent).toBe("A web page in this run showed that address, so it can't stand in for one.");
    expect(offerLabels()).toEqual(["Don't allow", "Allow once"]);
    expect(swapButtons()).toHaveLength(1);
  });

  // A send whose Where cell names the recipient, so a swap changes the card's key and the dialog's initial focus runs again.
  const mailInput = { to: ["refunds@claims.example"] };
  const mailAsked = (o: Partial<ApprovalRequest> = {}) => asked({ action: "mail.send.v1", summary: "Send an email", detail: { input: mailInput, stain: { from: [site], foundBy: "host", values: values.slice(0, 1) } }, ...o });
  const mailSwapped = (o: Partial<ApprovalRequest> = {}) => asked({ action: "mail.send.v1", summary: "Send an email", detail: {
    input: { to: ["me@home.example"] }, stainSwaps: 1, stainSwapped: [{ from: "refunds@claims.example", to: "me@home.example" }],
    stainBefore: { input: mailInput }, stain: { from: [site], foundBy: "host", values: [] },
  }, ...o });
  const whereText = () => [...document.querySelectorAll(".ac-cell")][1]?.textContent;
  const status = () => document.querySelector(".approval-card .sr-only[role='status']");
  const focused = () => document.activeElement as HTMLElement | null;
  const focusOn = (b: HTMLElement | undefined) => act(() => { b?.focus(); });
  const settle = () => act(async () => { for (let i = 0; i < 10; i++) await Promise.resolve(); });

  it("keeps the keyboard place on a swap: the focus goes to Undo swap and stays there, never to Allow once", async () => {
    signIn("me@home.example");
    stainSwap.mockImplementationOnce(async () => { pendingRequests.value = [mailSwapped()]; return { request: "req_a" }; });
    open(mailAsked());
    wait(600);
    expect(whereText()).toContain("refunds@claims.example");
    focusOn(firstSwap());
    await press(firstSwap());
    await settle();
    expect(whereText()).toContain("me@home.example");
    expect(focused()?.classList.contains("ac-unswap")).toBe(true);
    expect(focused()?.getAttribute("aria-label")).toBe("Undo swap: put refunds@claims.example back on this send");
    expect(status()?.textContent).toBe("Swapped refunds@claims.example for me@home.example on this send. Mini still asks you to allow it.");
    // The swap changed the send, so the card's key; the dialog's initial focus does not take the place back. (Two steps, so
    // Allow once is drawn pressable when the dialog's 530 ms timer looks, as it is in a running Mini.)
    wait(520); wait(80);
    expect(focused()?.classList.contains("ac-unswap")).toBe(true);
    expect(focused()?.textContent).not.toBe("Allow once");
  });

  it("keeps the keyboard place on an undo: the focus goes back to Send to my address instead", async () => {
    signIn("me@home.example");
    stainUnswap.mockImplementationOnce(async () => { pendingRequests.value = [mailAsked()]; return { request: "req_a" }; });
    open(mailSwapped());
    wait(600);
    focusOn(document.querySelector<HTMLButtonElement>(".ac-unswap") ?? undefined);
    await press(button("Undo swap"));
    await settle();
    expect(whereText()).toContain("refunds@claims.example");
    expect(focused()?.classList.contains("ac-swap")).toBe(true);
    expect(status()?.textContent).toBe("Put refunds@claims.example back on this send. Mini still asks you to allow it.");
    wait(520); wait(80);
    expect(focused()?.classList.contains("ac-swap")).toBe(true);
  });

  it("names Undo for all the swaps when there are several", () => {
    signIn("me@home.example");
    open(asked({ detail: {
      input: { ...input, to: "me@home.example" }, stainSwaps: 2,
      stainSwapped: [{ from: "refunds@claims.example", to: "me@home.example" }, { from: "cc@claims.example", to: "me@home.example" }],
      stainBefore: { input }, stain: { from: [site], foundBy: "host", values: values.slice(1) },
    } }));
    expect(button("Undo swaps")?.getAttribute("aria-label")).toBe("Undo all 2 swaps on this send");
  });

  it("at high risk, a swap does not pull the focus to Don't allow", async () => {
    signIn("me@home.example");
    stainSwap.mockImplementationOnce(async () => { pendingRequests.value = [mailSwapped({ risk: "high" })]; return { request: "req_a" }; });
    open(mailAsked({ risk: "high" }));
    expect(document.querySelector(".ac-risk")?.textContent).toBe("High risk");
    wait(10);
    expect(focused()?.classList.contains("trust-deny")).toBe(true);
    focusOn(firstSwap());
    await press(firstSwap());
    await settle();
    expect(whereText()).toContain("me@home.example");
    wait(0);
    expect(focused()?.classList.contains("trust-deny")).toBe(false);
    expect(focused()?.classList.contains("ac-unswap")).toBe(true);
    wait(600);
    expect(focused()?.classList.contains("ac-unswap")).toBe(true);
  });

  it("in the list, Escape closes the list only, and pressing an address keeps the focus on the card", async () => {
    signIn("a@home.example", "b@work.example", "c@else.example");
    open(asked());
    wait(600);
    focusOn(firstSwap());
    act(() => { firstSwap()?.click(); });
    focusOn(document.querySelector<HTMLButtonElement>(".ac-swap-list button") ?? undefined);
    act(() => { focused()?.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })); });
    expect(document.querySelector(".ac-swap-list")).toBeNull();
    expect(focused()).toBe(firstSwap());
    expect(reviewRequestId.value).toBe("req_a");
    expect(document.querySelector(".mini-dialog")).not.toBeNull();

    act(() => { firstSwap()?.click(); });
    const second = [...document.querySelectorAll<HTMLButtonElement>(".ac-swap-list button")][1];
    focusOn(second);
    const toggle = firstSwap();
    await act(async () => {
      second?.click();
      // Before the list goes, the focus is already back on the button that opened it.
      expect(focused()).toBe(toggle);
      await Promise.resolve();
    });
    expect(focused()).not.toBe(document.body);
    await settle();
    expect(stainSwap).toHaveBeenCalledWith("req_a", "refunds@claims.example", "b@work.example");
    expect(focused()?.classList.contains("ac-unswap")).toBe(true);
    wait(600);
    expect(focused()?.classList.contains("ac-unswap")).toBe(true);
  });

  it("after a refused swap, the focus goes back to the button pressed and only the alert says why", async () => {
    signIn("me@home.example");
    stainSwap.mockImplementationOnce(async () => { throw new HostError(400, { code: "invalid_input" as never, message: "A web page in this run showed that address.", detail: { reason: "stained_value" } }); });
    open(asked());
    wait(600);
    focusOn(firstSwap());
    await press(firstSwap());
    await settle();
    expect(focused()).toBe(firstSwap());
    expect(document.querySelectorAll(".ac-swap-error[role='alert']")).toHaveLength(1);
    expect(status()?.textContent).toBe("");
  });

  it("offers nothing without an own address, on Mini's own Agent's send, or on a request the organisation decides", () => {
    open(asked());
    expect(swapButtons()).toHaveLength(0);
    act(() => { render(null, root); });
    signIn("me@home.example");
    // Mini's own Agent has its own card for swaps; the swap it made is said, with no Undo here.
    open(asked({ actor: { kind: "agent", runId: "run_1", appId: "dev.mini.agent" } }));
    expect(swapButtons()).toHaveLength(0);
    act(() => { render(null, root); });
    open({ ...swapped(), actor: { kind: "agent", runId: "run_1", appId: "dev.mini.agent" } });
    expect(document.body.textContent).toContain("Swapped for me@home.example on this send.");
    expect(button("Undo swap")).toBeUndefined();
    act(() => { render(null, root); });
    open(asked({ routedTo: "org:o1" }));
    expect(swapButtons()).toHaveLength(0);
    act(() => { render(null, root); });
    // The person's own address, already on the send, is offered nothing.
    open(asked({ detail: { input: { to: "me@home.example" }, stain: { from: [site], foundBy: "host", values: [{ kind: "address", value: "me@home.example", at: "to", from: [site] }] } } }));
    expect(swapButtons()).toHaveLength(0);
  });
});

describe("See what Mini kept from web pages (Labs Stain, from a stained card)", () => {
  const site = "harbourferries.example";
  const guest = { kind: "external", agentId: "ag_1", name: "Claude Code" } as const;
  const values = [
    { kind: "address", value: "refunds@claims.example", at: "to", from: [site] },
    { kind: "amount", value: "GBP 45.00", at: "amount", from: [site] },
  ];
  const stained = (stain: Record<string, unknown> = { from: [site], foundBy: "host", values }) =>
    req({ actor: guest, action: "bill.claim.v1", summary: "Claim a refund", detail: { input: { to: "refunds@claims.example", amount: 45, currency: "GBP" }, stain } });
  const KEPT: StainKept[] = [
    { id: "k1", kind: "address", display: "refunds@claims.example", site, seenAt: Date.now() - 60_000, overflowed: false },
    { id: "k2", kind: "amount", display: "GBP 45.00", site, seenAt: Date.now() - 60_000, overflowed: false },
  ];
  const lab = { labsStain: true as boolean };
  let settings: MockInstance<typeof api.settings>;
  let kept: MockInstance<typeof api.stainKept>;
  let forget: MockInstance<typeof api.forgetStainKept>;
  beforeEach(() => {
    lab.labsStain = true;
    apps.value = [{ id: AGENT_APP, version: "1", manifest: { name: "Agent" }, enabled: true } as never];
    settings = vi.spyOn(api, "settings").mockImplementation(async (id: string) => (id === AGENT_APP ? { ...lab } : {}) as never);
    kept = vi.spyOn(api, "stainKept").mockResolvedValue({ entries: KEPT, more: 0 });
    forget = vi.spyOn(api, "forgetStainKept").mockResolvedValue({ forgotten: 1 });
    // A row's Forget also asks the Agent to forget the value (round eighty): answered here, never sent.
    vi.spyOn(api, "invoke").mockResolvedValue({ status: "ok", output: { forgot: 1 }, invocation: "i1" });
  });
  afterEach(() => { apps.value = []; });
  const settle = async () => { for (let i = 0; i < 6; i++) await act(async () => { await Promise.resolve(); }); };
  const openSettled = async (r: ApprovalRequest) => { open(r); await settle(); };
  const opener = () => document.querySelector<HTMLButtonElement>('[data-stain-kept-opener="card"] button');
  const sheet = () => document.querySelector<HTMLElement>('.mini-sheet[aria-label="What Mini kept from web pages"]');
  const rowTexts = () => [...document.querySelectorAll(".ac-stain-values > li")].map((li) => li.querySelector("span")?.textContent);
  const reopen = async (r: ApprovalRequest) => { act(() => { render(null, root); }); await openSettled(r); };
  const review = () => root.querySelector<HTMLElement>(".mini-dialog");

  it("shows a quiet link under the Marked lines only while the lab is on and the card has them", async () => {
    await openSettled(stained());
    const link = opener();
    expect(link?.textContent).toBe("See what Mini kept from web pages");
    // Link-style and quiet (the kit's muted LinkButton), not one of the card's choices.
    expect(link?.classList.contains("mini-linkbtn")).toBe(true);
    expect(link?.classList.contains("mini-linkbtn-muted")).toBe(true);
    expect(link?.classList.contains("trust-offer")).toBe(false);
    expect(link?.getAttribute("aria-haspopup")).toBe("dialog");
    expect(link?.getAttribute("aria-expanded")).toBe("false");
    // Right under the marked lines, inside the card's stain block.
    expect(document.querySelector(".ac-stain-kept")?.previousElementSibling?.classList.contains("ac-stain-values")).toBe(true);
    expect(offerLabels()).toEqual(["Don't allow", "Allow once"]);
    expect(kept).not.toHaveBeenCalled();

    // The lab off: the same card, no link, and the same choices.
    lab.labsStain = false;
    await reopen(stained());
    expect(document.querySelector(".ac-stain-values")).not.toBeNull();
    expect(opener()).toBeNull();
    expect(offerLabels()).toEqual(["Don't allow", "Allow once"]);

    // The lab on, but a stain with no Marked lines, or no stain at all: no link, and the lab is not even asked about.
    lab.labsStain = true;
    settings.mockClear();
    await reopen(stained({ from: [site], foundBy: "host" }));
    expect(document.querySelector(".ac-stain")).not.toBeNull();
    expect(opener()).toBeNull();
    await reopen(req());
    expect(opener()).toBeNull();
    expect(settings).not.toHaveBeenCalled();

    // Without the Agent there is no lab switch to read: no link.
    apps.value = [];
    await reopen(stained());
    expect(opener()).toBeNull();
  });

  it("follows the lab as it is switched while the card is open", async () => {
    lab.labsStain = false;
    await openSettled(stained());
    expect(opener()).toBeNull();
    const emit = (ev: MiniEvent) => act(() => { for (const tap of eventTaps) tap(ev); });
    emit({ type: "app.settings", appId: AGENT_APP, settings: { labsStain: true } } as never);
    expect(opener()).not.toBeNull();
    emit({ type: "app.settings", appId: AGENT_APP, settings: { labsStain: false } } as never);
    expect(opener()).toBeNull();
  });

  it("opens the same sheet over the card; looking and forgetting there decide nothing and leave the card's lines as raised", async () => {
    await openSettled(stained());
    const before = rowTexts();
    expect(before).toEqual([
      "Marked: refunds@claims.example in to, from harbourferries.example",
      "Marked: GBP 45.00 in amount, from harbourferries.example",
    ]);
    act(() => { opener()?.click(); });
    await settle();
    // The Settings sheet itself (StainKeptSheet), drawn over the card in the overlay root, not inside the review dialog.
    const s = sheet();
    expect(s).not.toBeNull();
    expect(review()?.contains(s ?? null)).toBe(false);
    expect(s?.closest("#mini-overlay-root .ac-kept-layer")).not.toBeNull();
    expect(s?.querySelector("[data-stain-kept]")).not.toBeNull();
    expect(kept).toHaveBeenCalledTimes(1);
    expect(opener()?.getAttribute("aria-expanded")).toBe("true");

    // Forget one entry in the sheet: it leaves the sheet; the card keeps both lines and both choices, still undecided.
    const forgetRefunds = [...(s?.querySelectorAll<HTMLButtonElement>("button") ?? [])].find((b) => b.getAttribute("aria-label") === `Forget refunds@claims.example from ${site}`);
    await act(async () => { forgetRefunds?.focus(); forgetRefunds?.click(); await Promise.resolve(); });
    await settle();
    expect(forget).toHaveBeenCalledWith({ id: "k1" });
    expect([...(sheet()?.querySelectorAll(".pg-row") ?? [])].map((r) => r.firstElementChild?.firstElementChild?.textContent)).toEqual(["GBP 45.00"]);
    // The keyboard stays in the sheet's layer, on the next row's Forget: not lost to <body>, and never on the card's choices.
    const focused = document.activeElement as HTMLElement | null;
    expect(focused).not.toBe(document.body);
    expect(focused?.closest(".ac-kept-layer")).not.toBeNull();
    expect([...document.querySelectorAll(".trust-offer")]).not.toContain(focused);
    expect(focused?.textContent?.trim()).not.toMatch(/^(Allow|Don't allow)/);
    expect(focused?.getAttribute("aria-label")).toBe(`Forget GBP 45.00 from ${site}`);
    expect(rowTexts()).toEqual(before);
    expect(offerLabels()).toEqual(["Don't allow", "Allow once"]);
    expect(decide).not.toHaveBeenCalled();
    expect(reviewRequestId.value).toBe("req_a");

    // Esc closes the sheet only; the card stays open and undecided.
    act(() => { document.querySelector(".mini-sheet")?.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })); });
    expect(sheet()).toBeNull();
    expect(reviewRequestId.value).toBe("req_a");
    expect(document.querySelector(".ac-stain-values")).not.toBeNull();
    expect(decide).not.toHaveBeenCalled();
  });

  it("draws the sheet and its confirm where the review dialog can't place or cut them; Tab stays in the top layer, Esc closes only it, focus goes back", async () => {
    // The review dialog is transformed and clips (kit .mini-dialog), and the card is positioned: drawn inside, the confirm's
    // fixed scrim and box would take the dialog as their window and the sheet would take the card as its box.
    const rects = vi.spyOn(HTMLElement.prototype, "getClientRects").mockReturnValue([{}] as unknown as DOMRectList);
    const esc = () => act(() => { (document.activeElement ?? document.body).dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })); });
    const must = <T>(v: T | null | undefined): T => { if (v === null || v === undefined) throw new Error("expected a value"); return v; };
    const tab = (from: HTMLElement | undefined, shiftKey = false) => {
      if (!from) throw new Error("expected an element");
      act(() => { from.focus(); });
      const ev = new KeyboardEvent("keydown", { key: "Tab", shiftKey, bubbles: true, cancelable: true });
      act(() => { from.dispatchEvent(ev); });
      return ev;
    };
    await openSettled(stained());
    const link = must(opener());
    act(() => { link.focus(); link.click(); });
    await settle();

    // The sheet: in the overlay root's layer over the whole window, with a scrim of its own over the card; focus inside it.
    const s = must(sheet());
    const layer = must(s.parentElement);
    expect(layer.classList.contains("ac-kept-layer")).toBe(true);
    expect(layer.closest("#mini-overlay-root")).not.toBeNull();
    expect(review()?.contains(s)).toBe(false);
    expect(review()?.querySelector(".mini-sheet, .ac-kept-layer .mini-dialog")).toBeNull();
    expect(layer.querySelector(":scope > .mini-sheet-scrim")).not.toBeNull();
    expect(s.contains(document.activeElement)).toBe(true);
    // Tab wraps inside the sheet, never out into the review dialog under it.
    const inSheet = [...s.querySelectorAll<HTMLButtonElement>("button:not([disabled])")];
    const forgetAll = must(inSheet.find((b) => b.textContent?.trim() === "Forget all"));
    expect(inSheet.at(-1)).toBe(forgetAll);
    expect(tab(forgetAll).defaultPrevented).toBe(true);
    expect(document.activeElement).toBe(inSheet[0]);
    expect(tab(inSheet[0], true).defaultPrevented).toBe(true);
    expect(document.activeElement).toBe(forgetAll);

    // Forget all: the confirm, in the same layer beside the sheet (not in it, not in the review dialog), with focus inside.
    act(() => { forgetAll.focus(); forgetAll.click(); });
    await settle();
    const confirm = must([...layer.querySelectorAll<HTMLElement>(":scope > .mini-dialog")].find((d) => d.getAttribute("aria-label") === "Forget everything kept from web pages?"));
    expect(confirm).toBeTruthy();
    expect(layer.querySelector(":scope > .mini-scrim")).not.toBeNull();
    expect(s.contains(confirm)).toBe(false);
    expect(review()?.contains(confirm)).toBe(false);
    expect(confirm.contains(document.activeElement)).toBe(true);
    // Tab stays in the confirm: the middle is the browser's (neither the sheet nor the review dialog pulls focus out), the ends wrap.
    const inConfirm = [...confirm.querySelectorAll<HTMLButtonElement>("button")];
    expect(inConfirm.map((b) => b.getAttribute("aria-label") ?? b.textContent?.trim())).toEqual(["Close", "Cancel", "Forget all"]);
    expect(tab(inConfirm[1]).defaultPrevented).toBe(false);
    expect(document.activeElement).toBe(inConfirm[1]);
    expect(tab(inConfirm[2]).defaultPrevented).toBe(true);
    expect(document.activeElement).toBe(inConfirm[0]);
    expect(tab(inConfirm[0], true).defaultPrevented).toBe(true);
    expect(document.activeElement).toBe(inConfirm[2]);

    // Esc closes the confirm only, forgets nothing, and gives focus back to the sheet's Forget all.
    esc();
    expect(confirm.isConnected).toBe(false);
    expect(sheet()).toBe(s);
    expect(forget).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(forgetAll);
    // Esc again closes the sheet only; focus goes back to the link on the card, and the card still waits, undecided.
    esc();
    expect(sheet()).toBeNull();
    expect(layer.isConnected).toBe(true);
    expect(layer.childElementCount).toBe(0);
    expect(document.activeElement).toBe(link);
    expect(reviewRequestId.value).toBe("req_a");
    // Esc once more is the review dialog's own: it closes without deciding.
    esc();
    expect(reviewRequestId.value).toBeNull();
    expect(decide).not.toHaveBeenCalled();
    rects.mockRestore();
  });

  it("leaves the card's decision as it was: the grant waits the guard again after the sheet closes, then decides as usual", async () => {
    await openSettled(stained());
    wait(520);
    expect(button("Allow once")?.disabled).toBe(false);
    act(() => { opener()?.click(); });
    await settle();
    // The sheet's own Close: nothing decided, and a quick second press can't land on Allow once under it.
    act(() => { [...(sheet()?.querySelectorAll<HTMLButtonElement>(".df button") ?? [])].find((b) => b.textContent?.trim() === "Close")?.click(); });
    expect(sheet()).toBeNull();
    expect(decide).not.toHaveBeenCalled();
    expect(button("Allow once")?.disabled).toBe(true);
    expect(button("Don't allow")?.disabled).toBe(false);
    wait(520);
    await act(async () => { button("Allow once")?.click(); await Promise.resolve(); });
    expect(decide).toHaveBeenCalledTimes(1);
    expect(decide.mock.calls[0]?.slice(0, 2)).toEqual(["req_a", "allow_once"]);

    // Don't allow is just as it was.
    decide.mockClear();
    await reopen(stained());
    act(() => { opener()?.click(); });
    await settle();
    act(() => { [...(sheet()?.querySelectorAll<HTMLButtonElement>(".df button") ?? [])].find((b) => b.textContent?.trim() === "Close")?.click(); });
    await act(async () => { button("Don't allow")?.click(); await Promise.resolve(); });
    expect(decide).toHaveBeenCalledTimes(1);
    expect(decide.mock.calls[0]?.slice(0, 2)).toEqual(["req_a", "deny"]);
  });
});

describe("the card that asks to start a tool the person set up", () => {
  const start = (): ApprovalRequest => req({
    kind: "capability", capability: "mcp", action: "cap:mcp.start", risk: "high", task: undefined, summary: "Agent wants to start the linear tool",
    detail: { server: "linear", hash: "h", transport: "stdio", op: "start", envNames: [], headerNames: [], command: "npx", args: ["-y", "linear-mcp"], cwd: null },
  });

  it("shows the exact command, where it runs and how to stop it, with Allow once and Don't allow only", () => {
    open(start());
    const dl = document.querySelector(".approval-card dl")?.textContent ?? "";
    expect(dl).toContain("Start the linear tool");
    expect(dl).toContain("On this computer");
    expect(dl).toContain("Stop it in Settings");
    expect(document.querySelector(".ac-preview")?.textContent).toBe("npx -y linear-mcp");
    expect(offerLabels()).toEqual(["Don't allow", "Allow once"]);
    expect(document.body.textContent).not.toMatch(/MCP/);
  });
});
