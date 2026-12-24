// @vitest-environment happy-dom
// Round two hundred and thirty-five: the pane's View options row "Trust ledger for <app>" for an app with no actions of its own.
// Round two hundred and eight offered the row only from the lines the pane headers read for the leash beads, and a header of an
// app with no actions never read them, so an app whose only lines are its own grant (or a `gallery.*` or `*` line) had no row
// unless another pane had read the ledger. Now, while What it can touch is on, that app's split pane's header asks for the same
// lines; with the switch off, alone on the stage or for an app with actions of its own (the beads already read), nothing new is read.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import type { TrustLine as HostTrustLine } from "@mini/types";
import { api } from "../api/client";
import { labTouch, resetLabsForTest } from "../state/labs";
import { apps, layout, rulesTick, titles, winW } from "../state/store";
import type { ViewItem } from "../state/layout";
import { stopPaneLeash } from "./PaneLeash";
import { PaneTouchMenuItem, PaneTouchMount, paneTrustFor, paneTrustLines, sheetListsLine } from "./PaneTouch";
// Loaded up front, so the sheet PaneTouchMount loads lazily is ready when the row is pressed.
import "./PaneTrustSheet";
import { PaneHeader } from "./Panes";

const APP = "dev.mini.gallery";
const MAIL = "dev.mini.mail";
const NOW = Date.now();
const DAY = 86_400_000;
const gallery = { id: APP, manifest: { id: APP, name: "Gallery", version: "1.0.0", views: [{ id: "main", title: "Gallery", slots: ["pane"] }], actions: [] } };
const mail = { id: MAIL, manifest: { id: MAIL, name: "Mail", version: "1.0.0", views: [{ id: "main", title: "Mail", slots: ["pane"] }], actions: [{ id: "mail.send.v1" }] } };
const pane = (id: string, appId: string): ViewItem => ({ id, appId, viewId: "main", slot: "pane" }) as unknown as ViewItem;
const item = pane("g1", APP);

const line = (id: string, o: Partial<HostTrustLine> = {}): HostTrustLine => ({
  id, ref: { store: "rule", id: id.split(":")[1] ?? id }, source: "you", decision: "allow", who: { kind: "agent", name: "the agent" }, kind: "send",
  action: "mail.send.v1", where: "*", whereLabel: "Anywhere", scope: { kind: "everywhere", label: "Everywhere" }, risk: "medium",
  givenAt: NOW - 3 * DAY, expiresAt: NOW + 20 * DAY, endsWith: "time", revocable: "now", status: "active", ...o,
});
/** The access Gallery holds from a yes the person gave it: the only line its sheet lists. */
const grant = line("grant:g1", { ref: { store: "grant", id: "g1" } as never, who: { kind: "app", name: "Gallery", id: APP } as never, action: "cap:fs.read", risk: "low" });

let root: HTMLElement;
let ledger: HostTrustLine[];
let savedLayout: typeof layout.value;
let savedW: number;
let revoke: ReturnType<typeof vi.fn>;
let restore: ReturnType<typeof vi.fn>;

beforeEach(() => {
  root = document.createElement("div"); document.body.appendChild(root);
  resetLabsForTest();
  labTouch.value = true;
  apps.value = [gallery as never, mail as never];
  savedLayout = layout.peek(); savedW = winW.peek();
  winW.value = 1600;
  layout.value = { mode: 2, items: [item, pane("m1", MAIL)] };
  ledger = [grant, line("rule:m1")];
  vi.spyOn(globalThis, "fetch").mockImplementation(async () => new Response(null, { status: 404 }));
  vi.spyOn(api, "rules").mockImplementation(async () => []);
  vi.spyOn(api, "trust").mockImplementation((async () => ({ lines: ledger })) as never);
  vi.spyOn(api, "trustLinesSupported").mockImplementation(async () => true);
  vi.spyOn(api, "settings").mockImplementation((async () => ({})) as never);
  revoke = vi.fn(); restore = vi.fn();
  vi.spyOn(api, "revokeTrust").mockImplementation(revoke as never);
  vi.spyOn(api, "restoreTrust").mockImplementation(restore as never);
});
afterEach(() => {
  act(() => render(null, root)); root.remove();
  stopPaneLeash();
  paneTrustFor.value = null; apps.value = []; titles.value = {};
  layout.value = savedLayout; winW.value = savedW;
  vi.restoreAllMocks(); resetLabsForTest();
});

