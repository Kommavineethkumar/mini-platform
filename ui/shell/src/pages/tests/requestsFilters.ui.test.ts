// @vitest-environment happy-dom
// NTF-03 on the Requests page: chips by app, agent and status, with counts, that combine; each row leads with who asked (the
// app's icon or the agent's avatar) and shows the risk the request already carries.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import type { ApprovalRequest } from "@mini/types";
import { api } from "../../api/client";
import { RequestsPage } from "../requests";

const req = (o: Partial<ApprovalRequest> = {}): ApprovalRequest => ({
  id: "req_1", kind: "action", action: "notes.create.v1", actor: { kind: "agent", runId: "run_42", appId: "dev.mini.agent" }, summary: "Make a note",
  detail: {}, risk: "medium", status: "pending", limits: {}, createdAt: Date.now(), expiresAt: Date.now() + 10 * 60_000, routedTo: "user", ...o,
});

let root: HTMLElement;
beforeEach(() => {
  vi.spyOn(api, "requests").mockImplementation(async () => [
    req({ id: "a", summary: "Push the branch", appId: "dev.mini.terminal" }),
    req({ id: "b", summary: "Read the folder", appId: "dev.mini.files", risk: "low" }),
    req({ id: "c", summary: "Connect as an agent", kind: "agent_connect", actor: { kind: "external", agentId: "ag_1", name: "Orla" }, risk: "high" }),
    req({ id: "d", summary: "Save a file", actor: { kind: "app", appId: "dev.mini.files" }, risk: "low", expiresAt: Date.now() + 9 * 60_000 }),
  ]);
  vi.stubGlobal("fetch", vi.fn(async () => new Response("", { status: 404 })));
  root = document.createElement("div"); document.body.appendChild(root);
});
afterEach(() => { act(() => { render(null, root); }); root.remove(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

const flush = async () => { for (let i = 0; i < 4; i++) await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); };
const mount = async () => { act(() => { render(h(RequestsPage, { navigate() {}, openApp() {}, toast() {} }), root); }); await flush(); };
const chips = () => [...root.querySelectorAll<HTMLButtonElement>('[role="group"][aria-label="Filter requests"] button')];
const chip = (name: string) => chips().find((b) => b.getAttribute("aria-label")?.startsWith(name) || b.textContent?.trim() === name);
const rows = () => [...root.querySelectorAll<HTMLButtonElement>("button.row")].map((b) => b.textContent ?? "");
const press = async (b: HTMLButtonElement | undefined) => { expect(b).toBeTruthy(); await act(async () => { b?.click(); }); await flush(); };

describe("Requests filter chips", () => {
  it("offers All plus app and agent chips with counts; a lone status is not offered", async () => {
    await mount();
    const names = chips().map((b) => b.getAttribute("aria-label") ?? b.textContent?.trim());
    expect(names[0]).toBe("All");
    expect(chip("All")?.getAttribute("aria-pressed")).toBe("true");
    expect(names.some((n) => /^App: .*, 2$/.test(n ?? ""))).toBe(true); // Files: b and d
    expect(names).toContain("Agent: Orla, 1");
    expect(names.some((n) => n?.startsWith("Status:"))).toBe(false);
    expect(rows()).toHaveLength(4);
  });

  it("combines what is chosen, and All lets every one go", async () => {
    await mount();
    await press(chip("Agent: Orla"));
    expect(chip("Agent: Orla")?.getAttribute("aria-pressed")).toBe("true");
    expect(rows()).toHaveLength(1);
    expect(rows()[0]).toContain("Connect as an agent");
    await press(chip("All"));
    expect(rows()).toHaveLength(4);
    const files = chips().find((b) => /^App: .*, 2$/.test(b.getAttribute("aria-label") ?? ""));
    await press(files);
    expect(rows().map((r) => r.includes("Read the folder") || r.includes("Save a file"))).toEqual([true, true]);
    // The Agent's own chip now counts only what it asked about that app.
    expect(chips().find((b) => /^Agent: .*, 1$/.test(b.getAttribute("aria-label") ?? "") && !(b.getAttribute("aria-label") ?? "").includes("Orla"))).toBeTruthy();
    await press(chips().find((b) => /^Agent: .*, 1$/.test(b.getAttribute("aria-label") ?? "")));
    expect(rows()).toHaveLength(1);
    expect(rows()[0]).toContain("Read the folder");
  });

  it("each row leads with the agent's avatar or the app's icon, and shows its risk", async () => {
    await mount();
    const list = [...root.querySelectorAll<HTMLButtonElement>("button.row")];
    const byText = (t: string): HTMLButtonElement => list.find((b) => b.textContent?.includes(t)) ?? document.createElement("button");
    expect(byText("Push the branch").querySelector(".mini-bot")).toBeTruthy();
    expect(byText("Connect as an agent").querySelector(".mini-bot")).toBeTruthy();
    expect(byText("Save a file").querySelector(".rq-lead")).toBeTruthy();
    expect(byText("Save a file").querySelector(".mini-bot")).toBeNull();
    expect(byText("Push the branch").textContent).toContain("Medium risk");
    expect(byText("Connect as an agent").textContent).toContain("High risk");
    expect(byText("Read the folder").textContent).toContain("Low risk");
  });
});
