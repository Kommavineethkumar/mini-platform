// @vitest-environment happy-dom
// Round two hundred and forty-four: the banner about yeses that end within 3 days has its own Renew (TRUST-SPEC.md 6.11
// "Expiring": "a banner when any line ends within 3 days with Renew"). The press opens the renewal of the yes that ends first
// (one on screen if any), in its row, and says which; nothing is renewed until the person confirms there. Cancel, Escape or a
// refusal gives the keyboard back to the banner's Renew, and so does a renewal that worked while another yes still ends soon.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import type { TrustLine as HostTrustLine } from "@mini/types";
import { api } from "../../api/client";
import { TrustLedger } from "./TrustLedger";
import type { LedgerApp } from "./trustForApp";
import { forgetLedgerPicks, rememberedPick } from "./trustPick";

const DAY = 86_400_000;
const HOUR = 3_600_000;
const NOTES: LedgerApp = { id: "dev.mini.notes", name: "Notes", actions: [{ id: "notes.create.v1" }, { id: "notes.delete.v1" }] };
let root: HTMLElement;
let lines: HostTrustLine[] = [];
let renewPreview: ReturnType<typeof vi.fn>;
let renew: ReturnType<typeof vi.fn>;

const line = (id: string, o: Partial<HostTrustLine> = {}): HostTrustLine => ({
  id, ref: { store: "rule", id: id.split(":")[1] ?? id }, source: "you", decision: "allow", who: { kind: "agent", name: "the agent" }, kind: "edit",
  action: "notes.*", where: "*", whereLabel: "Anywhere", scope: { kind: "everywhere", label: "Everywhere" },
  risk: "medium", givenAt: Date.now() - 20 * DAY, expiresAt: Date.now() + 20 * DAY, endsWith: "time", revocable: "now", status: "active", ...o,
});
/** A yes that ends within 3 days (the host's `expiring`). */
const soon = (id: string, inMs: number, o: Partial<HostTrustLine> = {}): HostTrustLine => line(id, { expiresAt: Date.now() + inMs, status: "expiring", ...o });
const renewed = (id: string) => { lines = lines.map((l) => (l.id === id ? { ...l, expiresAt: Date.now() + 30 * DAY, status: "active" } : l)); };

beforeEach(() => {
  forgetLedgerPicks();
  lines = [];
  vi.spyOn(api, "trust").mockImplementation((async () => ({ lines })) as never);
  vi.spyOn(api, "trustLinesSupported").mockImplementation(async () => true);
  renewPreview = vi.fn(async (id: string) => ({ sentence: `Renew ${id}`, needsConfirm: false, expiresAt: Date.now() + 30 * DAY, risk: "medium", kind: "edit" }));
  renew = vi.fn(async (id: string) => { renewed(id); return { line: lines.find((l) => l.id === id) }; });
  vi.spyOn(api, "previewRenewTrust").mockImplementation(renewPreview as never);
  vi.spyOn(api, "renewTrust").mockImplementation(renew as never);
  root = document.createElement("div"); document.body.appendChild(root);
});
afterEach(() => { act(() => { render(null, root); }); root.remove(); vi.restoreAllMocks(); forgetLedgerPicks(); });

const flush = (ms = 0) => act(async () => { await new Promise((r) => setTimeout(r, ms)); });
const mount = async (forApp?: LedgerApp) => {
  act(() => { render(h(TrustLedger, { rules: [], orgNameOf: () => undefined, reload: () => {}, toast: vi.fn(), replayOn: false, forApp }), root); });
  await flush(); await flush();
};
const must = <T,>(el: T | null | undefined): T => { if (!el) throw new Error("Expected the element"); return el; };
const banner = () => [...root.querySelectorAll<HTMLElement>(".tl-banner")].find((b) => b.querySelector(".tl-renew-soon"));
const soonButton = () => must(root.querySelector<HTMLButtonElement>(".tl-renew-soon"));
const row = (id: string, prefix = "") => must(document.getElementById(`${prefix}tl-line-${id}`));
const said = () => root.querySelector('[role="status"].tl-said')?.textContent;
const sentenceOf = (id: string) => row(id).querySelector(".tl-sentence")?.textContent ?? "";
const press = async (el: HTMLElement) => { await act(async () => { el.click(); await Promise.resolve(); }); await flush(); await flush(); };
const search = async (text: string) => {
  const input = must(root.querySelector<HTMLInputElement>('input[aria-label="Search permissions"]'));
  act(() => { input.value = text; input.dispatchEvent(new Event("input", { bubbles: true })); });
  await flush();
};
const menuOf = (id: string) => must(row(id).querySelector<HTMLButtonElement>('button[aria-label^="More for: "]'));