const must = <T,>(v: T | null | undefined): T => { if (v == null) throw new Error("missing"); return v; };
const flush = async () => { for (let i = 0; i < 6; i++) await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); };
const entry = () => [...root.querySelectorAll<HTMLElement>("[role=menuitem]")].find((b) => b.textContent?.trim() === "What you've allowed in Gallery");
const rows = () => [...document.body.querySelectorAll<HTMLElement>("[data-testid=pane-trust] li.tl-row:not(.static)")].map((r) => r.id);
/** The pane's header (where the lines are asked for) and its View options rows, as the frame draws them. */
const mount = async (at: ViewItem = item) => {
  act(() => render(h("div", null, h(PaneHeader, { item: at }), h(PaneTouchMenuItem, { item: at, onClose: () => {} }), h(PaneTouchMount, {})), root));
  await flush();
};
const reads = () => vi.mocked(api.trust).mock.calls.filter(([o]) => JSON.stringify(o) === JSON.stringify({ includeBlocks: true })).length;

describe("Trust ledger for an app with no actions of its own", () => {
  it("is offered once its split pane has read the lines, and opens the sheet with only its own grant", async () => {
    await mount();
    expect(reads()).toBe(1);
    expect(paneTrustLines.value).toEqual(ledger);
    act(() => { must(entry()).click(); });
    await flush();
    expect(paneTrustFor.value).toEqual({ appId: APP });
    expect(rows()).toEqual(["tl-app-tl-line-grant_g1"]);
    expect(revoke).not.toHaveBeenCalled();
    expect(restore).not.toHaveBeenCalled();
  });

  it("is not offered when no line read reaches it, and reads again when the rules change", async () => {
    ledger = [line("rule:m1")];
    await mount();
    expect(reads()).toBe(1);
    expect(entry()).toBeUndefined();
    ledger = [grant];
    act(() => { rulesTick.value++; });
    await flush();
    expect(reads()).toBe(2);
    expect(entry()).toBeDefined();
  });

  it("reads nothing with the switch off, and stops reading and forgets the lines when it goes off", async () => {
    labTouch.value = false;
    await mount();
    expect(api.trust).not.toHaveBeenCalled();
    expect(paneTrustLines.value).toBeNull();
    expect(entry()).toBeUndefined();
    labTouch.value = true;
    await flush();
    expect(reads()).toBe(1);
    expect(entry()).toBeDefined();
    labTouch.value = false;
    await flush();
    expect(paneTrustLines.value).toBeNull();
    act(() => { rulesTick.value++; });
    await flush();
    expect(reads()).toBe(1);
  });

  it("reads nothing for a view alone on the stage, and gives the want back when the pane closes", async () => {
    layout.value = { mode: 1, items: [item] };
    await mount();
    expect(api.trust).not.toHaveBeenCalled();
    layout.value = { mode: 2, items: [item, pane("m1", MAIL)] };
    await flush();
    expect(reads()).toBe(1);
    act(() => render(null, root));
    await flush();
    expect(paneTrustLines.value).toBeNull();
    act(() => { rulesTick.value++; });
    await flush();
    expect(reads()).toBe(1);
  });

  it("adds no read for an app with actions of its own, whose header already reads the lines for the beads", async () => {
    const m = pane("m1", MAIL);
    await mount(m);
    expect(reads()).toBe(1);
    // The beads' read is kept whatever the switch says, as before.
    labTouch.value = false;
    act(() => { rulesTick.value++; });
    await flush();
    expect(reads()).toBe(2);
  });

  it("counts its own grant and lines for every app or its own name, as the sheet does", () => {
    expect(sheetListsLine(grant, APP, [])).toBe(true);
    expect(sheetListsLine(line("rule:a", { action: "*" }), APP, [])).toBe(true);
    expect(sheetListsLine(line("rule:p", { action: "gallery.*" }), APP, [])).toBe(true);
    expect(sheetListsLine(line("rule:m1"), APP, [])).toBe(false);
    expect(sheetListsLine(line("rule:c", { action: "cap:vault.fill" }), APP, [])).toBe(false);
  });
});
