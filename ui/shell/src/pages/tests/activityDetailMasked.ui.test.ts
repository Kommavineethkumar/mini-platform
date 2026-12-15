// @vitest-environment happy-dom
// Round two hundred and sixty-six: Activity's event sheet shows its Detail, its "Why it did not work" card (Pre-mended) and
// its call line (Copy as call) with a card or routing number masked, as its heading has been since round two hundred and
// thirty-three. The search still finds a row by a number's full digits, and by the masked words shown; the event, Export
// JSON and Copy are as written.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render, type ComponentChild } from "preact";
import { act } from "preact/test-utils";
import type { ActionInfo, ActivityEvent, Rule } from "@mini/types";
import { api } from "../../api/client";
import { confirmDlg } from "../../state/store";
import { ActivityPage } from "../activity";
import { AgentAccess } from "../settings/AgentAccess";
import { McpServers } from "../settings/McpServers";
import type { McpServer } from "../settings/mcpServersModel";
import { applyFilter, callLineShown, eventDetailShown, exportPayload, whyShown } from "../activity/logic";
import { whyFailed } from "../activity/whyFailed";
import type { PageProps } from "../common/shell";
import { labCopyCall, labPremended, resetLabsForTest } from "../../state/labs";
import { callsToggled } from "../../frame/callView";

const FULL = ["4242 4242", "4242424242424242", "4242-4242", "021000021", "021 000 021", "5555 5555"];
const noDigits = (text: string, what: string) => { for (const full of FULL) expect(text, `${what}: ${full}`).not.toContain(full); };

const AGENT = { kind: "agent", runId: "run_1", appId: "dev.mini.agent" } as const;
const PAID = (o: Partial<ActivityEvent> = {}): ActivityEvent => ({
  id: "e1", at: Date.now() - 60_000, actor: AGENT, kind: "action.invoke", appId: "dev.mini.pay", action: "pay.card.v1",
  summary: "Paid card 4242 4242 4242 4242 for the ferry", result: "ok",
  detail: { input: { card: "4242 4242 4242 4242", note: "Ferry to Harbour, routing 021000021", amount: 22, raw: 4242424242424242 }, token: "abc", order: "2026-12-10" },
  ...o,
});
const FAILED = (): ActivityEvent => PAID({
  id: "e2", result: "error", summary: "Pay failed",
  detail: { error: { code: "invalid_input", message: "The card 4242 4242 4242 4242 was declined" } },
});

describe("what the sheet's Detail, its why card and its call line show", () => {
  it("masks each card and routing number in the Detail, hides secrets as before, and leaves the event as written", () => {
    const e = PAID();
    const before = structuredClone(e);
    const shown = eventDetailShown(e);
    expect(JSON.parse(shown)).toEqual({
      input: { card: "•••• 4242", note: "Ferry to Harbour, routing •••••• 021", amount: 22, raw: "•••• 4242" },
      token: "[hidden]", order: "2026-12-10",
    });
    noDigits(shown, "detail");
    expect(eventDetailShown({ detail: undefined })).toBe("{}");
    expect(e).toEqual(before);
  });

  it("masks the host's own words on the why card, its Details included, and keeps Mini's own words", () => {
    const w = whyFailed(FAILED());
    expect(w).toBeDefined();
    if (!w) return;
    expect(w.happened).toContain("4242 4242 4242 4242");
    const shown = whyShown(w);
    expect(shown.happened).toBe("The card •••• 4242 was declined.");
    expect(shown.details).toBe("invalid_input: The card •••• 4242 was declined");
    expect(shown.safe).toBe(w.safe);
    expect(shown.todo).toBe(w.todo);
    expect(w.happened).toContain("4242 4242 4242 4242");
    expect(whyShown({ happened: "No model was connected." })).toEqual({ happened: "No model was connected." });
  });

  it("masks a number in a call line, and leaves a line of placeholders as it is", () => {
    expect(callLineShown(`mini call pay.card.v1 '{"card":"<4242 4242 4242 4242|other>"}'`)).toBe(`mini call pay.card.v1 '{"card":"<•••• 4242|other>"}'`);
    const plain = `mini call notes.tag.v1 '{"note":"<note>","color":"<red|blue>"}'`;
    expect(callLineShown(plain)).toBe(plain);
  });

  it("the search finds a row by a number's full digits, and by the masked words the screen shows", () => {
    const list = [PAID(), PAID({ id: "e3", summary: "Read a note", detail: { note: "nothing here" } })];
    const find = (q: string) => applyFilter(list, { actor: "all", app: "", q, range: "90d" }).map((e) => e.id);
    expect(find("4242 4242 4242 4242")).toEqual(["e1"]);
    expect(find("021000021")).toEqual(["e1"]);
    expect(find("card •••• 4242 for")).toEqual(["e1"]);
    expect(find("routing •••••• 021")).toEqual(["e1"]);
    expect(find("nothing here")).toEqual(["e3"]);
    expect(find("abc")).toEqual([]);
  });

  it("Export JSON keeps the log as written", () => {
    const body = exportPayload([PAID()], {}).body;
    expect(body).toContain("4242 4242 4242 4242");
    expect(body).toContain("Ferry to Harbour, routing 021000021");
  });
});

let root: HTMLElement;
beforeEach(() => { root = document.createElement("div"); document.body.appendChild(root); });
afterEach(() => { act(() => { render(null, root); }); root.remove(); resetLabsForTest(); callsToggled.value = false; vi.restoreAllMocks(); });

