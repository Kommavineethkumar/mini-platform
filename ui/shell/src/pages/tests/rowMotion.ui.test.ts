// @vitest-environment happy-dom
// Rows in the shell's pages move as the answer to a press and not otherwise: the page's first rows are simply there although the
// press that opened it was in this same document, a request that arrives moves nothing, and an answered one leaves and is followed.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import type { ApprovalRequest } from "@mini/types";
import { applyMotion, clearGhosts, markActed } from "@mini/kit";
import { api } from "../../api/client";
import { pendingRequests } from "../../state";
import { RequestsPage } from "../requests";
import { QuicklinksEditor } from "../settings/Quicklinks";

const req = (id: string, inMin: number): ApprovalRequest => ({
  id, kind: "action", action: "notes.create.v1", actor: { kind: "external", agentId: id, name: id } as ApprovalRequest["actor"], summary: `Ask ${id}`,
  detail: {}, risk: "low", status: "pending", limits: {}, createdAt: Date.now(), expiresAt: Date.now() + inMin * 60_000, routedTo: "user",
});

const proto = HTMLElement.prototype as unknown as { animate?: unknown };
let moved: HTMLElement[] = [];
let list: ApprovalRequest[] = [];
let root: HTMLElement;
beforeEach(() => {
  moved = [];
  proto.animate = function (this: HTMLElement) { moved.push(this); return { cancel() {}, onfinish: null, oncancel: null }; };
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
    const i = Math.max(0, [...document.querySelectorAll("[data-flip-key]")].indexOf(this));
    return { left: 0, top: i * 40, right: 100, bottom: i * 40 + 40, width: 100, height: 40, x: 0, y: i * 40, toJSON: () => ({}) } as DOMRect;
  });
  list = [req("a", 5), req("b", 6), req("c", 7)];
  vi.spyOn(api, "requests").mockImplementation(async () => [...list]);
  vi.stubGlobal("fetch", vi.fn(async () => new Response("", { status: 404 })));
  applyMotion("full");
  root = document.createElement("div"); document.body.appendChild(root);
});
afterEach(() => {
  clearGhosts();
  act(() => { render(null, root); });
  root.remove(); pendingRequests.value = []; delete proto.animate; applyMotion("system");
  vi.restoreAllMocks(); vi.unstubAllGlobals();
});

const flush = async () => { for (let i = 0; i < 4; i++) await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); };
const rowKeys = () => moved.filter((el) => el.isConnected && el.dataset.flipKey).map((el) => el.dataset.flipKey);
const ghosts = () => [...root.querySelectorAll<HTMLElement>("[data-exit]")].map((g) => g.textContent ?? "");
const button = (text: string) => [...root.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent?.trim() === text);
const open = async () => { markActed(); act(() => { render(h(RequestsPage, { navigate() {}, openApp() {}, toast() {} }), root); }); await flush(); };

describe("Requests", () => {
  it("opens still, though a press opened it", async () => {
    await open();
    expect(root.querySelectorAll("[data-flip-key]")).toHaveLength(3);
    expect(rowKeys()).toEqual([]);
    expect(root.querySelector(".mini-settle-sm")).toBeNull();
  });

  it("does not move for a request that arrives, even right after a press", async () => {
    await open();
    markActed();
    list = [...list, req("new", 5.5)];
    await act(async () => { pendingRequests.value = [...list]; });
    await flush();
    expect(root.querySelectorAll("[data-flip-key]")).toHaveLength(4);
    expect(rowKeys()).toEqual([]);
    expect(root.querySelector(".mini-settle-sm")).toBeNull();
  });

  it("lets an answered request leave, closes the gap and settles the next one's detail", async () => {
    await open();
    vi.spyOn(api, "decide").mockImplementation(async (id) => { list = list.filter((r) => r.id !== id); return { ...req(id, 5), status: "denied" } as ApprovalRequest; });
    await act(async () => { button("Don't allow")?.click(); });
    await flush();
    expect(ghosts()).toHaveLength(1);
    expect(ghosts()[0]).toContain("Ask a");
    expect(rowKeys()).toEqual(["b", "c"]);
    expect(root.querySelector(".mini-settle-sm h2")?.textContent).toBe("Ask b");
  });
});

describe("Quicklinks", () => {
  it("the removed row leaves, and the next Remove has the keyboard", async () => {
    const save = vi.fn(async () => {});
    act(() => { render(h(QuicklinksEditor, { value: ["A", "B", "C"].map((title) => ({ title, url: `https://${title}.example` })), save }), root); });
    const remove = root.querySelector<HTMLButtonElement>('button[aria-label="Remove B"]');
    remove?.focus();
    await act(async () => { remove?.click(); });
    await flush();
    expect(root.querySelectorAll(".ql-row:not([data-exit])")).toHaveLength(2);
    expect(document.activeElement?.getAttribute("aria-label")).toBe("Remove C");
    expect(root.querySelector<HTMLInputElement>("[data-exit] input")?.value).toBe("B");
    expect(save).toHaveBeenCalledWith("palette.quicklinks", [{ title: "A", url: "https://A.example" }, { title: "C", url: "https://C.example" }]);
  });
});
