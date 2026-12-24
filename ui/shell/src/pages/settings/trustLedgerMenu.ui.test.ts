// @vitest-environment happy-dom
// The Trust ledger's row menu and header (TRUST-SPEC.md 6.10, 6.11, step 13; TRUST-HOST.md Part 6): Renew renews a line that
// ends soon, ended or ended while struck in place (sentence typed back where the line needs the ledger, else one confirm),
// Disconnect ends an external agent after a confirm, Details opens under the sentence, Export saves the lines on screen, ended
// lines stay greyed for 30 days, and legacy yeses get 30 days in place.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import type { TrustLine as HostTrustLine } from "@mini/types";
import { api } from "../../api/client";
import { forgetLedgerPicks } from "./trustPick";
import { TrustLedger } from "./TrustLedger";

const download = vi.hoisted(() => vi.fn());
vi.mock("../onboarding/Recovery", async (orig) => ({ ...(await orig<typeof import("../onboarding/Recovery")>()), downloadText: download }));

const DAY = 86_400_000;
const SENTENCE = "Allow the agent to edit with editor.write.v1 at ~/Projects/mini-docs for 30 days";
let root: HTMLElement;
let lines: HostTrustLine[] = [];
let preview: ReturnType<typeof vi.fn>;
let create: ReturnType<typeof vi.fn>;
let createRule: ReturnType<typeof vi.fn>;
let deleteRule: ReturnType<typeof vi.fn>;
let renewPreview: ReturnType<typeof vi.fn>;
let renew: ReturnType<typeof vi.fn>;
let keepTrust: ReturnType<typeof vi.fn>;
let trustExport: ReturnType<typeof vi.fn>;
let trust: ReturnType<typeof vi.fn>;
let revokeAgent: ReturnType<typeof vi.fn>;
let toast: ReturnType<typeof vi.fn>;

const line = (o: Partial<HostTrustLine> = {}): HostTrustLine => ({
  id: "rule:r1", ref: { store: "rule", id: "r1" }, source: "you", decision: "allow", who: { kind: "agent", name: "the agent" }, kind: "edit",
  action: "editor.write.v1", where: "~/Projects/mini-docs", whereLabel: "~/Projects/mini-docs", scope: { kind: "everywhere", label: "Everywhere" },
  risk: "medium", givenAt: Date.now() - 20 * DAY, expiresAt: Date.now() + 2 * DAY, endsWith: "time", revocable: "now", status: "expiring", ...o,
});

beforeEach(() => {
  lines = [];
  download.mockReset();
  trust = vi.fn(async () => ({ lines }));
  vi.spyOn(api, "trust").mockImplementation(trust as never);
  renewPreview = vi.fn(async () => ({ sentence: SENTENCE, needsConfirm: false, expiresAt: Date.now() + 30 * DAY, risk: "medium", kind: "edit" }));
  renew = vi.fn(async () => ({ line: line({ expiresAt: Date.now() + 30 * DAY, status: "active" }) }));
  keepTrust = vi.fn(async (b: { ids: string[] }) => ({ kept: b.ids.map((id) => line({ id })), skipped: [] }));
  trustExport = vi.fn(async () => null);
  vi.spyOn(api, "previewRenewTrust").mockImplementation(renewPreview as never);
  vi.spyOn(api, "renewTrust").mockImplementation(renew as never);
  vi.spyOn(api, "keepTrust").mockImplementation(keepTrust as never);
  vi.spyOn(api, "trustExport").mockImplementation(trustExport as never);
  vi.spyOn(api, "trustLinesSupported").mockImplementation(async () => true);
  preview = vi.fn(async () => ({ sentence: SENTENCE, expiresAt: Date.now() + 30 * DAY }));
  create = vi.fn(async () => ({ line: {} }) as never);
  createRule = vi.fn(async () => ({}) as never);
  deleteRule = vi.fn(async () => ({}) as never);
  revokeAgent = vi.fn(async () => ({}) as never);
  vi.spyOn(api, "previewTrustLine").mockImplementation(preview as never);
  vi.spyOn(api, "createTrustLine").mockImplementation(create as never);
  vi.spyOn(api, "createRule").mockImplementation(createRule as never);
  vi.spyOn(api, "deleteRule").mockImplementation(deleteRule as never);
  vi.spyOn(api, "revokeAgent").mockImplementation(revokeAgent as never);
  toast = vi.fn();
  root = document.createElement("div"); document.body.appendChild(root);
});
afterEach(() => { act(() => { render(null, root); }); root.remove(); vi.restoreAllMocks(); });