const flush = async () => { await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); };
const mount = async (vnode: ComponentChild) => { act(() => { render(vnode, root); }); for (let i = 0; i < 6; i++) await flush(); };
const PAY = {
  appId: "dev.mini.pay", appName: "Pay", id: "pay.card.v1", title: "Pay by card", sideEffect: "external", handler: "worker",
  input: { type: "object", required: ["card"], properties: { card: { enum: ["4242 4242 4242 4242", "other"] } } },
} as unknown as ActionInfo;
const page = async (events: ActivityEvent[], open: string) => {
  vi.spyOn(api, "activity").mockResolvedValue(events as never);
  vi.spyOn(api, "activityStats").mockResolvedValue({ days: [], totals: {} } as never);
  vi.spyOn(api, "agents").mockResolvedValue([] as never);
  vi.spyOn(api, "actions").mockResolvedValue([PAY] as never);
  const props = { navigate: vi.fn(), openApp: () => {}, toast: () => {}, params: { id: open } } as unknown as PageProps;
  await mount(h(ActivityPage, props));
};
const sheet = () => [...document.querySelectorAll<HTMLElement>("[role=dialog]")].find((d) => d.textContent?.includes("Make a rule"));

describe("Activity's event sheet", () => {
  it("shows the Detail with no card or routing number, and the event is unchanged", async () => {
    const events = [PAID()];
    const before = structuredClone(events);
    await page(events, "e1");
    const s = sheet();
    expect(s?.textContent).toContain("Detail");
    expect(s?.querySelector("pre")?.textContent).toContain(`"card": "•••• 4242"`);
    expect(s?.querySelector("pre")?.textContent).toContain(`"token": "[hidden]"`);
    noDigits(s?.textContent ?? "", "sheet");
    expect(events).toEqual(before);
  });

  it("with Pre-mended on, the why card's words and Details show no card number", async () => {
    labPremended.value = true;
    await page([FAILED()], "e2");
    const card = document.querySelector<HTMLElement>("[data-why]");
    expect(card?.textContent).toContain("The card •••• 4242 was declined.");
    noDigits(sheet()?.textContent ?? "", "why card");
  });

  it("with Copy as call on, the call line shows masked in the list and on the sheet, and Copy copies it as written", async () => {
    labCopyCall.value = true;
    callsToggled.value = true;
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });
    await page([PAID()], "e1");
    const listLine = document.querySelector("[data-testid='activity-call-line']")?.textContent;
    expect(listLine).toBe(`mini call pay.card.v1 '{"card":"<•••• 4242|other>"}'`);
    const box = document.querySelector<HTMLElement>("[data-testid='activity-call']");
    expect(box?.querySelector("code")?.textContent).toBe(listLine);
    noDigits(root.textContent ?? "", "list");
    noDigits(sheet()?.textContent ?? "", "sheet");
    act(() => { box?.querySelector<HTMLButtonElement>("button")?.click(); });
    await flush();
    expect(writeText).toHaveBeenCalledWith(`mini call pay.card.v1 '{"card":"<4242 4242 4242 4242|other>"}'`);
  });
});

// "Make a rule…" leads to Agent and access. Its rule rows, like the MCP server rows beside it, delete only after a danger
// confirmation that names the act; nothing reaches the host until the person confirms.
describe("Settings row menus confirm before deleting", () => {
  afterEach(() => { confirmDlg.value = null; });
  const props = () => ({ navigate: vi.fn(), openApp: () => {}, toast: vi.fn() }) as unknown as PageProps;
  const pick = async (menu: string, item: string) => {
    act(() => { root.querySelector<HTMLButtonElement>(`button[aria-label="${menu}"]`)?.click(); });
    await flush();
    const el = [...document.querySelectorAll<HTMLElement>("[role=menuitem], button")].find((b) => b.textContent?.trim() === item);
    expect(el, item).toBeTruthy();
    act(() => { el?.click(); });
    await flush();
  };

  it("Delete… on a rule asks first, and deletes only once confirmed", async () => {
    const rule: Rule = { id: "r1", actorKind: "agent", actionPattern: "mail.send.v1", where: "*", decision: "allow", source: "local", createdAt: 1 };
    vi.spyOn(api, "rules").mockResolvedValue([rule]);
    vi.spyOn(api, "coreSettings").mockResolvedValue({} as never);
    vi.spyOn(api, "trust").mockResolvedValue({ lines: [] } as never);
    vi.spyOn(api, "trustLinesSupported").mockResolvedValue(true as never);
    vi.spyOn(api, "settings").mockResolvedValue({} as never);
    const del = vi.spyOn(api, "deleteRule").mockResolvedValue({} as never);
    await mount(h(AgentAccess, props()));
    await pick("Rule mail.send.v1", "Delete…");
    expect(confirmDlg.value?.danger).toBe(true);
    expect(confirmDlg.value?.confirm).toBe("Delete");
    expect(del).not.toHaveBeenCalled();
    await act(async () => { await confirmDlg.value?.run(); });
    expect(del).toHaveBeenCalledWith("r1");
  });

  it("Remove… on an MCP server asks first, and removes only once confirmed", async () => {
    const server = { name: "files", transport: "stdio", command: "files-mcp", env: {}, headers: {}, enabled: true, consented: true, status: "running", sideEffect: "none", tools: [] } as McpServer;
    vi.spyOn(api, "mcpServers").mockResolvedValue({ path: "/tmp/mcp.json", servers: [server] });
    const del = vi.spyOn(api, "mcpDelete").mockResolvedValue({} as never);
    await mount(h(McpServers, props()));
    await pick("Server files", "Remove…");
    expect(confirmDlg.value?.danger).toBe(true);
    expect(confirmDlg.value?.confirm).toBe("Remove");
    expect(del).not.toHaveBeenCalled();
    await act(async () => { await confirmDlg.value?.run(); });
    expect(del).toHaveBeenCalledWith("files");
  });
});
