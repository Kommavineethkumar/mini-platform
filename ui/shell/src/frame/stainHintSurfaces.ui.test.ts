// @vitest-environment happy-dom
// Labs Stain on the shell's own surfaces that list or announce a waiting request before its card is open: the request toast,
// the island's card, and the inbox's Agents tab. Each shows "Carries a value from {site}" only with the lab on (the Agent's
// `labsStain`, followed by state/stainLab.ts) and a request that carries values a page showed; never the value; no button
// changes.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render, type ComponentChildren } from "preact";
import { act } from "preact/test-utils";
import type { ApprovalRequest, MiniEvent } from "@mini/types";
import { api, type ShellApp } from "../api/client";
import { apps, eventTaps, islandOpen, islands, layout, pendingRequests, reviewRequestId } from "../state/store";
import { presenter } from "../state/islandWire";
import { resetStainLabForTest, stainLabOn, wireStainLab } from "../state/stainLab";
import { agentGroups } from "../state/agentAttentionLogic";
import { finishedRuns } from "../state/agentAttention";
import { inboxOpen } from "../state/inbox";
import { requestToasts } from "./Overlays";
import { IslandCard } from "./Island";
import { FrameInbox } from "./Inbox";

vi.mock("../state/inbox", async (orig) => ({ ...(await orig<typeof import("../state/inbox")>()), wireInbox: vi.fn(), refreshInbox: vi.fn(async () => {}) }));

const RAW = "refunds@claims.example";
const SITE = "harbourferries.example";
const HINT = `Carries a value from ${SITE}`;
const AGENT = "dev.mini.agent";
const req = (id: string, detail: unknown, over: Partial<ApprovalRequest> = {}): ApprovalRequest => ({
  id, kind: "action", action: "mail.send.v1", actor: { kind: "agent", runId: "run_1", appId: AGENT }, appId: AGENT, summary: `Send the claim form ${id}`,
  risk: "medium", status: "pending", limits: {}, createdAt: Date.now(), expiresAt: Date.now() + 600_000, routedTo: "user", detail, ...over,
} as ApprovalRequest);
const stained = (id = "s") => req(id, { input: { to: RAW }, stain: { from: [SITE], foundBy: "host", values: [{ kind: "address", value: RAW, at: "to", from: [SITE] }] } });
const plain = (id = "p") => req(id, { input: { to: "me@home.example" } });
const agentApp = { id: AGENT, enabled: true, manifest: { id: AGENT, name: "Agent", category: "agent", views: [] } } as unknown as ShellApp;

let root: HTMLElement;
const flush = async () => { for (let i = 0; i < 4; i++) await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); };
const hints = (el: ParentNode = root) => [...el.querySelectorAll("[data-stain-hint]")].map((x) => x.textContent);
const tap = (ev: Partial<MiniEvent>) => { for (const t of [...eventTaps]) t(ev as MiniEvent); };

beforeEach(() => {
  root = document.createElement("div"); document.body.append(root);
  layout.value = { ...layout.value, items: [] };
  reviewRequestId.value = null;
});
afterEach(async () => {
  await act(() => { render(null, root); });
  root.remove();
  resetStainLabForTest();
  pendingRequests.value = []; apps.value = []; islands.value = {}; finishedRuns.value = [];
  islandOpen.value = false; inboxOpen.value = false;
  vi.restoreAllMocks();
});