const flush = (ms = 0) => act(async () => { await new Promise((r) => setTimeout(r, ms)); });
const mount = async () => { act(() => { render(h(TrustLedger, { rules: [], orgNameOf: () => "Halden Studio", reload: () => {}, toast }), root); }); await flush(); await flush(); };
const button = (t: string) => [...document.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent?.trim() === t);
const said = () => root.querySelector('[role="status"].tl-said')?.textContent;
const openMenu = (i = 0) => act(() => { root.querySelectorAll<HTMLButtonElement>('button[aria-label^="More for: "]')[i]!.click(); });
const menuItem = (t: string) => [...document.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')].find((b) => b.textContent?.trim() === t);
const field = (label: string) => {
  const l = [...root.querySelectorAll("label")].find((x) => x.textContent?.trim() === label)!;
  return root.querySelector<HTMLInputElement>(`#${l.getAttribute("for")}`)!;
};
const type = (label: string, value: string) => act(() => { const el = field(label); el.value = value; el.dispatchEvent(new Event("input", { bubbles: true })); });
/** The element a test goes on with, or a plain failure when it is missing. */
const must = <T,>(el: T | null | undefined): T => { if (!el) throw new Error("Expected the element"); return el; };
const pressEscape = (el: Element | null) => act(() => { must(el).dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })); });
const trigger = (row: Element) => row.querySelector<HTMLButtonElement>('button[aria-label^="More for: "]');

