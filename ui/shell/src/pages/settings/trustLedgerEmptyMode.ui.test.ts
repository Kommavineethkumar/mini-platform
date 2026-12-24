// @vitest-environment happy-dom
// Round two hundred and forty-seven: the empty Trust ledger links to how modes work (TRUST-SPEC.md 6.11, Empty). With no lasting
// yes the agent's mode alone decides what asks first, so the empty list offers Open the agent’s mode: in Settings it lights the
// Default mode group above the ledger and puts the keyboard on the mode that is picked; with no such group on screen it opens
// Settings there; in a pane's sheet it does what the sheet asks. It changes no mode, rule or line.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import type { TrustLine as HostTrustLine } from "@mini/types";
import { api } from "../../api/client";
import { layout, route } from "../../state/store";
import { emptyLayout } from "../../state/layout";
import { AGENT_MODES } from "./core";
import { Choice, SettingGroup } from "./SettingsUi";
import { TrustLedger, openAgentMode } from "./TrustLedger";
import { forgetLedgerPicks } from "./trustPick";
import { MODE_BUTTON, MODE_PARAMS, type LedgerApp } from "./trustForApp";

const DAY = 86_400_000;
const NOTES: LedgerApp = { id: "dev.mini.notes", name: "Notes", actions: [{ id: "notes.create.v1" }] };
let root: HTMLElement;
let lines: HostTrustLine[] = [];
let revoke: ReturnType<typeof vi.fn>;
let restore: ReturnType<typeof vi.fn>;
let saveSettings: ReturnType<typeof vi.fn>;
let picked: ReturnType<typeof vi.fn>;
let savedLayout: typeof layout.value;
let savedRoute: string;

const line = (id: string, o: Partial<HostTrustLine> = {}): HostTrustLine => ({
  id, ref: { store: "rule", id: id.split(":")[1] ?? id }, source: "you", decision: "allow", who: { kind: "agent", name: "the agent" }, kind: "send",
  action: "mail.send.v1", where: "*", whereLabel: "Anywhere", scope: { kind: "everywhere", label: "Everywhere" },
  risk: "medium", givenAt: Date.now() - 2 * DAY, expiresAt: Date.now() + 20 * DAY, endsWith: "time", revocable: "now", status: "active", ...o,
});

beforeEach(() => {
  forgetLedgerPicks();
  lines = [];
  vi.spyOn(api, "trust").mockImplementation((async () => ({ lines })) as never);
  vi.spyOn(api, "trustLinesSupported").mockImplementation(async () => true);
  revoke = vi.fn(); restore = vi.fn(); saveSettings = vi.fn(); picked = vi.fn();
  vi.spyOn(api, "revokeTrust").mockImplementation(revoke as never);
  vi.spyOn(api, "restoreTrust").mockImplementation(restore as never);
  vi.spyOn(api, "saveCoreSettings").mockImplementation(saveSettings as never);
  savedLayout = layout.peek(); savedRoute = route.peek();
  layout.value = emptyLayout(); route.value = "home";
  root = document.createElement("div"); document.body.appendChild(root);
});
afterEach(() => {
  act(() => { render(null, root); }); root.remove();
  layout.value = savedLayout; route.value = savedRoute;
  vi.restoreAllMocks();
});

const flush = (ms = 0) => act(async () => { await new Promise((r) => setTimeout(r, ms)); });
const must = <T,>(el: T | null | undefined): T => { if (!el) throw new Error("Expected the element"); return el; };
const button = (text: string) => [...root.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent?.trim() === text);
const tab = (text: string) => must([...root.querySelectorAll<HTMLButtonElement>('[role="tab"]')].find((b) => b.textContent?.trim() === text));
const modeGroup = () => h(SettingGroup, { id: "agent-mode", title: "Default mode" },
  h("div", { role: "radiogroup", "aria-label": "Default agent mode" },
    AGENT_MODES.map((m) => h(Choice, { key: m.value, name: m.value, selected: m.value === "full", title: m.title, sub: m.sub, onClick: () => picked(m.value) }))));
const ledger = (o: { forApp?: LedgerApp; openMode?: () => void } = {}) =>
  h(TrustLedger, { rules: [], orgNameOf: () => undefined, reload: () => {}, toast: vi.fn(), replayOn: false, ...o });
// Settings, Agent and access: Default mode above the ledger, as AgentAccess draws them.
const mountSettings = async () => {
  act(() => { render(h("div", null, modeGroup(), ledger()), root); });
  await flush(); await flush();
};
const nothingChanged = () => {
  expect(revoke).not.toHaveBeenCalled();
  expect(restore).not.toHaveBeenCalled();
  expect(saveSettings).not.toHaveBeenCalled();
  expect(picked).not.toHaveBeenCalled();
};

