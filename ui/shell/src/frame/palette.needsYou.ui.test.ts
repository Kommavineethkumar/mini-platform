// @vitest-environment happy-dom
// "What needs me" in the launcher: what waits is listed in place, opened by Return, dealt with from the Actions menu by the inbox's own
// paths, and never read, allowed or refused by being listed.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import type { ApprovalRequest, OrgNotification } from "@mini/types";
import { api } from "../api/client";
import { dispatchPalettePayload, paletteSession } from "../state/desktopBridge";
import { presenting } from "../state/audience";
import { inboxError, inboxItems, inboxLoading, inboxOpen } from "../state/inbox";
import { answers, resetAnswersForTests } from "../state/inboxAnswer";
import { toItems } from "../state/inboxLogic";
import { mutes } from "../state/inboxMutes";
import { snoozes } from "../state/inboxSnoozes";
import { apps, contexts, layout, paletteOpen, pendingRequests, reviewRequestId, toasts } from "../state/store";
import { must } from "../testSupport";
import { Palette } from "./Palette";

const TASK = { id: "teamboard.task.create.v1", appId: "dev.mini.teamboard", appName: "Board", title: "Add a task", sideEffect: "local", input: { type: "object", properties: {} } };
vi.mock("../state/desktopBridge", async (orig) => ({ ...(await orig<typeof import("../state/desktopBridge")>()), dispatchPalettePayload: vi.fn(), closeFloatingPalette: vi.fn() }));

const T0 = new Date(2026, 11, 24, 11, 20).getTime(), MIN = 60_000;
const said = (id: string, minutes: number, more: object = {}) => ({ id, kind: "message", conversationId: `c_${id}`, messageId: `m_${id}`, title: id, body: "@{user:u} can you send the deck", sender: "Ana", workspaceId: null, projectId: null, createdAt: T0 - minutes * MIN, readAt: null, ...more }) as unknown as OrgNotification;
const request = (id: string, minutes: number) => ({ id, kind: "action", status: "pending", routedTo: "user", actor: { kind: "agent", appId: "dev.mini.agent", runId: "r" }, action: "mail.send.v1", summary: `Send ${id} to Ben`, createdAt: T0 - minutes * MIN, expiresAt: T0 + 5 * MIN }) as unknown as ApprovalRequest;

let root: HTMLElement, kept: Record<string, unknown>;
const flush = async (ms = 0) => { await act(async () => { await new Promise((r) => setTimeout(r, ms)); }); };
const field = () => must(root.querySelector<HTMLInputElement>('.pal-root [role="combobox"]'));
const rows = () => [...root.querySelectorAll<HTMLElement>('[data-group="launcher:needs"] [role="option"]')];
const title = (el: Element | null | undefined) => el?.querySelector(".a")?.textContent ?? "";
const heading = () => root.querySelector('[data-group="launcher:needs"] .pal-sec')?.textContent;
const key = async (k: string, o: KeyboardEventInit = {}) => { await act(async () => { must(document.activeElement).dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true, ...o })); }); await flush(); };
const type = async (v: string) => { const el = field(); el.value = v; await act(async () => { el.dispatchEvent(new Event("input", { bubbles: true })); }); await flush(20); };
const open = async (typed: string, props: { standalone?: boolean } = {}) => { act(() => render(h(Palette, props), root)); await flush(); await type(typed); };
const goTo = async (name: string) => { for (let i = 0; i < 20 && title(root.querySelector('[role="option"][aria-selected="true"]')) !== name; i++) await key("ArrowDown"); };
const acts = () => [...root.querySelectorAll<HTMLElement>(".lp-act")];
const pick = async (name: string) => { await act(async () => { must(acts().find((x) => x.querySelector(".t")?.textContent === name) ?? null).click(); }); await flush(30); };
const posts = () => vi.mocked(api.portal).mock.calls.filter((c) => c[1] !== "GET").map((c) => String(c[2]));
const notes = (...n: OrgNotification[]) => { inboxItems.value = toItems("a", "o", "Acme", n); };