describe("Renew (in place)", () => {
  it("asks the ledger for every line, ended ones too", async () => {
    await mount();
    expect(trust).toHaveBeenCalledWith({ includeBlocks: true, includeEnded: true });
  });

  it("renews a line that ends soon in place with one confirm, keeping its id, and never makes a new line", async () => {
    lines = [line()];
    await mount();
    expect(root.querySelector(".tl-chip.end")?.textContent).toBe("Ends in 2 days");
    await openMenu();
    await act(async () => { menuItem("Renew")!.click(); await Promise.resolve(); });
    await flush();
    expect(renewPreview).toHaveBeenCalledWith("rule:r1");
    expect(renew).not.toHaveBeenCalled();
    expect(root.querySelector("fieldset.tl-add")).toBeNull();
    expect(root.querySelector(".tl-renew-line")?.textContent).toContain("The same permission, with its limits, for 30 days more");
    await act(async () => { button("Renew for 30 days")!.click(); await Promise.resolve(); });
    await flush();
    expect(renew).toHaveBeenCalledWith("rule:r1", {});
    expect(create).not.toHaveBeenCalled();
    expect(createRule).not.toHaveBeenCalled();
    expect(deleteRule).not.toHaveBeenCalled();
    expect(root.querySelector(".tl-renew-line")).toBeNull();
    expect(said()).toMatch(/^Renewed: Let the agent edit .+\. It ends on /);
  });

  it("has the sentence typed back for a line only the ledger makes, and takes the host's sentence on a mismatch", async () => {
    const PAY = "Allow the agent to pay with shop.pay.v1 at shop.example, up to 50.00 GBP, for 7 days";
    renewPreview.mockImplementation(async () => ({ sentence: PAY, needsConfirm: true, expiresAt: Date.now() + 7 * DAY, risk: "high", kind: "pay" }));
    lines = [line({ kind: "pay", action: "shop.pay.v1", where: "shop.example", whereLabel: "shop.example", risk: "high" })];
    await mount();
    await openMenu();
    await act(async () => { menuItem("Renew")!.click(); await Promise.resolve(); });
    await flush();
    expect(button(PAY)!.disabled).toBe(true);
    type("Type the sentence above to confirm", PAY);
    renew.mockImplementationOnce(async () => { throw Object.assign(new Error("x"), { status: 400, detail: { reason: "confirm_mismatch", sentence: `${PAY}.` } }); });
    await act(async () => { button(PAY)!.click(); await Promise.resolve(); });
    await flush();
    expect(renew).toHaveBeenCalledWith("rule:r1", { confirm: PAY });
    expect(root.textContent).toContain("Mini's sentence for this permission is now the one shown.");
    expect(button(`${PAY}.`)!.disabled).toBe(true);
    type("Type the sentence above to confirm", `${PAY}.`);
    await act(async () => { button(`${PAY}.`)!.click(); await Promise.resolve(); });
    await flush();
    expect(renew).toHaveBeenLastCalledWith("rule:r1", { confirm: `${PAY}.` });
    expect(said()).toMatch(/^Renewed: /);
  });

  it("shows Renew in place of Restore for a line that ended while struck", async () => {
    lines = [line({ status: "revoked", revokedAt: Date.now() - 5 * DAY, expiresAt: Date.now() - DAY })];
    await mount();
    expect(root.querySelector(".tl-chip.end")?.textContent).toBe("Ended after you removed it");
    expect(button("Restore")).toBeUndefined();
    await act(async () => { button("Renew")!.click(); await Promise.resolve(); });
    await flush();
    expect(renewPreview).toHaveBeenCalledWith("rule:r1");
    expect(renew).not.toHaveBeenCalled();
  });

  it("shows a line that ended greyed, says it asks again, offers Renew and no Strike, and does not count it as a yes", async () => {
    lines = [line({ status: "ended", endedAt: Date.now() - DAY, expiresAt: Date.now() - DAY, uses: 7 })];
    await mount();
    const row = root.querySelector<HTMLElement>("li.tl-row")!;
    expect(row.classList.contains("expired")).toBe(true);
    expect(row.querySelector(".tl-chip.end")?.textContent).toMatch(/^Ended .+\. It asks again\.$/);
    expect(button("Remove")).toBeUndefined();
    expect(root.querySelector(".tl-summary")?.textContent).toBe("No permissions yet.");
    expect(root.querySelector(".tl-who .muted")?.textContent).toBe("1 ended");
    await act(async () => { button("Renew")!.click(); await Promise.resolve(); });
    await flush();
    await act(async () => { button("Renew for 30 days")!.click(); await Promise.resolve(); });
    await flush();
    expect(renew).toHaveBeenCalledWith("rule:r1", {});
  });

  it("is not offered for a line that runs a while yet", async () => {
    lines = [line({ expiresAt: Date.now() + 40 * DAY, status: "active" })];
    await mount();
    await openMenu();
    expect(menuItem("Renew")).toBeUndefined();
    expect(menuItem("Details")).toBeTruthy();
  });

  it("renews a workspace's line in place too, with no rules API call", async () => {
    lines = [line({ scope: { kind: "workspace", id: "w1", label: "Finance" } })];
    await mount();
    await openMenu();
    await act(async () => { menuItem("Renew")!.click(); await Promise.resolve(); });
    await flush();
    await act(async () => { button("Renew for 30 days")!.click(); await Promise.resolve(); });
    await flush();
    expect(renew).toHaveBeenCalledWith("rule:r1", {});
    expect(createRule).not.toHaveBeenCalled();
    expect(deleteRule).not.toHaveBeenCalled();
  });

  it("puts the keyboard back on the row's menu after Cancel or Escape on a Renew from the menu", async () => {
    lines = [line()];
    await mount();
    const row = must(root.querySelector<HTMLElement>("#tl-line-rule_r1"));
    await openMenu();
    await act(async () => { menuItem("Renew")?.click(); await Promise.resolve(); });
    await flush();
    act(() => { button("Cancel")?.click(); });
    await flush();
    expect(root.querySelector(".tl-renew-line")).toBeNull();
    expect(document.activeElement).toBe(trigger(row));
    await openMenu();
    await act(async () => { menuItem("Renew")?.click(); await Promise.resolve(); });
    await flush();
    pressEscape(root.querySelector(".tl-renew-line"));
    await flush();
    expect(root.querySelector(".tl-renew-line")).toBeNull();
    expect(document.activeElement).toBe(trigger(row));
    expect(renew).not.toHaveBeenCalled();
  });

  it("puts the keyboard back on Renew after Cancel or Escape on a line that ended", async () => {
    lines = [line({ status: "ended", endedAt: Date.now() - DAY, expiresAt: Date.now() - DAY })];
    await mount();
    await act(async () => { button("Renew")?.click(); await Promise.resolve(); });
    await flush();
    act(() => { button("Cancel")?.click(); });
    await flush();
    expect(document.activeElement).toBe(button("Renew"));
    expect(document.activeElement?.classList.contains("tl-renew-btn")).toBe(true);
    await act(async () => { button("Renew")?.click(); await Promise.resolve(); });
    await flush();
    pressEscape(root.querySelector(".tl-renew-line"));
    await flush();
    expect(document.activeElement).toBe(button("Renew"));
  });

  it("follows the renewed line to its menu after it moves", async () => {
    lines = [line(), line({ id: "rule:r2", ref: { store: "rule", id: "r2" }, action: "notes.edit.v1", expiresAt: Date.now() + 10 * DAY, status: "active" })];
    renew.mockImplementationOnce(async () => {
      lines = lines.map((x) => (x.id === "rule:r1" ? { ...x, expiresAt: Date.now() + 30 * DAY, status: "active" } : x));
      return { line: line({ expiresAt: Date.now() + 30 * DAY, status: "active" }) };
    });
    await mount();
    const row = () => must(root.querySelector<HTMLElement>("#tl-line-rule_r1"));
    expect(row().parentElement?.firstElementChild).toBe(row());
    await openMenu();
    await act(async () => { menuItem("Renew")?.click(); await Promise.resolve(); });
    await flush();
    await act(async () => { button("Renew for 30 days")?.click(); await Promise.resolve(); });
    await flush(); await flush();
    expect(row().parentElement?.lastElementChild).toBe(row()); // it now ends last
    expect(document.activeElement).toBe(trigger(row()));
  });

  it("says so when this version of Mini can't renew in place", async () => {
    renewPreview.mockImplementation(async () => { throw Object.assign(new Error("Not found"), { status: 404 }); });
    lines = [line()];
    await mount();
    await openMenu();
    await act(async () => { menuItem("Renew")!.click(); await Promise.resolve(); });
    await flush();
    expect(root.textContent).toContain("This version of Mini can't renew permissions here yet.");
    expect(root.querySelector(".tl-renew-line")).toBeNull();
  });
});