describe("the empty Trust ledger's link to how modes work", () => {
  it("names the place in the words a refusal's card uses", () => {
    expect(MODE_BUTTON).toBe("Open the agent’s mode");
    expect(MODE_PARAMS).toEqual({ section: "agent", row: "agent-mode" });
  });

  it("in Settings lights Default mode above it and puts the keyboard on the mode picked, opening nothing", async () => {
    await mountSettings();
    expect(root.textContent).toContain("Nothing yet");
    const link = must(must(root.querySelector(".mini-empty")).querySelector<HTMLButtonElement>("button.tl-mode"));
    expect(link.textContent?.trim()).toBe("Open the agent’s mode");
    act(() => { link.click(); });
    const group = must(root.querySelector<HTMLElement>('[data-setting="agent-mode"]'));
    expect(group.classList.contains("set-flash")).toBe(true);
    const full = must(group.querySelector<HTMLElement>('[data-name="full"]'));
    expect(document.activeElement).toBe(full);
    expect(full.getAttribute("aria-checked")).toBe("true");
    expect(layout.value.items).toEqual([]);
    expect(route.value).toBe("home");
    nothingChanged();
  });

  it("shows only its empty words, with adding by hand in a closed fold that still works", async () => {
    await mountSettings();
    expect(root.querySelector('[role="tab"]')).toBeNull();
    expect(root.querySelector(".tl-foot")?.hasAttribute("hidden")).toBe(true);
    const fold = () => must(root.querySelector<HTMLDetailsElement>('details[data-more="trust-more"]'));
    expect(fold().open).toBe(false);
    act(() => { must([...fold().querySelectorAll("button")].find((b) => b.textContent === "Add a permission")).click(); });
    expect(fold().open).toBe(true);
    expect(fold().querySelector("fieldset.tl-add")).not.toBeNull();
    nothingChanged();
  });

  it("lands on the first mode when none reads as picked", () => {
    act(() => {
      render(h("div", null, h(SettingGroup, { id: "agent-mode" },
        AGENT_MODES.map((m) => h(Choice, { key: m.value, name: m.value, selected: false, title: m.title, onClick: () => picked(m.value) }))),
        h("span", { id: "from" })), root);
    });
    openAgentMode(root.querySelector("#from"));
    expect(document.activeElement).toBe(root.querySelector('[data-name="ask"]'));
    expect(layout.value.items).toEqual([]);
    expect(picked).not.toHaveBeenCalled();
  });

  it("opens Settings at Default mode when no such group is on screen", async () => {
    act(() => { render(ledger(), root); });
    await flush(); await flush();
    act(() => { must(button("Open the agent’s mode")).click(); });
    expect(route.value).toBe("settings");
    expect(layout.value.items[0]).toMatchObject({ viewId: "settings", params: { section: "agent", row: "agent-mode" } });
    nothingChanged();
  });

  it("is offered only while the list of permissions is empty", async () => {
    lines = [line("rule:m1"), line("rule:b1", { decision: "deny", action: "mail.delete.v1", kind: "delete" })];
    await mountSettings();
    expect(root.querySelectorAll("li.tl-row:not(.static)").length).toBe(1);
    expect(button("Open the agent’s mode")).toBeUndefined();
    act(() => { tab("Blocked").click(); });
    await flush();
    expect(button("Open the agent’s mode")).toBeUndefined();
    // An empty Blocks list is not the empty ledger: the agent's mode says nothing about blocks.
    lines = [line("rule:m1")];
    act(() => { render(null, root); });
    await mountSettings();
    act(() => { tab("Blocked").click(); });
    await flush();
    expect(root.textContent).toContain("Nothing is blocked.");
    expect(button("Open the agent’s mode")).toBeUndefined();
    nothingChanged();
  });

  it("does what a pane's sheet asks, and never reaches Settings behind it", async () => {
    lines = [line("rule:m1")];
    const openMode = vi.fn();
    act(() => { render(h("div", null, modeGroup(), ledger({ forApp: NOTES, openMode })), root); });
    await flush(); await flush();
    expect(root.textContent).toContain("Nothing yet for Notes");
    act(() => { must(button("Open the agent’s mode")).click(); });
    expect(openMode).toHaveBeenCalledTimes(1);
    expect(must(root.querySelector('[data-setting="agent-mode"]')).classList.contains("set-flash")).toBe(false);
    expect(layout.value.items).toEqual([]);
    nothingChanged();
  });
});
