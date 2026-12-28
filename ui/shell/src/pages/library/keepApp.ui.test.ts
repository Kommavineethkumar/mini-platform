// @vitest-environment happy-dom
// Who looks after a shared app (docs/design/builder-share.md, "Who looks after an app"): what the window offers whom, what it sends, and
// that nothing goes before a press.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { api, HostError } from "../../api/client";
import { must } from "../../testSupport";
import { keepRequest } from "../../state/keepApp";
import { apps, contexts } from "../../state/store";
import { KeepAppNow } from "./KeepApp";
import { KeepBanner, KeeperValue } from "./KeepLine";
import { keepPlace, readKeeping, retiredHere } from "./keepModel";
import { RetiredApps } from "./RetiredApps";

const ID = "com.asha.lunch";
const NONE = { handOver: false, take: false, answer: false, retire: false, bringBack: false };
const PEOPLE = [{ id: "u_r", name: "Ravi", email: "ravi@x" }, { id: "u_p", name: "Priya", email: "priya@x" }];
const mine = { packageId: ID, name: "Team lunch", owner: { id: "me", name: "Asha", here: true }, isOwner: true, can: { ...NONE, handOver: true, retire: true }, people: PEOPLE };
const tree = { local: [], accounts: [{ id: "acc", user: { id: "me", name: "Asha", email: "a@x" }, orgs: [{ id: "org_1", name: "Acme", role: "member", workspaces: [{ id: "acc/ws_1", name: "Sales", role: "member", projects: [] }] }] }], active: { account: "acc", org: "org_1", workspace: "acc/ws_1" } } as never;

let root: HTMLElement, now: object, fails: Error | undefined, calls: [string, string, unknown][], retired: object[], catalog: object[];
beforeEach(() => {
  root = document.createElement("div"); document.body.appendChild(root);
  now = mine; fails = undefined; calls = []; retired = []; catalog = []; apps.value = []; contexts.value = tree;
  vi.stubGlobal("fetch", vi.fn(() => new Promise(() => {})));
  vi.spyOn(api, "portal").mockImplementation((async (_a: string, method: string, path: string, body: unknown) => {
    calls.push([method, path, body]);
    if (path === "health") return { features: ["app.keeping"] };
    if (path.startsWith("retired-apps?")) return { items: retired };
    if (path.startsWith("catalog?")) return { items: catalog };
    if (method === "POST" && fails) throw fails;
    if (path.includes("/keeping")) return now;
    return { latestVersion: "1.0.4", notifications: [], items: [] };
  }) as never);
});
afterEach(() => { act(() => { keepRequest.value = null; render(null, root); }); root.remove(); document.body.innerHTML = ""; vi.restoreAllMocks(); vi.unstubAllGlobals(); contexts.value = null; });

const settle = () => act(async () => { for (let i = 0; i < 6; i++) await new Promise((r) => setTimeout(r, 0)); });
const open = async (start?: "handOver" | "retire") => { act(() => { keepRequest.value = { account: "acc", org: "org_1", packageId: ID, name: "Team lunch", ...(start ? { start } : {}) }; render(h(KeepAppNow, {}), root); }); await settle(); };
const text = () => document.body.textContent ?? "";
const button = (label: string) => [...document.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent?.trim() === label);
const press = async (label: string) => { const b = button(label); if (!b) throw new Error(`no "${label}" in ${text()}`); act(() => b.click()); await settle(); };
const pick = async (name: string) => { const l = [...document.querySelectorAll("label")].find((x) => x.textContent?.includes(name)); act(() => must(l?.querySelector<HTMLInputElement>("input")).click()); await settle(); };
const type = async (value: string) => { const i = must(document.querySelector<HTMLInputElement>("input:not([type=radio])")); act(() => { i.value = value; i.dispatchEvent(new Event("input", { bubbles: true })); }); await settle(); };
const sent = () => calls.filter(([m]) => m === "POST").map(([, path, body]) => [path, body]);

it("the owner asks a teammate, with a note, and hears that they are asked", async () => {
  await open();
  expect(text()).toContain("You look after this app.");
  await press("Hand over");
  expect(button("Ask")?.disabled).toBe(true);
  await pick("Priya");
  expect(text()).toContain("It changes hands when they say yes. Until then you look after it.");
  await type("  The list changes on Mondays ");
  expect(sent()).toEqual([]);
  await press("Ask Priya");
  expect(sent()).toEqual([[`packages/${ID}/keeping/offer`, { org: "org_1", to: "u_p", note: "The list changes on Mondays" }]]);
  expect(text()).toContain("Priya is asked");
});

it("retires it with a reason and the app to use instead, and says that records stay", async () => {
  catalog = [{ packageId: ID, name: "Team lunch", scopeKind: "workspace" }, { packageId: "com.ravi.menu", name: "Menu", scopeKind: "workspace" }, { packageId: "dev.other", name: "Public one", scopeKind: "public" }];
  await open("retire");
  expect(text()).toContain("People who have it keep it, with every record in it.");
  await type("We use Tables now");
  await press("Retire it");
  expect(sent()).toEqual([[`packages/${ID}/keeping/retire`, { org: "org_1", note: "We use Tables now" }]]);
  expect(text()).toContain("Team lunch is retired");
});

it("whoever is asked says yes or no there, with what they were told", async () => {
  now = { ...mine, isOwner: false, can: { ...NONE, answer: true }, people: undefined, offer: { to: { id: "me", name: "Asha" }, by: { id: "u_r", name: "Ravi" }, note: "Mondays matter" } };
  await open("handOver");
  expect(text()).toContain("Ravi asks you to take it on.");
  expect(text()).toContain("Mondays matter");
  await press("Look after it");
  expect(sent()).toEqual([[`packages/${ID}/keeping/accept`, { org: "org_1" }]]);
  expect(text()).toContain("You look after Team lunch");
});