describe("Disconnect and Details", () => {
  it("disconnects the external agent a line names, after a confirm", async () => {
    lines = [line({ id: "req:q1", ref: { store: "request", id: "q1" }, source: "task", who: { kind: "external", name: "Cursor", id: "ag_7" }, endsWith: "task", expiresAt: Date.now() + 3_600_000, status: "active" })];
    await mount();
    await openMenu();
    act(() => { menuItem("Disconnect Cursor")!.click(); });
    expect(document.body.textContent).toContain("Disconnect Cursor?");
    expect(revokeAgent).not.toHaveBeenCalled();
    await act(async () => { button("Disconnect")!.click(); await Promise.resolve(); });
    await flush();
    expect(revokeAgent).toHaveBeenCalledWith("ag_7");
    expect(said()).toBe("Disconnected Cursor. It has to ask before it connects again.");
  });

  it("offers no Disconnect for a line that covers every external agent", async () => {
    lines = [line({ source: "guest", who: { kind: "external", name: "external agents" }, expiresAt: Date.now() + 40 * DAY, status: "active" })];
    await mount();
    await openMenu();
    expect([...document.querySelectorAll('[role="menuitem"]')].map((m) => m.textContent?.trim())).toEqual(["Details"]);
  });

  it("opens and closes the details under the sentence", async () => {
    lines = [line({ uses: 4, givenVia: "island" })];
    await mount();
    await openMenu();
    act(() => { menuItem("Details")!.click(); });
    const dl = root.querySelector("dl.tl-details")!;
    expect(dl.textContent).toContain("from the island");
    expect(dl.textContent).toContain("4 times");
    await openMenu();
    act(() => { menuItem("Hide details")!.click(); });
    expect(root.querySelector("dl.tl-details")).toBeNull();
  });

  it("gives an org line no menu", async () => {
    lines = [line({ id: "rule:o", ref: { store: "rule", id: "o" }, source: "org", locked: { orgId: "o1" }, revocable: "admin-only", expiresAt: null, status: "active" })];
    await mount();
    expect(root.querySelector('button[aria-label^="More for: "]')).toBeNull();
  });
});