describe("the expiring banner's Renew", () => {
  it("names the one yes that ends soon and opens its renewal in its row, renewing nothing until confirmed", async () => {
    lines = [soon("rule:n1", 2 * DAY), line("rule:m1", { action: "mail.*" })];
    await mount();
    const b = must(banner());
    expect(b.querySelector("span")?.textContent).toBe("1 permission ends within 3 days. Renew it if you still need it. Nothing renews on its own.");
    expect(soonButton().textContent).toBe("Renew");
    expect(soonButton().getAttribute("aria-label")).toBe(`Renew: ${sentenceOf("rule_n1")}. Ends in 2 days`);
    await press(soonButton());
    expect(renewPreview).toHaveBeenCalledWith("rule:n1");
    expect(renew).not.toHaveBeenCalled();
    const renewLine = must(row("rule_n1").querySelector(".tl-renew-line"));
    expect(renewLine.contains(document.activeElement)).toBe(true);
    expect(said()).toBe(`Renewing: ${sentenceOf("rule_n1")}. Ends in 2 days.`);
    expect(row("rule_m1").querySelector(".tl-renew-line")).toBeNull();
    await press(must([...renewLine.querySelectorAll<HTMLButtonElement>("button")].find((x) => x.textContent === "Renew for 30 days")));
    expect(renew).toHaveBeenCalledWith("rule:n1", {});
    expect(banner()).toBeUndefined();
    expect(said()).toMatch(/^Renewed: .+\. It ends on /);
    // Nothing else ends soon, so the keyboard follows the renewed line to its menu, as a Renew from the menu does.
    expect(document.activeElement).toBe(menuOf("rule_n1"));
  });

  it("opens the yes that ends first, and comes back to the banner for the next one while another still ends soon", async () => {
    lines = [soon("rule:n1", 2 * DAY + HOUR), soon("rule:n2", 5 * HOUR, { action: "notes.create.v1" }), line("rule:m1", { action: "mail.*" })];
    await mount();
    expect(must(banner()).querySelector("span")?.textContent).toBe("2 permissions end within 3 days. Renew any you still need, the soonest first. Nothing renews on its own.");
    expect(soonButton().getAttribute("aria-label")).toBe(`Renew: ${sentenceOf("rule_n2")}. Ends in 1 day`);
    await press(soonButton());
    expect(renewPreview).toHaveBeenLastCalledWith("rule:n2");
    await press(must([...row("rule_n2").querySelectorAll<HTMLButtonElement>(".tl-renew-line button")].find((x) => x.textContent === "Renew for 30 days")));
    expect(renew).toHaveBeenCalledWith("rule:n2", {});
    expect(document.activeElement).toBe(soonButton());
    expect(must(banner()).querySelector("span")?.textContent).toBe("1 permission ends within 3 days. Renew it if you still need it. Nothing renews on its own.");
    expect(soonButton().getAttribute("aria-label")).toBe(`Renew: ${sentenceOf("rule_n1")}. Ends in 3 days`);
    await press(soonButton());
    expect(renewPreview).toHaveBeenLastCalledWith("rule:n1");
    expect(row("rule_n1").querySelector(".tl-renew-line")).not.toBeNull();
  });

  it("gives the keyboard back to the banner's Renew after Cancel or Escape, renewing nothing", async () => {
    lines = [soon("rule:n1", 2 * DAY)];
    await mount();
    await press(soonButton());
    const cancel = must([...row("rule_n1").querySelectorAll<HTMLButtonElement>(".tl-renew-line button")].find((x) => x.textContent === "Cancel"));
    await press(cancel);
    expect(row("rule_n1").querySelector(".tl-renew-line")).toBeNull();
    expect(document.activeElement).toBe(soonButton());
    await press(soonButton());
    act(() => { must(row("rule_n1").querySelector(".tl-renew-line")).dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })); });
    await flush(); await flush();
    expect(row("rule_n1").querySelector(".tl-renew-line")).toBeNull();
    expect(document.activeElement).toBe(soonButton());
    expect(renew).not.toHaveBeenCalled();
  });

  it("stays on the banner's Renew when this version of Mini can't renew, and says so", async () => {
    renewPreview.mockImplementation(async () => { throw Object.assign(new Error("Not found"), { status: 404 }); });
    lines = [soon("rule:n1", 2 * DAY)];
    await mount();
    await press(soonButton());
    expect(root.textContent).toContain("This version of Mini can't renew permissions here yet.");
    expect(row("rule_n1").querySelector(".tl-renew-line")).toBeNull();
    expect(document.activeElement).toBe(soonButton());
  });

  it("prefers a yes the search shows, and clears a search that hides the only one, without changing what is remembered", async () => {
    lines = [soon("rule:n1", 5 * HOUR), soon("rule:m1", 2 * DAY, { action: "mail.*" }), line("rule:f1", { action: "files.*" })];
    await mount();
    await search("mail");
    expect(soonButton().getAttribute("aria-label")).toBe(`Renew: ${sentenceOf("rule_m1")}. Ends in 2 days`);
    await press(soonButton());
    expect(renewPreview).toHaveBeenLastCalledWith("rule:m1");
    expect(must(root.querySelector<HTMLInputElement>('input[aria-label="Search permissions"]')).value).toBe("mail");
    await press(must([...row("rule_m1").querySelectorAll<HTMLButtonElement>(".tl-renew-line button")].find((x) => x.textContent === "Cancel")));

    await search("files");
    expect(document.getElementById("tl-line-rule_n1")).toBeNull();
    await press(soonButton());
    expect(renewPreview).toHaveBeenLastCalledWith("rule:n1");
    expect(must(root.querySelector<HTMLInputElement>('input[aria-label="Search permissions"]')).value).toBe("");
    expect(row("rule_n1").querySelector(".tl-renew-line")).not.toBeNull();
    expect(rememberedPick("settings").query).toBe("files");
    expect(renew).not.toHaveBeenCalled();
  });

  it("has no Renew when nothing ends soon, on Blocks, or for a yes it can't renew here", async () => {
    lines = [line("rule:n1"), soon("org:o1", 2 * DAY, { source: "org", locked: { orgId: "o" }, revocable: "admin-only" })];
    await mount();
    expect(root.querySelector(".tl-renew-soon")).toBeNull();
    lines = [soon("rule:n1", 2 * DAY), soon("rule:d1", 2 * DAY, { decision: "deny", action: "notes.delete.v1" })];
    act(() => { render(null, root); });
    await mount();
    expect(root.querySelector(".tl-renew-soon")).not.toBeNull();
    await press(must([...root.querySelectorAll<HTMLButtonElement>("button")].find((x) => x.textContent === "Blocked")));
    expect(root.querySelector(".tl-renew-soon")).toBeNull();
  });

  it("works the same in a pane's sheet, on the sheet's own row", async () => {
    lines = [soon("rule:n1", 2 * DAY), soon("rule:m1", 5 * HOUR, { action: "mail.*" })];
    await mount(NOTES);
    expect(must(banner()).querySelector("span")?.textContent).toBe("1 permission ends within 3 days. Renew it if you still need it. Nothing renews on its own.");
    await press(soonButton());
    expect(renewPreview).toHaveBeenLastCalledWith("rule:n1");
    expect(row("rule_n1", "tl-app-").querySelector(".tl-renew-line")).not.toBeNull();
    await press(must([...row("rule_n1", "tl-app-").querySelectorAll<HTMLButtonElement>(".tl-renew-line button")].find((x) => x.textContent === "Renew for 30 days")));
    expect(renew).toHaveBeenCalledWith("rule:n1", {});
    expect(banner()).toBeUndefined();
    expect(document.activeElement).toBe(must(row("rule_n1", "tl-app-").querySelector('button[aria-label^="More for: "]')));
  });
});
