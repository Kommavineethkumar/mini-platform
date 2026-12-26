// @vitest-environment happy-dom
// The inbox's Agents tab: agent work grouped by Needs you, Working and Finished; j and k walk the rows like the arrow keys,
// d declines a request and nothing allows one by key; none of it reacts while someone is typing.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { markActed } from "@mini/kit";
import type { ApprovalRequest } from "@mini/types";
import { inboxOpen } from "../state/inbox";
import type { ShellApp } from "../api/client";
import { apps, contexts, islands, pendingRequests, reviewRequestId } from "../state/store";
import { finishedRuns, openAgentsInbox } from "../state/agentAttention";
import { FrameInbox } from "./Inbox";
import { must } from "../testSupport";

const decided = vi.hoisted(() => vi.fn(async () => ({})));
vi.mock("../api/client", async (orig) => ({ ...(await orig<typeof import("../api/client")>()), decideShown: decided }));
vi.mock("../state/inbox", async (orig) => ({ ...(await orig<typeof import("../state/inbox")>()), wireInbox: vi.fn(), refreshInbox: vi.fn(async () => {}) }));

const app = (id: string, name: string, category: string) => ({ id, enabled: true, manifest: { id, name, category, views: [] } }) as unknown as ShellApp;
const request = (id: string, appId: string, createdAt: number, kind = "action") =>
  ({ id, kind, actor: { kind: "agent", appId }, summary: `Run ${id}`, risk: "low", status: "pending", createdAt, expiresAt: createdAt + 1e6, detail: {}, limits: {}, routedTo: "" }) as unknown as ApprovalRequest;

let root: HTMLElement;
const panel = () => document.querySelector<HTMLElement>('[role="dialog"][aria-label="Inbox"]');
const rows = () => [...document.querySelectorAll<HTMLElement>("[data-inbox-row]")];
/** With a team the inbox has two tabs, Team and Agents. */
const team = () => act(() => { contexts.value = { local: [], accounts: [{ id: "acct_1", portalUrl: "https://p.example", user: { id: "u", email: "u@example.com", name: "U" }, orgs: [{ id: "org_1", name: "Org", role: "member", workspaces: [{ id: "acct_1/ws_1", name: "Design", role: "member", projects: [] }] }] }], active: { account: "acct_1", org: "org_1", workspace: "acct_1/ws_1" } } as never; });
const press = (key: string, target: Element = must(document.activeElement), init: KeyboardEventInit = {}) => {
  const ev = new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true, ...init });
  act(() => { target.dispatchEvent(ev); });
  return ev;
};

beforeEach(() => {
  root = document.createElement("div");
  document.body.appendChild(root);
  apps.value = [app("dev.mini.agent", "Mini Agent", "agent"), app("dev.mini.notes", "Notes", "productivity")];
  pendingRequests.value = [request("r1", "dev.mini.agent", 1), request("q1", "dev.mini.agent", 2, "question")];
  islands.value = { "dev.mini.agent": { appId: "dev.mini.agent", kind: "working", text: "Reading files", at: 3 }, "dev.mini.notes": { appId: "dev.mini.notes", kind: "working", text: "Syncing", at: 3 } };
  finishedRuns.value = [];
  reviewRequestId.value = null;
  decided.mockClear();
  act(() => render(h(FrameInbox, {}), root));
  act(() => { inboxOpen.value = true; });
});
afterEach(() => {
  act(() => { inboxOpen.value = false; render(null, root); });
  root.remove();
  pendingRequests.value = []; islands.value = {}; apps.value = []; contexts.value = null;
});

it("shows the agents alone with no team, without tabs, and groups the rows", () => {
  const groups = [...must(panel()).querySelectorAll("h3.inbox-group")].map((n) => n.textContent);
  expect(groups).toEqual(["Needs you", "Working"]);
  expect(rows().map((r) => r.dataset.inboxRow)).toEqual(["request/r1", "request/q1", "app/dev.mini.agent"]);
  expect(must(panel()).textContent).not.toContain("Syncing");
  expect(must(panel()).querySelector('[role="tab"]')).toBeNull();
});

it("walks the rows with j and k like the arrow keys, and ignores them while typing", () => {
  expect(document.activeElement).toBe(rows()[0]);
  press("j");
  expect(document.activeElement).toBe(rows()[1]);
  press("k");
  expect(document.activeElement).toBe(rows()[0]);
  press("j", rows()[0], { ctrlKey: true });
  expect(document.activeElement).toBe(rows()[0]);
  const field = document.createElement("input");
  must(panel()).appendChild(field);
  field.focus();
  const ev = press("j", field);
  expect(ev.defaultPrevented).toBe(false);
  expect(document.activeElement).toBe(field);
});