beforeEach(() => {
  vi.useFakeTimers({ now: T0, toFake: ["Date"] });
  vi.stubGlobal("fetch", vi.fn(() => new Promise(() => {})));
  kept = {};
  vi.spyOn(api, "actions").mockResolvedValue([TASK] as never);
  vi.spyOn(api, "coreSettings").mockImplementation(async () => kept);
  vi.spyOn(api, "saveCoreSettings").mockImplementation((async (s: Record<string, unknown>) => { kept = { ...kept, ...s }; }) as never);
  vi.spyOn(api, "portal").mockResolvedValue({} as never);
  vi.spyOn(api, "invoke").mockResolvedValue({ status: "ok", invocation: "i", output: {} } as never);
  vi.spyOn(api, "decide").mockResolvedValue({} as never);
  contexts.value = { local: [], active: { account: "a", org: "o" }, accounts: [{ id: "a", portalUrl: "", user: { id: "u", email: "", name: "U" }, orgs: [{ id: "o", name: "Acme", role: "member", workspaces: [] }] }] } as never;
  apps.value = [{ id: "dev.mini.agent", enabled: true, scope: { kind: "local" }, manifest: { name: "Agent", category: "agent", capabilities: [], entry: { ui: "index.html" }, views: [{ id: "main", title: "Agent", slots: ["pane"] }] } }] as never;
  layout.value = { mode: 1, items: [] }; toasts.value = []; presenting.value = false; reviewRequestId.value = null;
  paletteSession.value = { shown: true, locked: false, seq: 1 }; paletteOpen.value = true;
  root = document.createElement("div"); document.body.appendChild(root);
});
afterEach(() => {
  act(() => render(null, root)); root.remove();
  paletteOpen.value = false; inboxOpen.value = false; inboxItems.value = []; inboxError.value = null; inboxLoading.value = false; pendingRequests.value = []; snoozes.value = []; mutes.value = []; contexts.value = null; apps.value = []; toasts.value = []; presenting.value = false; reviewRequestId.value = null;
  resetAnswersForTests(); vi.useRealTimers(); vi.restoreAllMocks(); vi.clearAllMocks(); vi.unstubAllGlobals();
});

