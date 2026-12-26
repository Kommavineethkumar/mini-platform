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
const button = (label: string) => [...document.querySelectorAll<HTMLButtonElement>("button")].find((x) => x.textContent?.trim() === label);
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

const LOOK = { verdict: "look", style: { id: "house", name: "House style" }, items: [{ rule: "Say it plainly", state: "off", why: "The button says Submit.", by: "model" }], kind: "maker", by: { id: "u", name: "Ravi" }, note: "It is what we say" };
const CLEAR = { verdict: "clear", style: { id: "house", name: "House style" }, items: [{ rule: "Say it plainly", state: "ok", by: "model" }] };
const withCheck = (vibe: object) => { pending = [{ ...asked, packageId: "com.ravi.lunch", version: "1.0.1", scopeId: "ws_1", vibe }]; };

it("shows the check that came with an app, and a yes to one with something to look at says so", async () => {
  withCheck({ check: { mode: "admin" }, waitsFor: "admin", checks: [LOOK], guide: { id: "house", name: "House style" } });
  await open();
  expect(text()).toContain("Ravi checked it against House style."); expect(text()).toContain("The button says Submit."); expect(text()).toContain("It is what we say");
  await press("It’s fine, share it");
  expect(sent()).toEqual([["listings/lst_1/decide", { decision: "approve", acknowledged: ["net.fetch", "storage.kv"], vibe: "cleared" }]]);
});

it("an admin runs the check here, and it is kept with the request", async () => {
  withCheck({ check: { mode: "admin" }, waitsFor: "admin", checks: [], guide: { id: "house", name: "House style" } });
  vi.spyOn(api, "vibeCheck").mockResolvedValue({ sha256: "abc", result: CLEAR });
  portal.mockImplementation(async (_a: string, method: string, path: string) => (method === "GET" ? { listings: pending } : path.endsWith("/vibe") ? { listing: { vibe: { check: { mode: "admin" }, waitsFor: "admin", checks: [{ ...CLEAR, kind: "admin", by: { id: "me", name: "Asha" } }] } } } : { listing: {} }));
  await open();
  expect(text()).toContain("Nobody has checked it against House style yet.");
  expect(text()).toContain("Share without a check");
  await press("Run the check");
  expect(api.vibeCheck).toHaveBeenCalledExactlyOnceWith({ account: "acc", scope: { kind: "workspace", id: "ws_1" }, listing: { packageId: "com.ravi.lunch", version: "1.0.1" } });
  expect(sent()).toEqual([["listings/lst_1/vibe", { as: "admin", sha256: "abc", result: CLEAR }]]);
  expect(text()).toContain("Asha checked it against House style.");
  await press("Let them share it");
  expect(sent().at(-1)?.[1]).toMatchObject({ vibe: "cleared" });
});

it("says why a bot left an app to an admin", async () => {
  withCheck({ check: { mode: "bot", bot: "b1", botName: "Taste bot", whenClear: "publish" }, waitsFor: "admin", held: "access", checks: [{ ...CLEAR, kind: "bot", botName: "Taste bot" }] });
  await open();
  expect(text()).toContain("Taste bot found nothing to change, but the app can reach something new.");
});

it("where only apps that pass are shared, there is no yes to one that does not, and the no says what to change", async () => {
  const check = { mode: "admin", mustPass: true };
  withCheck({ check, waitsFor: "admin", passes: false, checks: [{ ...CLEAR, verdict: "look", items: [{ rule: "One main button", state: "off", why: "The list has two.", by: "model" }], kind: "admin", by: { name: "Asha" } }] });
  await open();
  expect(text()).toContain("Only apps that pass can be shared in Sales.");
  expect(button("It’s fine, share it")).toBeUndefined(); expect(button("Share without a check")).toBeUndefined();
  await press("Send it back…"); await press("Say no");
  expect(sent()).toEqual([["listings/lst_1/decide", { decision: "reject", note: "To change first: One main button (The list has two)." }]]);
});