it("declines a request with d, and has no key that allows one", async () => {
  press("a");
  press("A");
  press("y");
  expect(decided).not.toHaveBeenCalled();
  press("d");
  await act(async () => { await Promise.resolve(); });
  expect(decided).toHaveBeenCalledTimes(1);
  expect(decided).toHaveBeenCalledWith(expect.objectContaining({ id: "r1" }), "deny");
});

it("never declines a question or a working row with d", () => {
  press("j");
  press("d");
  press("j");
  press("d");
  expect(decided).not.toHaveBeenCalled();
});

it("opens a request's review on Enter instead of answering it", () => {
  press("Enter");
  expect(reviewRequestId.value).toBe("r1");
  expect(decided).not.toHaveBeenCalled();
  expect(panel()).toBeNull();
});

it("keeps a finished run in the list after the island has let it go", () => {
  act(() => { finishedRuns.value = [{ appId: "dev.mini.notes", text: "", at: 9 }]; islands.value = {}; });
  expect(must(panel()).textContent).toContain("Finished");
  const done = rows().find((r) => r.dataset.inboxRow === "done/dev.mini.notes");
  expect(done).toBeTruthy();
  act(() => { must(done).querySelector<HTMLButtonElement>("button:last-child")?.click(); });
  expect(finishedRuns.value).toEqual([]);
});

it("answers a fast double d once", async () => {
  // A fresh id: the guard for r1 is still held by the earlier test, whose host refresh never answers here.
  act(() => { pendingRequests.value = [request("r9", "dev.mini.agent", 1)]; });
  act(() => { must(rows()[0]).focus(); });
  expect(document.activeElement).toBe(rows()[0]);
  press("d");
  press("d");
  await act(async () => { await Promise.resolve(); });
  expect(decided).toHaveBeenCalledTimes(1);
  expect(decided).toHaveBeenCalledWith(expect.objectContaining({ id: "r9" }), "deny");
});

it("moves from the tab strip into the rows with ArrowDown and j", () => {
  team();
  act(() => { openAgentsInbox(); });
  const tab = must(must(panel()).querySelector<HTMLElement>('[role="tab"][aria-selected="true"]'));
  tab.focus();
  press("ArrowDown", tab);
  expect(document.activeElement).toBe(rows()[0]);
  tab.focus();
  press("j", tab);
  expect(document.activeElement).toBe(rows()[0]);
});

it("opens on the Agents tab when asked, also while the inbox is showing Team", () => {
  team();
  act(() => { openAgentsInbox(); });
  act(() => { must(panel()).querySelector<HTMLElement>('[role="tab"][aria-selected="false"]')?.click(); });
  expect(must(panel()).querySelector('[role="tab"][aria-selected="true"]')?.textContent).toBe("Team");
  act(() => { openAgentsInbox(); });
  expect(must(panel()).querySelector('[role="tab"][aria-selected="true"]')?.textContent).toBe("Agents · 2");
  act(() => { inboxOpen.value = false; });
  act(() => { openAgentsInbox(); });
  expect(inboxOpen.value).toBe(true);
  expect(must(panel()).querySelector('[role="tab"][aria-selected="true"]')?.textContent).toBe("Agents · 2");
});

it("a declined row fades where it stood, and its picture is no row: the keyboard goes to the next one", async () => {
  const plays = HTMLElement.prototype as unknown as { animate?: unknown };
  const had = plays.animate;
  plays.animate = () => ({ cancel() {}, onfinish: null, oncancel: null });
  const place = vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockReturnValue({ x: 0, y: 10, left: 0, top: 10, right: 300, bottom: 50, width: 300, height: 40, toJSON: () => ({}) });
  try {
    act(() => { pendingRequests.value = [request("r7", "dev.mini.agent", 1), request("r8", "dev.mini.agent", 2)]; });
    markActed();
    act(() => { pendingRequests.value = [request("r8", "dev.mini.agent", 2)]; });
    const gone = must([...document.querySelectorAll("[data-exit]")].find((el) => el.textContent?.includes("Run r7")));
    expect(gone.hasAttribute("inert")).toBe(true);
    press("Home", must(rows().find((r) => !r.closest("[data-exit]"))));
    expect((document.activeElement as HTMLElement).dataset.inboxRow).toBe("request/r8");
    expect(document.activeElement?.closest("[data-exit]")).toBeNull();
  } finally { place.mockRestore(); plays.animate = had; }
});