describe("Export", () => {
  it("saves the lines on screen as mini-trust.v1 JSON or CSV, with no inputs", async () => {
    lines = [line(), line({ id: "rule:r2", ref: { store: "rule", id: "r2" }, decision: "deny", action: "mail.send.v1", where: "*", whereLabel: "Anywhere" })];
    await mount();
    act(() => { button("Export this list")!.click(); });
    await act(async () => { menuItem("As JSON")!.click(); await Promise.resolve(); });
    await flush();
    expect(download).toHaveBeenCalledTimes(1);
    const [name, text, mime] = download.mock.calls[0];
    expect(name).toMatch(/^mini-trust-\d{4}-\d{2}-\d{2}\.json$/);
    expect(mime).toBe("application/json");
    const v = JSON.parse(text);
    expect(v.format).toBe("mini-trust.v1");
    expect(v.lines.map((l: { id: string }) => l.id)).toEqual(["rule:r1"]); // the Blocks view is not on screen
    expect(said()).toBe("Exported 1 permission. Inputs and previews are never in the file.");
    act(() => { button("Export this list")!.click(); });
    await act(async () => { menuItem("As CSV")!.click(); await Promise.resolve(); });
    await flush();
    expect(download.mock.calls[1][0]).toMatch(/\.csv$/);
    expect(download.mock.calls[1][1].split("\r\n")[0]).toContain('"Sentence"');
  });

  it("uses the host's own file where it has one, cut to the lines on screen", async () => {
    lines = [line(), line({ id: "rule:r2", ref: { store: "rule", id: "r2" }, decision: "deny", action: "mail.send.v1", where: "*", whereLabel: "Anywhere" })];
    trustExport.mockImplementation(async () => ({ format: "mini-trust.v1", exportedAt: Date.now(), device: { name: "studio", os: "macos" }, lines }));
    await mount();
    act(() => { button("Export this list")!.click(); });
    await act(async () => { menuItem("As JSON")!.click(); await Promise.resolve(); });
    await flush();
    const v = JSON.parse(download.mock.calls[0][1]);
    expect(v.device).toEqual({ name: "studio", os: "macos" });
    expect(v.lines.map((l: { id: string }) => l.id)).toEqual(["rule:r1"]);
    expect(v.lines[0].sentence).toMatch(/^Let the agent edit/);
  });

  it("offers no search, sort or export while there is no line of any kind", async () => {
    forgetLedgerPicks();
    // Opened twice: the first opening paints the lines the test before left in the read cache.
    await mount(); act(() => { render(null, root); });
    await mount();
    expect(button("Export this list")).toBeUndefined();
    expect(root.querySelector('input[aria-label="Search permissions"]')).toBeNull();
    expect(root.querySelector('select[aria-label="Sort"]')).toBeNull();
    expect(button("Add a permission")).toBeDefined();
  });
});