describe("what needs me", () => {
  it("lists what waits with who and since when, counts it in the heading, and marks nothing as read", async () => {
    notes(said("Launch plan", 5)); pendingRequests.value = [request("report", 4)];
    await open("what needs me");
    expect(heading()).toBe("Needs you · 2");
    expect(rows().map(title)).toEqual(["Send report to Ben", "Ana asked you in Launch plan"].map((t, i) => (i ? expect.stringMatching(/^Ana .+ Launch plan$/) : t)));
    expect(rows()[0]?.textContent).toContain("Waiting 4 min");
    expect(rows()[1]?.textContent).toContain("5 min ago");
    await key("ArrowDown");
    expect(posts()).toEqual([]);
    expect(inboxItems.value[0]?.note.readAt).toBeNull();
  });
  it("opens a request's own card, and offers no yes or no", async () => {
    pendingRequests.value = [request("report", 4)];
    await open("approvals"); await goTo("Send report to Ben");
    await key("k", { ctrlKey: true });
    expect(acts().map((a) => a.querySelector(".t")?.textContent)).toEqual(["Review it", "See all requests"]);
    await pick("Review it");
    expect([reviewRequestId.value, paletteOpen.value]).toEqual(["report", false]);
    expect(api.decide).not.toHaveBeenCalled();
  });
  it("lets no held Return go on to the card's own buttons", async () => {
    pendingRequests.value = [request("report", 4)];
    await open("what needs me"); await key("Enter");
    const card = document.createElement("button"), pressed = vi.fn();
    card.addEventListener("keydown", pressed); root.appendChild(card);
    const down = (repeat: boolean) => card.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", repeat, bubbles: true, cancelable: true }));
    expect([reviewRequestId.value, down(true), pressed.mock.calls.length]).toEqual(["report", false, 0]);
    window.dispatchEvent(new KeyboardEvent("keyup", { key: "Enter" }));
    expect([down(false), pressed.mock.calls.length]).toEqual([true, 1]);
  });
  it("marks as read, and stays open on what is next", async () => {
    notes(said("One", 1), said("Two", 2));
    await open("mentions");
    await key("k", { ctrlKey: true }); await pick("Mark as read");
    expect(posts()).toEqual([expect.stringMatching(/notifications\/One\/read$/)]);
    expect([rows().length, heading(), paletteOpen.value]).toEqual([1, "Mentions · 1", true]);
  });
  it("puts one off and mutes, each with the inbox's own Undo", async () => {
    notes(said("One", 1), said("Two", 2));
    await open("mentions");
    await key("k", { ctrlKey: true }); await pick("Remind me later…"); await pick("In an hour");
    expect(rows()).toHaveLength(1);
    expect(toasts.value.at(-1)).toMatchObject({ text: expect.stringMatching(/^Snoozed One until/), action: "Undo" });
    await act(async () => { toasts.value.at(-1)?.onAction?.(); }); await flush(20);
    expect(rows()).toHaveLength(2);
    await key("k", { ctrlKey: true }); await pick("Mute…"); await pick("Mute this conversation");
    expect(rows()).toHaveLength(1);
    expect(toasts.value.at(-1)).toMatchObject({ action: "Undo" });
  });
  it("opens the inbox's reply box for a reply, and sends nothing itself", async () => {
    notes(said("One", 1));
    await open("mentions");
    await key("k", { ctrlKey: true }); await pick("Reply to Ana");
    expect([inboxOpen.value, paletteOpen.value]).toEqual([true, false]);
    expect([...answers.value.values()].map((a) => a.open)).toEqual([true]);
    expect(posts()).toEqual([]);
  });
  it("offers what was asked as a task, filled in for the person to add", async () => {
    notes(said("One", 1));
    await open("mentions");
    await key("k", { ctrlKey: true }); await pick("Make it a task on the board…"); await flush(50);
    expect([...root.querySelectorAll<HTMLInputElement>("input, textarea")].map((i) => i.value).join("|")).toContain("can you send the deck");
    expect(api.invoke).not.toHaveBeenCalledWith(expect.objectContaining({ action: TASK.id }));
  });
  it("shows eight, then the rest when asked", async () => {
    notes(...Array.from({ length: 11 }, (_, i) => said(`N${i}`, i + 1)));
    await open("what needs me?");
    expect([rows().length, title(rows().at(-1)), heading()]).toEqual([9, "Show 3 more", "Needs you · 11"]);
    await goTo("Show 3 more"); await key("Enter");
    expect(rows()).toHaveLength(11);
  });
  it("says one calm line when nothing waits, and does not say it before the inbox is read", async () => {
    await open("what needs me");
    expect(rows().map(title)).toEqual(["Nothing needs you right now"]);
    await act(async () => { inboxLoading.value = true; });
    expect(rows().map(title)).toEqual(["Looking…"]);
    await act(async () => { inboxLoading.value = false; inboxError.value = "Offline"; });
    expect(rows().map(title)).toEqual(["Mini cannot read your team's inbox now"]);
  });
  it("keeps Return on the inbox for the word itself", async () => {
    notes(said("One", 1));
    await open("inbox");
    expect(title(rows()[0])).toBe("Open inbox");
    expect(rows()).toHaveLength(2);
    await key("Enter"); await flush(20);
    expect([inboxOpen.value, posts()]).toEqual([true, []]);
  });
  it("keeps names and words off the screen while presenting", async () => {
    notes(said("Secret plan", 1)); presenting.value = true;
    await open("what needs me");
    expect(rows().map(title)).toEqual(["1 thing waits for you"]);
    expect(root.textContent).not.toMatch(/Secret|Ana|deck/);
  });
  it("adds nothing before anything is typed, nor for a search", async () => {
    notes(said("One", 1));
    await open("");
    expect(rows()).toEqual([]);
    await type("inbox zero");
    expect(rows()).toEqual([]);
  });
  it("shows nothing of it while Mini is locked", async () => {
    notes(said("One", 1)); paletteSession.value = { shown: true, locked: true, seq: 2 };
    await open("what needs me", { standalone: true });
    expect(root.textContent).not.toContain("One");
  });
  it("leads to the inbox in Mini's window from the floating launcher, which follows none of it", async () => {
    notes(said("One", 1));
    await open("what needs me", { standalone: true });
    expect(rows().map(title)).toEqual(["Open inbox"]);
    await key("Enter");
    expect(dispatchPalettePayload).toHaveBeenCalledWith({ kind: "command", command: "openInbox" });
  });
});
