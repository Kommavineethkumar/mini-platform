// @vitest-environment happy-dom
// AGT-53 and AGT-55: the connect tabs per client, the tool list, and a connected agent's detail panel.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import type { ActionInfo, ActivityEvent, Rule } from "@mini/types";
import { api, type ExternalAgent } from "../../api/client";
import type { PageProps } from "../common/shell";
import { Agents } from "./Agents";
import { CORE_TOOLS } from "./mcp";

let root: HTMLElement;
beforeEach(() => { root = document.createElement("div"); document.body.appendChild(root); });
afterEach(() => { act(() => { render(null, root); }); root.remove(); document.body.innerHTML = ""; vi.restoreAllMocks(); });

const flush = async () => { await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); };
const settle = async () => { for (let i = 0; i < 6; i++) await flush(); };

const CURSOR: ExternalAgent = { id: "ag_cu", name: "Cursor", kind: "cursor", status: "active", createdAt: Date.now() - 86_400_000, lastSeenAt: Date.now() - 60_000 };
const OLD: ExternalAgent = { id: "ag_old", name: "Old bot", kind: "mcp", status: "revoked", createdAt: 1 };
const NOTES = { appId: "dev.mini.notes", appName: "Notes", id: "notes.create.v1", title: "Create a note", sideEffect: "local", handler: "worker" } as unknown as ActionInfo;
const SECRET = "tok_SHOULD_NEVER_SHOW";
const ev = (id: string, o: Partial<ActivityEvent> = {}): ActivityEvent => ({
  id, at: Date.now() - 3_600_000, actor: { kind: "external", agentId: "ag_cu", name: "Cursor" }, kind: "action.invoke", action: "notes.create.v1",
  summary: "Cursor: Create a note", result: "ok", detail: { token: SECRET }, ...o,
});

const mount = async (params: Record<string, unknown> = {}) => {
  vi.spyOn(api, "agents").mockResolvedValue([CURSOR, OLD]);
  const actions = vi.spyOn(api, "actions").mockResolvedValue([NOTES]);
  const rules = vi.spyOn(api, "rules").mockResolvedValue([
    { id: "r1", actorKind: "external", actionPattern: "notes.*", where: "*", decision: "allow", source: "local", createdAt: 1, constraints: { agent: "ag_cu" } },
    { id: "r2", actorKind: "external", actionPattern: "files.*", where: "*", decision: "allow", source: "local", createdAt: 1, constraints: { agent: "ag_other" } },
  ] as Rule[]);
  const activity = vi.spyOn(api, "activity").mockResolvedValue([ev("1"), ev("2"), ev("3", { actor: { kind: "external", agentId: "ag_other", name: "Other" } }), ev("4", { at: Date.now() - 9 * 86_400_000 })]);
  const revoke = vi.spyOn(api, "revokeAgent");
  const navigate = vi.fn();
  const props = { navigate, openApp: () => {}, toast: vi.fn(), params } as unknown as PageProps;
  act(() => { render(h(Agents, props), root); });
  await settle();
  return { navigate, actions, rules, activity, revoke };
};
const tab = (label: string) => [...root.querySelectorAll<HTMLButtonElement>('[role="tab"]')].find((b) => b.textContent === label);
const click = async (el: HTMLElement | null | undefined) => { act(() => { el?.click(); }); await settle(); };
const codeText = () => [...root.querySelectorAll("pre")].map((p) => p.textContent).join("\n");

describe("no agent connected yet", () => {
  it("has a button that opens the steps", async () => {
    vi.spyOn(api, "agents").mockResolvedValue([]);
    vi.spyOn(api, "actions").mockResolvedValue([NOTES]);
    act(() => { render(h(Agents, { navigate: () => {}, openApp: () => {}, toast: () => {}, params: {} } as unknown as PageProps), root); });
    await settle();
    const steps = () => root.querySelector<HTMLDetailsElement>('details[data-more="connect-more"]');
    expect(steps()?.open).toBe(false);
    expect(steps()?.querySelector("summary")?.textContent).toContain("Set up an agent");
    await click([...root.querySelectorAll("button")].find((b) => b.textContent === "Set up an agent"));
    expect(steps()?.open).toBe(true);
  });
});

describe("Connect an agent, per client (AGT-53)", () => {
  it("has a tab per client, each with that client's own block", async () => {
    await mount();
    expect([...root.querySelectorAll('[role="tab"]')].map((t) => t.textContent)).toEqual(["Claude Code", "Codex", "Cursor", "Another one"]);
    expect(codeText()).toContain('claude mcp add mini -- mini mcp --name "Claude Code"');
    expect(codeText()).toContain("Bearer <agent token>");
    await click(tab("Codex"));
    expect(codeText()).toContain("[mcp_servers.mini]");
    expect(root.querySelector('[data-setting="connect-codex"]')).not.toBeNull();
    expect(codeText()).not.toContain("claude mcp add");
    await click(tab("Cursor"));
    expect(codeText()).toMatch(/"--name",\s+"Cursor"/);
    await click(tab("Another one"));
    expect(root.querySelector('[data-setting="connect-mcp-stdio"]')).not.toBeNull();
    expect(codeText()).toMatch(/\/mcp$/m);
  });

  it("opens on the tab a settings search landed on", async () => {
    await mount({ row: "connect-mcp-http" });
    expect(tab("Another one")?.getAttribute("aria-selected")).toBe("true");
    expect(root.querySelector('[data-setting="connect-mcp-http"]')).not.toBeNull();
  });

  it("lists the tools a connected agent may use, from the local catalog", async () => {
    const { actions } = await mount();
    expect(actions).toHaveBeenCalled();
    const box = root.querySelector("[data-testid='connect-tools']") as HTMLElement;
    expect(box.textContent).toContain("mini_list_apps");
    expect(box.textContent).toContain("notes__create__v1");
    expect(root.querySelector('[data-setting="connect-agent-tools"]')?.textContent).toContain(`${CORE_TOOLS.length} core tools, and 1 tool`);
  });
});