describe("legacy permissions (step 13)", () => {
  const legacy = (id: string) => line({ id: `rule:${id}`, ref: { store: "rule", id }, action: `notes.${id}.v1`, expiresAt: null, endsWith: undefined, legacy: true, status: "active" });

  it("shows the banner and gives every legacy yes 30 days in place, in one call", async () => {
    lines = [legacy("a"), legacy("b"), line({ id: "rule:c", ref: { store: "rule", id: "c" }, expiresAt: Date.now() + 40 * DAY, status: "active" })];
    await mount();
    const banner = root.querySelector(".tl-banner")!;
    expect(banner.textContent).toContain("Give them 30 days, or remove any you don't need. Nothing changes until you do.");
    expect(keepTrust).not.toHaveBeenCalled();
    await act(async () => { button("Give them 30 days")!.click(); await Promise.resolve(); });
    await flush();
    expect(keepTrust).toHaveBeenCalledWith({ ids: ["rule:a", "rule:b"], days: 30 });
    expect(createRule).not.toHaveBeenCalled();
    expect(deleteRule).not.toHaveBeenCalled();
    expect(said()).toMatch(/^Gave 2 permissions 30 days\. They end on /);
  });

  it("keeps one legacy yes from its row, and says how many when one is skipped", async () => {
    lines = [legacy("a"), legacy("b")];
    await mount();
    await act(async () => { root.querySelectorAll<HTMLButtonElement>(".tl-act button")[0]!.click(); await Promise.resolve(); });
    await flush();
    expect(keepTrust).toHaveBeenCalledWith({ ids: ["rule:a"], days: 30 });
    keepTrust.mockImplementationOnce(async () => ({ kept: [legacy("a")], skipped: [{ id: "rule:b", reason: "has_end" }] }));
    await act(async () => { button("Give them 30 days")!.click(); await Promise.resolve(); });
    await flush();
    expect(said()).toMatch(/^Gave 1 of 2 permissions 30 days\. It ends on .+\. The rest still have no end\.$/);
  });

  it("keeps a legacy yes with limits too: the host keeps its limits", async () => {
    lines = [{ ...legacy("a"), constraints: { agent: "ag_1" } }];
    await mount();
    expect(button("Keep 30 days")).toBeDefined();
    expect(button("Remove")).toBeDefined();
    await act(async () => { button("Give them 30 days")!.click(); await Promise.resolve(); });
    await flush();
    expect(keepTrust).toHaveBeenCalledWith({ ids: ["rule:a"], days: 30 });
    expect(createRule).not.toHaveBeenCalled();
  });

  it("says so when the host can't keep them, and changes nothing", async () => {
    keepTrust.mockImplementation(async () => { throw Object.assign(new Error("Not found"), { status: 404 }); });
    lines = [legacy("a")];
    await mount();
    await act(async () => { button("Give them 30 days")!.click(); await Promise.resolve(); });
    await flush();
    expect(root.textContent).toContain("This version of Mini can't give these permissions an end here yet.");
    expect(createRule).not.toHaveBeenCalled();
  });

  it("has no bulk button when no line is legacy", async () => {
    lines = [line({ expiresAt: Date.now() + 40 * DAY, status: "active" })];
    await mount();
    expect(button("Give them 30 days")).toBeUndefined();
    expect(button("Keep 30 days")).toBeUndefined();
  });
});

describe("a link to one line (the mark left after a permission, spec 5.9)", () => {
  const mountAt = async (focusLine: string) => {
    act(() => { render(h(TrustLedger, { rules: [], orgNameOf: () => undefined, reload: () => {}, toast, focusLine }), root); });
    await flush(); await flush(); await flush();
  };

  it("shows the line the step ran under, opened and focused", async () => {
    lines = [line(), line({ id: "rule:r2", ref: { store: "rule", id: "r2" }, action: "notes.edit.v1", expiresAt: Date.now() + 40 * DAY, status: "active" })];
    await mountAt("rule:r2");
    const row = root.querySelector<HTMLElement>("#tl-line-rule_r2")!;
    expect(row.classList.contains("lit")).toBe(true);
    expect(document.activeElement).toBe(row);
    expect(row.querySelector(".tl-details")).not.toBeNull();
    expect(root.querySelector("#tl-line-rule_r1")!.classList.contains("lit")).toBe(false);
    expect(said()).toMatch(/^This is the permission that allowed it: /);
  });

  it("a block line opened from a refusal (Pre-mended, STA-07) says it stopped it", async () => {
    lines = [line(), line({ id: "rule:r3", ref: { store: "rule", id: "r3" }, decision: "deny", action: "notes.delete.v1", status: "active" })];
    await mountAt("rule:r3");
    const lit = root.querySelector<HTMLElement>("#tl-line-rule_r3");
    if (!lit) throw new Error("Expected the rule_r3 line");
    expect(lit.classList.contains("lit")).toBe(true);
    expect(said()).toMatch(/^This is the rule that stopped it: Never let /);
  });

  it("says so when the line is no longer listed", async () => {
    lines = [line()];
    await mountAt("rule:gone");
    expect(root.querySelector(".tl-row.lit")).toBeNull();
    expect(said()).toBe("That permission is no longer in the list. It may have ended or been removed.");
  });
});