it("an admin takes on the app of somebody who left, at once", async () => {
  now = { ...mine, isOwner: false, owner: { id: "u_x", name: "Chen", here: false }, can: { ...NONE, handOver: true, take: true } };
  await open("handOver");
  expect(text()).toContain("It is yours at once.");
  await press("Look after it");
  expect(sent()).toEqual([[`packages/${ID}/keeping/take`, { org: "org_1" }]]);
});

it("an offer that waits is said, and is taken back in one press", async () => {
  now = { ...mine, offer: { to: { id: "u_r", name: "Ravi" }, by: { id: "me", name: "Asha" }, note: "", mine: true } };
  await open();
  expect(text()).toContain("Waiting for Ravi");
  await press("Take it back");
  expect(sent()).toEqual([[`packages/${ID}/keeping/take_back`, { org: "org_1" }]]);
});

it("a retired app says who retired it and why, and is brought back only by whoever may", async () => {
  now = { ...mine, isOwner: false, can: NONE, retired: { at: 1, by: { id: "u_r", name: "Ravi" }, reason: "We use Tables now", instead: { packageId: "com.ravi.menu", name: "Menu" } } };
  await open();
  expect(text()).toContain("Its records stay. To see them, add it under Retired here in the Library. From now on, people use Menu.");
  act(() => { apps.value = [{ id: ID }, { id: "com.ravi.menu" }] as never; }); await settle();
  expect(text()).toContain("Your copy and its records stay. From now on, people use Menu.");
  expect(button("See Menu")).toBeDefined();
  act(() => { apps.value = []; }); await settle();
  expect(button("Get Menu")).toBeDefined();
  expect(button("Bring it back")).toBeUndefined();
  act(() => { keepRequest.value = null; }); await settle();
  now = { ...now, can: { ...NONE, bringBack: true } };
  await open();
  await press("Bring it back");
  expect(sent()).toEqual([[`packages/${ID}/keeping/bring_back`, { org: "org_1" }]]);
});

it("a refusal is said where the person is, and nothing they wrote is lost", async () => {
  fails = new HostError(403, { code: "forbidden", message: "They can’t share this app’s updates everywhere people have it. Choose somebody else." });
  await open("handOver");
  await pick("Ravi"); await type("Mondays"); await press("Ask Ravi");
  expect(text()).toContain("Choose somebody else.");
  expect(document.querySelector<HTMLInputElement>("input:not([type=radio])")?.value).toBe("Mondays");
});

it("somebody with nothing to decide reads who to ask", async () => {
  now = { ...mine, isOwner: false, owner: { id: "u_r", name: "Ravi", here: true }, can: NONE, people: undefined };
  await open();
  expect(text()).toContain("Ask Ravi when something in it should change.");
  expect(button("Hand over")).toBeUndefined(); expect(button("Retire")).toBeUndefined();
});

it("the app's own pages name who looks after it, and warn when that is nobody", () => {
  const at = { account: "acc", org: "org_1", packageId: ID }, show = (raw: object, installed = true) => { const keeping = must(readKeeping(raw)); act(() => render(h("div", {}, h(KeeperValue, { at, keeping }), h(KeepBanner, { at, keeping, installed })), root)); return root.textContent ?? ""; };
  expect(show(mine)).toBe("YouChange…");
  expect(show({ ...mine, isOwner: false, can: NONE, owner: { id: "u_r", name: "Ravi", here: true } })).toBe("Ravi");
  expect(show({ ...mine, isOwner: false, can: NONE, owner: { id: "u_r", name: "Ravi", here: false } })).toContain("Ask an admin who looks after it now.");
  const gone = { ...mine, isOwner: false, can: NONE, retired: { at: 1, by: { id: "u_r", name: "Ravi" }, reason: "" } };
  expect(show(gone)).toContain("Your copy and its records stay.");
  expect(show(gone, false)).toContain("You can still add it to see its records.");
});

it("the Library keeps retired apps out of the way, and anybody can still add one for its records", async () => {
  retired = [{ packageId: ID, name: "Team lunch", version: "1.0.4", publisher: { name: "Asha" }, scopeKind: "workspace", scopeId: "ws_1", retired: { at: 1, by: { id: "u_r", name: "Ravi" }, reason: "", instead: { packageId: "com.ravi.menu", name: "Menu" } } }, { name: "Not an app" }];
  const onGet = vi.fn();
  act(() => render(h(RetiredApps, { tree, has: () => false, onGet }), root)); await settle();
  expect(text()).toContain("Retired here (1)");
  expect(text()).toContain("Ravi retired it. Use Menu instead");
  await press("Add");
  expect(onGet.mock.calls[0]?.[0]).toMatchObject({ packageId: ID, source: "portal:acc", version: "1.0.4", installed: false });
  await press("Details");
  expect(keepRequest.value).toEqual({ account: "acc", org: "org_1", packageId: ID, name: "Team lunch" });
  expect(await retiredHere({ ...(tree as object), active: { workspace: "local" } } as never)).toEqual([]);
});

it("finds the organisation an app is shared in, and none for an app that is only on this device", () => {
  expect(keepPlace(tree, { packageId: ID, source: "portal:acc", scopeId: "ws_1" })).toEqual({ account: "acc", org: "org_1", packageId: ID });
  expect(keepPlace(tree, { packageId: ID, source: "file" })).toEqual({ account: "acc", org: "org_1", packageId: ID });
  expect(keepPlace(tree, { packageId: ID, source: "bundled" })).toBeUndefined();
  expect(keepPlace(tree, { packageId: ID, source: "portal:other", scopeId: "ws_1" })).toBeUndefined();
});
