// @vitest-environment happy-dom
// "Apps you made" on "Shared between apps": what each may use of another app, choosing it, and what stands there when that app is
// off, gone or keeps something else now.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { type AppPair, type KindRow, kindSays, pairSays } from "./between";
import { type SharedSetRow, SharedPage, byApp, withoutPairs } from "./index";

const kind = (over: Partial<KindRow> = {}): KindRow => ({ kind: "clients", title: "Clients", here: true, can: "look", asks: false, look: true, change: true, lookedAt: null, changedAt: null, ...over });
const pair = (over: Partial<AppPair> = {}): AppPair => ({ app: "local.invoices", appName: "Invoices", other: "local.crm", otherName: "CRM", on: true, team: false, state: "here", kinds: [kind()], ...over });
const set = (app: string, name: string, readers: string[] = []): SharedSetRow => ({ app, appName: app, set: name, title: name, description: "", fields: [], readers: readers.map((r) => ({ app: r, name: r, since: 1, lastReadAt: null, live: false })) });

let root: HTMLElement;
let pairs: AppPair[];
let refuse: string | null;
const sent = vi.fn();
const toast = vi.fn();
const navigate = vi.fn();
beforeEach(() => {
  pairs = [pair()];
  refuse = null;
  for (const f of [sent, toast, navigate]) f.mockClear();
  root = document.createElement("div");
  document.body.append(root);
  vi.stubGlobal("fetch", async (input: string, init?: RequestInit) => {
    const path = new URL(input, "http://127.0.0.1").pathname;
    if (path === "/api/v1/shared-data") return Response.json({ sets: [set("local.crm", "clients", ["local.invoices"])] });
    if (path !== "/api/v1/app-access") return new Response("", { status: 404 });
    if (init?.method === "POST") {
      const body = JSON.parse(String(init.body)) as { can: KindRow["can"] };
      sent(body);
      if (refuse) return Response.json({ error: { code: "conflict", message: refuse } }, { status: 409 });
      pairs = pairs.map((p) => ({ ...p, kinds: p.kinds.map((k) => ({ ...k, can: body.can, asks: false })) }));
    }
    return Response.json({ pairs });
  });
});
afterEach(() => { act(() => render(null, root)); root.remove(); vi.unstubAllGlobals(); });

const open = async () => {
  await act(async () => { render(h(SharedPage, { toast, navigate } as never), root); });
  await vi.waitFor(() => expect(root.querySelector(".shd-pair")).not.toBeNull());
};
const choices = () => [...root.querySelectorAll<HTMLElement>('[role="radio"]')];
const picked = () => choices().find((c) => c.getAttribute("aria-checked") === "true")?.textContent;
const press = async (label: string) => { await act(async () => { choices().find((c) => c.textContent === label)?.click(); }); };

it("keeps a choice, and does not list the same reading twice", async () => {
  await open();
  expect(choices().map((c) => c.textContent)).toEqual(["Off", "Look", "Look and change"]);
  expect(picked()).toBe("Look");
  expect(root.querySelector(".shd-readers")).toBeNull();
  await press("Off");
  await vi.waitFor(() => expect(toast).toHaveBeenCalledWith("Invoices no longer uses “Clients”", undefined, "quiet"));
  expect(sent).toHaveBeenCalledExactlyOnceWith({ app: "local.invoices", other: "local.crm", kind: "clients", can: "off" });
  expect(picked()).toBe("Off");
});

it("goes back to what holds when a choice was not kept", async () => {
  refuse = "That app has changed since this page was read. Look at it again.";
  await open();
  await press("Look and change");
  await vi.waitFor(() => expect(toast).toHaveBeenCalledWith(refuse, undefined, "error"));
  await vi.waitFor(() => expect(picked()).toBe("Look"));
});

it("offers a change only where the app makes one, and nothing to choose while the other app is away", async () => {
  pairs = [pair({ kinds: [kind({ change: false })] }), pair({ other: "local.stock", otherName: "Stock", state: "off" }), pair({ other: "local.old", otherName: "Old", state: "missing" })];
  await open();
  expect(choices().map((c) => c.textContent)).toEqual(["Off", "Look"]);
  const says = [...root.querySelectorAll(".shd-says")].map((n) => n.textContent);
  expect(says).toEqual(["Stock is turned off, so Invoices shows nothing from it.", "Old is not in your Mini, so Invoices shows nothing from it. Your choices are kept for when it is back."]);
  await act(async () => { root.querySelector<HTMLElement>('[aria-label="Turn on Stock in the Library"]')?.click(); });
  expect(navigate).toHaveBeenCalledWith("library", { appId: "local.stock" });
});

it("says what a choice means, when it was used, and who else may see it", () => {
  const at = Date.now() - 5 * 60_000;
  expect(kindSays(kind({ asks: true, lookedAt: at }), "CRM")).toMatch(/^Asks before it changes them\. Looked 5 min/);
  expect(kindSays(kind({ can: "change", lookedAt: at - 1, changedAt: at }), "CRM")).toMatch(/^Changed 5 min/);
  expect(kindSays(kind(), "CRM")).toBe("May not change them. Not used yet");
  expect(kindSays(kind({ can: "off", lookedAt: at }), "CRM")).toBe("");
  expect(kindSays(kind({ here: false }), "CRM")).toBe("CRM does not have this any more");
  expect(pairSays(pair())).toBe("");
  expect(pairSays(pair({ team: true }))).toBe("Invoices has lists your team can see. What it saves there from CRM, they see too.");
  expect(pairSays(pair({ team: true, kinds: [kind({ can: "off" })] }))).toBe("");
});

it("leaves out only the readers there is a choice for", () => {
  const sets = [set("local.crm", "clients", ["local.invoices", "bills"]), set("local.crm", "deals", ["local.invoices"]), set("bills", "clients", ["local.invoices"])];
  expect(withoutPairs(sets, [pair()]).map((s) => [s.app, s.set, s.readers.map((r) => r.app)])).toEqual([["local.crm", "clients", ["bills"]], ["local.crm", "deals", ["local.invoices"]], ["bills", "clients", ["local.invoices"]]]);
  expect(withoutPairs([set("local.crm", "clients", ["local.invoices"])], [pair()])).toEqual([]);
  expect(byApp(sets).map((g) => g.length)).toEqual([2, 1]);
});