describe("A connected agent's detail (AGT-55)", () => {
  it("shows what it may use, its calls this week and its token without the token", async () => {
    const { activity, revoke } = await mount();
    expect(root.querySelector("[data-testid='agent-detail']")).toBeNull();
    await click([...root.querySelectorAll<HTMLElement>("tbody tr")].find((r) => r.textContent?.includes("Cursor")));
    const panel = document.querySelector("[data-testid='agent-detail']") as HTMLElement;
    expect(panel).not.toBeNull();
    expect(activity).toHaveBeenCalledWith(expect.objectContaining({ actor: "external" }));
    expect(document.querySelector("[data-testid='agent-calls']")?.textContent).toBe("2");
    expect(document.querySelector("[data-testid='agent-token']")?.textContent).toContain("never shown");
    expect(document.querySelector("[data-testid='agent-scopes']")?.textContent).toContain("Notes");
    expect(document.querySelector("[data-testid='agent-scopes']")?.textContent).not.toContain("files");
    expect(panel.textContent).toContain(`${CORE_TOOLS.length} core tools and 1 action`);
    expect(document.body.textContent).not.toContain(SECRET);
    expect(revoke).not.toHaveBeenCalled();
  });

  it("opens Activity filtered to that agent, and Disconnect still asks first", async () => {
    const { navigate, revoke } = await mount();
    await click([...root.querySelectorAll<HTMLElement>("tbody tr")].find((r) => r.textContent?.includes("Cursor")));
    const btn = (t: string) => [...document.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent?.trim() === t);
    await click(btn("Show its calls in Activity"));
    expect(navigate).toHaveBeenCalledWith("activity", { who: "ext:ag_cu" });
    await click(btn("Disconnect…"));
    expect(document.body.textContent).toContain("Disconnect Cursor?");
    expect(revoke).not.toHaveBeenCalled();
  });

  it("a disconnected agent can use nothing and offers no Disconnect in its panel", async () => {
    await mount();
    await click([...root.querySelectorAll<HTMLElement>("tbody tr")].find((r) => r.textContent?.includes("Old bot")));
    const panel = document.querySelector("[data-testid='agent-detail']") as HTMLElement;
    expect(panel.textContent).toContain("Nothing while it is disconnected");
    expect(document.querySelector("[data-testid='agent-token']")?.textContent).toContain("stopped working");
    expect([...document.querySelectorAll("button")].some((b) => b.textContent?.trim() === "Disconnect…")).toBe(false);
  });
});

const allowedWithoutAsking = () => {
  const panel = document.querySelector('[data-testid="agent-detail"]');
  const key = [...(panel?.querySelectorAll("span.muted") ?? [])].find(el => el.textContent === "Allowed without asking");
  return key?.nextElementSibling?.textContent;
};
const openCursor = () => click([...root.querySelectorAll<HTMLElement>("tbody tr")].find(r => r.textContent?.includes("Cursor")));

it("keeps an unavailable pane-approval read distinct from a confirmed empty rule list", async () => {
  const { rules, actions, activity, revoke } = await mount();
  let refuse: (error: Error) => void = () => {};
  const load = new Promise<Rule[]>((_ok, reject) => { refuse = reject; });
  rules.mockReturnValueOnce(load).mockResolvedValueOnce([]);
  await openCursor();
  expect(allowedWithoutAsking()).toBe("Reading…");
  expect(rules).toHaveBeenCalledTimes(1);
  await act(async () => { refuse(new Error("fixture rules failure detail")); await load.catch(() => {}); });
  await settle();
  expect(allowedWithoutAsking()).toBe("Mini couldn’t check which panes this agent can use without asking.");
  expect(document.querySelector('[data-testid="agent-scopes"]')).toBeNull();
  expect(document.body.textContent).not.toContain("fixture rules failure detail");
  expect(document.querySelector('[data-testid="agent-calls"]')?.textContent).toBe("2");
  await act(async () => { window.dispatchEvent(new Event("online")); window.dispatchEvent(new Event("focus")); });
  expect(rules).toHaveBeenCalledTimes(1);
  await click(document.querySelector<HTMLButtonElement>('[role="dialog"] [aria-label="Close"]'));
  expect(document.querySelector('[data-testid="agent-detail"]')).toBeNull();
  await openCursor();
  expect(allowedWithoutAsking()).toBe("No pane yet. Every call asks or follows your rules.");
  expect(rules).toHaveBeenCalledTimes(2); // one read for each explicit visit
  expect(actions).toHaveBeenCalledTimes(1);
  expect(activity).toHaveBeenCalledTimes(2);
  expect(revoke).not.toHaveBeenCalled();
});
