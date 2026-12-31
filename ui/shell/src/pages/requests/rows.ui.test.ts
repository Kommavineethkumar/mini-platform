// @vitest-environment happy-dom
// The rows of the Requests page: several that ask with the same words say what exactly each is for.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import type { ApprovalRequest } from "@mini/types";
import { api } from "../../api/client";
import { RequestsPage } from "./index";

const cell = (text: string) => ({ source: "mini", text });
const run = (id: string, command: string, o: Partial<ApprovalRequest> = {}): ApprovalRequest => ({
  id, kind: "action", action: "platform.command.run.v1", appId: "dev.mini.platform", actor: { kind: "external", agentId: "cli", name: "Tester" }, summary: "Tester wants to run a program in this workspace (Platform tools)",
  detail: { card: { v: 1, kind: "run", title: `Run ${command}`, who: { kind: "external", name: "Tester", sub: "External agent" }, what: cell(`Run: ${command}`), where: cell("This workspace only"), cost: cell("Free"), undo: { ...cell("Read only"), state: "readonly" }, risk: "medium", flags: [], offers: [{ decision: "deny", id: "deny", label: "Don't allow" }, { decision: "allow_once", id: "once", label: "Allow once", primary: true }] } },
  risk: "medium", status: "pending", limits: {}, createdAt: Date.now(), expiresAt: Date.now() + 600_000, routedTo: "user", ...o,
});

let root: HTMLElement, list: ApprovalRequest[] = [];
beforeEach(() => { vi.spyOn(api, "requests").mockImplementation(async () => list); root = document.createElement("div"); document.body.appendChild(root); });
afterEach(() => { act(() => { render(null, root); }); root.remove(); vi.restoreAllMocks(); });
const mount = async () => { act(() => { render(h(RequestsPage, { navigate() {}, openApp() {}, toast() {}, params: {} }), root); }); for (let i = 0; i < 4; i++) await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); };
const exact = () => [...root.querySelectorAll("button.row")].map((b) => b.querySelector(".req-row-exact")?.textContent ?? null);

describe("the list of requests", () => {
  it("tells apart those that ask with the same words", async () => {
    list = [run("a", "git status"), run("b", "npm   test")];
    await mount();
    expect(exact()).toEqual(["Run: git status", "Run: npm test"]);
  });
  it("does not say a thing twice, and masks what the card masks", async () => {
    list = [run("a", "x", { detail: {}, summary: "Delete a note", action: "notes.delete.v1" }), run("b", "pay 4242 4242 4242 4242")];
    await mount();
    expect(exact()[0]).toBeNull();
    expect(exact()[1]).not.toContain("4242 4242");
  });
});
