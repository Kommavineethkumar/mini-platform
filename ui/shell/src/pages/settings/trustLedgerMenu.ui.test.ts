// @vitest-environment happy-dom
// The Trust ledger's row menu and header (TRUST-SPEC.md 6.10, 6.11, step 13): Renew remakes a line that ends soon or ended while
// struck (in the sheet, sentence typed back; a workspace's line through the rules API, one confirm), Disconnect ends an external
// agent after a confirm, Details opens under the sentence, Export saves the lines on screen, and legacy yeses get 30 days.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import type { TrustLine as HostTrustLine } from "@mini/types";
import { api } from "../../api/client";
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
  vi.spyOn(api, "trust").mockImplementation(async () => ({ lines }));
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

describe("Renew", () => {
  it("opens the sheet filled in with the same line, and makes it again only once the sentence is typed back", async () => {
    lines = [line()];
    await mount();
    expect(root.querySelector(".tl-chip.end")?.textContent).toBe("Ends in 2 days");
    await openMenu();
    act(() => { menuItem("Renew")!.click(); });
    const sheet = root.querySelector("fieldset.tl-add")!;
    expect(sheet.querySelector("legend")?.textContent).toBe("Renew this line");
    expect(field("Action").value).toBe("editor.write.v1");
    expect(field("Place").value).toBe("~/Projects/mini-docs");
    await flush(350);
    expect(preview).toHaveBeenCalledWith({ who: "agent", action: "editor.write.v1", where: "~/Projects/mini-docs", kind: "edit", risk: "medium", expiresInMs: 30 * DAY });
    expect(button(SENTENCE)!.disabled).toBe(true);
    type("Type the sentence above to confirm", SENTENCE);
    await act(async () => { button(SENTENCE)!.click(); await Promise.resolve(); });
    await flush();
    expect(create).toHaveBeenCalledWith(expect.objectContaining({ action: "editor.write.v1", where: "~/Projects/mini-docs", confirm: SENTENCE }));
    expect(deleteRule).toHaveBeenCalledWith("r1"); // the old line, which ended in 2 days, gives way to the new one
    expect(root.querySelector("fieldset.tl-add")).toBeNull();
    expect(said()).toBe(`Renewed: ${SENTENCE}.`);
  });

  it("shows Renew in place of Restore for a line that ended while struck, and is not a one-press extend", async () => {
    lines = [line({ status: "revoked", revokedAt: Date.now() - 5 * DAY, expiresAt: Date.now() - DAY })];
    await mount();
    expect(root.querySelector(".tl-chip.end")?.textContent).toBe("Expired while struck");
    expect(button("Restore")).toBeUndefined();
    act(() => { button("Renew")!.click(); });
    expect(create).not.toHaveBeenCalled();
    expect(root.querySelector("fieldset.tl-add legend")?.textContent).toBe("Renew this line");
  });

  it("is not offered for a line that runs a while yet", async () => {
    lines = [line({ expiresAt: Date.now() + 40 * DAY, status: "active" })];
    await mount();
    await openMenu();
    expect(menuItem("Renew")).toBeUndefined();
    expect(menuItem("Details")).toBeTruthy();
  });

  it("keeps a workspace's line to its workspace, with one confirm", async () => {
    lines = [line({ scope: { kind: "workspace", id: "w1", label: "Finance" } })];
    await mount();
    await openMenu();
    act(() => { menuItem("Renew")!.click(); });
    expect(root.querySelector("fieldset.tl-add")).toBeNull();
    expect(createRule).not.toHaveBeenCalled();
    await act(async () => { button("Renew for 30 days")!.click(); await Promise.resolve(); });
    await flush();
    expect(createRule).toHaveBeenCalledWith(expect.objectContaining({ actorKind: "agent", actionPattern: "editor.write.v1", where: "~/Projects/mini-docs", decision: "allow", scope: { kind: "workspace", id: "w1" } }));
    const end = createRule.mock.calls[0][0].expiresAt as number;
    expect(Math.abs(end - (Date.now() + 30 * DAY))).toBeLessThan(5000);
    expect(deleteRule).toHaveBeenCalledWith("r1");
    expect(said()).toContain("Renewed: ");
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
    act(() => { button("Export lines")!.click(); });
    act(() => { menuItem("As JSON")!.click(); });
    expect(download).toHaveBeenCalledTimes(1);
    const [name, text, mime] = download.mock.calls[0];
    expect(name).toMatch(/^mini-trust-\d{4}-\d{2}-\d{2}\.json$/);
    expect(mime).toBe("application/json");
    const v = JSON.parse(text);
    expect(v.format).toBe("mini-trust.v1");
    expect(v.lines.map((l: { id: string }) => l.id)).toEqual(["rule:r1"]); // the Blocks view is not on screen
    expect(said()).toBe("Exported 1 line. Inputs and previews are never in the file.");
    act(() => { button("Export lines")!.click(); });
    act(() => { menuItem("As CSV")!.click(); });
    expect(download.mock.calls[1][0]).toMatch(/\.csv$/);
    expect(download.mock.calls[1][1].split("\r\n")[0]).toContain('"Sentence"');
  });

  it("can't export an empty list", async () => {
    await mount();
    expect(button("Export lines")!.disabled).toBe(true);
  });
});