describe("the expiring banner (spec 6.11)", () => {
  it("counts the permissions that end within 3 days and can be renewed", async () => {
    lines = [line(), line({ id: "rule:r2", ref: { store: "rule", id: "r2" }, action: "notes.edit.v1" }), line({ id: "rule:r3", ref: { store: "rule", id: "r3" }, expiresAt: Date.now() + 40 * DAY, status: "active" })];
    await mount();
    // Round two hundred and forty-four: the banner has its own Renew, so its words no longer send the person to each row's menu.
    expect(root.querySelector(".tl-banner span")?.textContent).toBe("2 permissions end within 3 days. Renew any you still need, the soonest first. Nothing renews on its own.");
  });
  it("is not shown when nothing ends soon", async () => {
    lines = [line({ expiresAt: Date.now() + 40 * DAY, status: "active" })];
    await mount();
    expect(root.querySelector(".tl-banner")).toBeNull();
  });
});

describe("guests (TRUST-HOST.md Part 5)", () => {
  const connection = (o: Partial<HostTrustLine> = {}): HostTrustLine => line({
    id: "agent:ag_1", ref: { store: "agent", id: "ag_1" }, source: "guest", who: { kind: "external", name: "Claude Code", id: "ag_1" }, kind: "connect",
    action: "connect", where: "*", whereLabel: "Mini", scope: { kind: "everywhere", label: "Lists apps only until you allow each pane" }, risk: "medium",
    expiresAt: null, endsWith: "disconnect", revocable: "now", status: "active", via: "mcp", ...o,
  });
  const pane = (o: Partial<HostTrustLine> = {}): HostTrustLine => line({
    id: "rule:p1", ref: { store: "rule", id: "p1" }, source: "guest", who: { kind: "external", name: "Claude Code", id: "ag_1" }, kind: "guest",
    action: "notes.*", where: "*", whereLabel: "Anywhere", scope: { kind: "workspace", id: "ws_1", label: "Home" }, risk: "low",
    expiresAt: Date.now() + 80 * DAY, endsWith: "time", status: "active", via: "mcp", constraints: { agent: "ag_1" },
    session: { id: "mcp_s1", startedAt: Date.now() - 5 * 60_000 }, ...o,
  });
  const rowOf = (sentence: string) => [...root.querySelectorAll<HTMLElement>("li.tl-row")].find((r) => r.querySelector(".tl-sentence")?.textContent === sentence)!;
  const buttonsIn = (el: ParentNode, t: string) => [...el.querySelectorAll<HTMLButtonElement>("button")].filter((b) => b.textContent?.trim() === t);

  it("shows a connection as a line that lasts until it is disconnected, with Disconnect in place of Strike", async () => {
    lines = [connection()];
    await mount();
    const row = rowOf("Let Claude Code connect as a guest");
    const chips = [...row.querySelectorAll(".tl-chip")].map((c) => c.textContent);
    expect(chips).toContain("Until you disconnect it");
    expect(chips).toContain("via MCP");
    expect(row.querySelector(".tl-chip.end")?.classList.contains("active")).toBe(true);
    expect(root.querySelector(".tl-banner")).toBeNull(); // no end date is not a missing end here
    expect(buttonsIn(row, "Remove")).toEqual([]);
    await openMenu();
    expect([...document.querySelectorAll('[role="menuitem"]')].map((m) => m.textContent?.trim())).toEqual(["Details"]);
    act(() => { buttonsIn(row, "Disconnect")[0]!.click(); });
    expect(document.body.textContent).toContain("Disconnect Claude Code?");
    expect(document.body.textContent).toContain("its permissions for panes are removed");
    expect(revokeAgent).not.toHaveBeenCalled();
    await act(async () => { buttonsIn(document, "Disconnect").at(-1)!.click(); await Promise.resolve(); });
    await flush();
    expect(revokeAgent).toHaveBeenCalledWith("ag_1");
  });

  it("puts the keyboard on \"It will ask to connect again\" after Disconnect", async () => {
    lines = [connection()];
    revokeAgent.mockImplementationOnce(async () => { lines = [connection({ status: "revoked", revokedAt: Date.now() })]; return {} as never; });
    await mount();
    const row = rowOf("Let Claude Code connect as a guest");
    act(() => { buttonsIn(row, "Disconnect")[0]?.click(); });
    await flush();
    await act(async () => { buttonsIn(document, "Disconnect").at(-1)?.click(); await Promise.resolve(); });
    await flush(); await flush();
    expect(revokeAgent).toHaveBeenCalledWith("ag_1");
    expect(document.body.textContent).not.toContain("Disconnect Claude Code?");
    expect(document.activeElement?.classList.contains("tl-gone")).toBe(true);
    expect(document.activeElement?.textContent).toBe("It will ask to connect again.");
    expect(rowOf("Let Claude Code connect as a guest").contains(document.activeElement)).toBe(true);
  });

  it("has no Restore for a struck connection: the agent asks to connect again", async () => {
    lines = [connection({ status: "revoked", revokedAt: Date.now() - 60_000 })];
    await mount();
    const row = rowOf("Let Claude Code connect as a guest");
    expect(buttonsIn(row, "Restore")).toEqual([]);
    expect(row.textContent).toContain("It will ask to connect again.");
  });

  it("strikes a pane scope like any line, offers Disconnect from its menu, and shows the agent, MCP and the session in its details", async () => {
    const revoke = vi.fn(async () => ({ line: {} }) as never);
    vi.spyOn(api, "revokeTrust").mockImplementation(revoke as never);
    lines = [pane()];
    await mount();
    const row = rowOf("Let Claude Code edit in Notes");
    expect([...row.querySelectorAll(".tl-chip")].map((c) => c.textContent)).toContain("via MCP");
    await openMenu();
    expect(menuItem("Disconnect Claude Code")).toBeTruthy();
    act(() => { menuItem("Details")!.click(); });
    const details = row.querySelector(".tl-details")!.textContent!;
    expect(details).toContain("Claude Code (ag_1)");
    expect(details).toContain("Over MCP");
    expect(details).toContain("mcp_s1, started 5 min ago");
    await act(async () => { buttonsIn(row, "Remove")[0]!.click(); await Promise.resolve(); });
    await flush();
    expect(revoke).toHaveBeenCalledWith("rule:p1");
    expect(revokeAgent).not.toHaveBeenCalled(); // the session goes on: the next call asks
    expect(said()).toBe("Removed: Let Claude Code edit in Notes. It will ask next time.");
  });

  it("names a task yes given in an MCP session by its session", async () => {
    lines = [pane({ id: "req:q9", ref: { store: "request", id: "q9" }, source: "task", kind: "guest", action: "notes.create.v1", scope: { kind: "task", id: "mcp_s1", label: "This MCP session" },
      endsWith: "task", expiresAt: Date.now() + 3_600_000, session: { id: "mcp_s1", startedAt: Date.now() - 60_000, endsAt: Date.now() + 3_600_000 } })];
    await mount();
    const row = root.querySelector<HTMLElement>("li.tl-row")!;
    const chips = [...row.querySelectorAll(".tl-chip")].map((c) => c.textContent);
    expect(chips).toContain("This MCP session");
    expect(chips).toContain("Ends with the MCP session");
  });
});
