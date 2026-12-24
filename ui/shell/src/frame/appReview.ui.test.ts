// @vitest-environment happy-dom
// "Ravi asks to share an app": the admin sees who would get it and what it can use, and answers yes, or no with a reason.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { api } from "../api/client";
import { appReview } from "../state/inbox";
import { AppReview } from "./AppReview";
import { must } from "../testSupport";

const note = { id: "n1", kind: "app_review" as const, listingId: "lst_1", packageId: "com.ravi.lunch", version: "1.0.1", status: "pending", title: "Team lunch", sender: "Ravi", body: "", workspaceId: "ws_1", projectId: null, createdAt: 1, readAt: null };
const asked = { id: "lst_1", name: "Team lunch", description: "Who eats what", scopeKind: "workspace", scope: { name: "Sales" }, people: null, capabilities: [{ id: "net.fetch", reason: "Get the menu", hosts: ["menu.example"] }, { id: "storage.kv", reason: "" }] };
let root: HTMLElement, pending: object[];
const portal = vi.fn();
beforeEach(() => {
  root = document.createElement("div"); document.body.appendChild(root); pending = [asked];
  vi.stubGlobal("fetch", vi.fn(() => new Promise(() => {})));
  portal.mockImplementation(async (_a: string, method: string) => (method === "GET" ? { listings: pending } : { listing: {} }));
  vi.spyOn(api, "portal").mockImplementation(portal as never);
});
afterEach(() => { act(() => { appReview.value = null; render(null, root); }); root.remove(); document.body.innerHTML = ""; vi.restoreAllMocks(); vi.unstubAllGlobals(); vi.clearAllMocks(); });
const settle = () => act(async () => { for (let i = 0; i < 5; i++) await new Promise((r) => setTimeout(r, 0)); });
const open = async () => { act(() => { appReview.value = { account: "acc", org: "org_1", note }; render(h(AppReview, {}), root); }); await settle(); };
const text = () => document.body.textContent ?? "";
const press = async (label: string) => { const b = [...document.querySelectorAll<HTMLButtonElement>("button")].find((x) => x.textContent?.trim() === label); if (!b) throw new Error(`no ${label}`); act(() => b.click()); await settle(); };
const sent = () => portal.mock.calls.filter((c) => c[1] === "POST").map((c) => c.slice(2));

it("shows what it is, who gets it and what it can use, and lets it through", async () => {
  await open();
  expect(text()).toContain("Ravi asks to share Team lunch");
  expect(text()).toContain("With everyone in Sales.");
  expect(text()).toContain("Get the menu");
  expect(sent()).toEqual([]);
  await press("Let them share it");
  expect(sent()).toEqual([["listings/lst_1/decide", { decision: "approve", acknowledged: ["net.fetch", "storage.kv"] }]]);
  expect(appReview.value).toBeNull();
});

it("a no needs a reason, which goes back to who asked", async () => {
  pending = [{ ...asked, people: [{ name: "Priya" }] }];
  await open();
  expect(text()).toContain("With Priya in Sales.");
  await press("Say no…");
  const no = [...document.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent === "Say no");
  expect(no?.disabled).toBe(true);
  const input = must(document.querySelector<HTMLInputElement>("input"));
  act(() => { input.value = "Use the team colours"; input.dispatchEvent(new Event("input", { bubbles: true })); });
  await press("Say no");
  expect(sent()).toEqual([["listings/lst_1/decide", { decision: "reject", note: "Use the team colours" }]]);
});

it("a request that was answered meanwhile says so", async () => {
  pending = [];
  await open();
  expect(text()).toContain("This request was answered or taken back.");
});