describe("legacy yeses (step 13)", () => {
  const legacy = (id: string) => line({ id: `rule:${id}`, ref: { store: "rule", id }, action: `notes.${id}.v1`, expiresAt: null, endsWith: undefined, legacy: true, status: "active" });

  it("shows the banner and gives every legacy yes 30 days, one by one", async () => {
    lines = [legacy("a"), legacy("b"), line({ id: "rule:c", ref: { store: "rule", id: "c" }, expiresAt: Date.now() + 40 * DAY, status: "active" })];
    await mount();
    const banner = root.querySelector(".tl-banner")!;
    expect(banner.textContent).toContain("Give them 30 days, or strike any you don't need. Nothing changes until you do.");
    expect(createRule).not.toHaveBeenCalled();
    await act(async () => { button("Give them 30 days")!.click(); await Promise.resolve(); });
    await flush();
    expect(createRule.mock.calls.map((c) => c[0].actionPattern)).toEqual(["notes.a.v1", "notes.b.v1"]);
    expect(deleteRule.mock.calls.map((c) => c[0])).toEqual(["a", "b"]);
    expect(said()).toMatch(/^Kept 2 yeses for 30 days\. They end on /);
  });

  it("keeps one legacy yes from its row, and says how many when one fails", async () => {
    lines = [legacy("a"), legacy("b")];
    await mount();
    await act(async () => { root.querySelectorAll<HTMLButtonElement>(".tl-act button")[0]!.click(); await Promise.resolve(); });
    await flush();
    expect(createRule).toHaveBeenCalledTimes(1);
    expect(deleteRule).toHaveBeenCalledWith("a");
    createRule.mockImplementationOnce(async () => ({})).mockImplementationOnce(async () => { throw new Error("Mini could not save that rule."); });
    await act(async () => { button("Give them 30 days")!.click(); await Promise.resolve(); });
    await flush();
    expect(said()).toBe("Kept 1 of 2 yeses for 30 days. The rest still have no end.");
    expect(root.textContent).toContain("Mini could not save that rule.");
  });

  it("never remakes a legacy yes with limits, since the rules API can't carry them, and leaves its Strike", async () => {
    lines = [{ ...legacy("a"), constraints: { agent: "ag_1" } }];
    await mount();
    expect(button("Give them 30 days")).toBeUndefined();
    expect(button("Keep 30 days")).toBeUndefined();
    expect(button("Strike")).toBeDefined();
    expect(root.querySelector(".tl-banner")!.textContent).toContain("Strike any you don't need.");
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
    expect(said()).toMatch(/^This is the yes that allowed it: /);
  });

  it("says so when the line is no longer listed", async () => {
    lines = [line()];
    await mountAt("rule:gone");
    expect(root.querySelector(".tl-row.lit")).toBeNull();
    expect(said()).toBe("That yes is no longer in the ledger. It may have ended or been struck.");
  });
});

describe("the expiring banner (spec 6.11)", () => {
  it("counts the yeses that end within 3 days and can be renewed", async () => {
    lines = [line(), line({ id: "rule:r2", ref: { store: "rule", id: "r2" }, action: "notes.edit.v1" }), line({ id: "rule:r3", ref: { store: "rule", id: "r3" }, expiresAt: Date.now() + 40 * DAY, status: "active" })];
    await mount();
    expect(root.querySelector(".tl-banner")?.textContent).toBe("2 yeses end within 3 days. Renew any you still need from its menu. Nothing renews on its own.");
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
    expect(buttonsIn(row, "Strike")).toEqual([]);
    await openMenu();
    expect([...document.querySelectorAll('[role="menuitem"]')].map((m) => m.textContent?.trim())).toEqual(["Details"]);
    act(() => { buttonsIn(row, "Disconnect")[0]!.click(); });
    expect(document.body.textContent).toContain("Disconnect Claude Code?");
    expect(document.body.textContent).toContain("its yeses for panes are struck");
    expect(revokeAgent).not.toHaveBeenCalled();
    await act(async () => { buttonsIn(document, "Disconnect").at(-1)!.click(); await Promise.resolve(); });
    await flush();
    expect(revokeAgent).toHaveBeenCalledWith("ag_1");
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
    await act(async () => { buttonsIn(row, "Strike")[0]!.click(); await Promise.resolve(); });
    await flush();
    expect(revoke).toHaveBeenCalledWith("rule:p1");
    expect(revokeAgent).not.toHaveBeenCalled(); // the session goes on: the next call asks
    expect(said()).toBe("Struck: Let Claude Code edit in Notes. It will ask next time.");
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