describe("following the Stain lab", () => {
  it("reads the Agent's switch only while a waiting request carries Stain values, and follows its changes", async () => {
    const settings = vi.spyOn(api, "settings").mockImplementation(async () => ({ labsStain: true }));
    apps.value = [agentApp];
    pendingRequests.value = [plain()];
    wireStainLab();
    await flush();
    expect(settings).not.toHaveBeenCalled();
    expect(stainLabOn.value).toBe(false);
    pendingRequests.value = [plain(), stained()];
    await flush();
    expect(settings).toHaveBeenCalledWith(AGENT);
    expect(stainLabOn.value).toBe(true);
    tap({ type: "app.settings", appId: AGENT, settings: { labsStain: false } } as never);
    expect(stainLabOn.value).toBe(false);
    tap({ type: "app.settings", appId: AGENT, settings: { labsStain: true } } as never);
    expect(stainLabOn.value).toBe(true);
    // Another app's settings are not the switch.
    tap({ type: "app.settings", appId: "dev.mini.notes", settings: { labsStain: false } } as never);
    expect(stainLabOn.value).toBe(true);
    // No stained request left: off again, and nothing is read.
    pendingRequests.value = [plain()];
    await flush();
    expect(stainLabOn.value).toBe(false);
  });

  it("stays off without the Agent, or when the host can't be asked", async () => {
    const settings = vi.spyOn(api, "settings").mockImplementation(async () => { throw new Error("away"); });
    pendingRequests.value = [stained()];
    wireStainLab();
    await flush();
    expect(settings).not.toHaveBeenCalled();
    apps.value = [agentApp];
    await flush();
    expect(settings).toHaveBeenCalled();
    expect(stainLabOn.value).toBe(false);
  });
});

describe("the request toast", () => {
  const detailOf = async (id: string) => {
    const t = requestToasts().find((x) => x.id === `req:${id}`);
    await act(() => { render(h("div", {}, (t?.detail ?? null) as ComponentChildren), root); });
    return t;
  };

  it("carries the hint for a stained request with the lab on, and no value", async () => {
    pendingRequests.value = [stained(), plain()];
    stainLabOn.value = true;
    const t = await detailOf("s");
    expect(hints()).toEqual([HINT]);
    expect(root.innerHTML).not.toContain(RAW);
    expect(t?.actions?.map((a) => a.label)).toEqual(["Review"]);
    await detailOf("p");
    expect(hints()).toEqual([]);
  });

  it("carries none with the lab off, and the same buttons", async () => {
    pendingRequests.value = [stained()];
    stainLabOn.value = true;
    const on = requestToasts()[0];
    stainLabOn.value = false;
    const off = await detailOf("s");
    expect(off?.detail).toBeUndefined();
    expect(hints()).toEqual([]);
    expect(off?.actions?.map((a) => a.label)).toEqual(on?.actions?.map((a) => a.label));
  });
});

describe("the island's card", () => {
  it("shows the hint under a stained request only with the lab on", async () => {
    pendingRequests.value = [stained(), plain()];
    presenter.value = "builtin";
    islandOpen.value = true;
    stainLabOn.value = true;
    await act(() => { render(h(IslandCard, {}), root); });
    expect(hints()).toEqual([HINT]);
    expect(root.querySelectorAll(".isl-need").length).toBe(2);
    expect(root.innerHTML).not.toContain(RAW);
    await act(() => { stainLabOn.value = false; });
    expect(hints()).toEqual([]);
  });
});

describe("the inbox's Agents tab", () => {
  const groups = (stainLab: boolean) => agentGroups({ requests: [stained(), plain()], entries: [], finished: [], isAgent: () => true, nameOf: () => "Agent", stainLab });

  it("gives a stained request row the hint, in its words and its label, only with the lab on", () => {
    const rows = groups(true)[0]?.rows ?? [];
    expect(rows.map((r) => r.stain)).toEqual([HINT, undefined]);
    expect(rows[0]?.label).toBe(`Agent needs you: Send the claim form s. ${HINT}`);
    expect(rows[0]?.deniable).toBe(true);
    expect(JSON.stringify(rows)).not.toContain(RAW);
    const off = groups(false)[0]?.rows ?? [];
    expect(off.every((r) => r.stain === undefined && !r.label.includes("Carries"))).toBe(true);
  });

  it("draws the hint on the row", async () => {
    apps.value = [agentApp];
    pendingRequests.value = [stained()];
    stainLabOn.value = true;
    await act(() => { render(h(FrameInbox, {}), root); });
    await act(() => { inboxOpen.value = true; });
    expect(hints(document)).toEqual([HINT]);
    expect(document.body.innerHTML).not.toContain(RAW);
    await act(() => { stainLabOn.value = false; });
    expect(hints(document)).toEqual([]);
  });
});
