// @vitest-environment happy-dom
// What a screen reader is told when a form is wrong: the field itself is marked and carries the words, and a refused save says once
// what to put right. Words that change while someone types are not an alert.
import { type ComponentChildren, render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, expect, it, vi } from "vitest";
import { ToastHost } from "./kitx";
import { clearPortalGetCache, setAccount } from "./portal";
import { AccessSettings } from "./sections/AccessSettings";
import { FederationSettings } from "./sections/FederationSettings";
import { DraftRuleTray } from "./sections/FloorTray";
import { Gateway } from "./sections/Gateway";
import { IdentityGroupsSection } from "./sections/IdentityGroups";
import { Policies } from "./sections/Policies";
import { NameDialog } from "./sections/dialogs";
import type { Floor } from "./floor";

const world = vi.hoisted(() => ({ area: "agent", policy: {} as Record<string, unknown>, writes: 0 }));
vi.mock("./session", () => ({ useSession: () => ({
  account: "acct", role: "admin", isAdmin: true, isOperator: false, portalHost: "", go() {}, nameOf: (id: string) => id, people: [], badges: { members: 3 },
  nav: { section: "policies", params: { area: world.area } }, me: { user: { id: "me", name: "Me" }, orgs: [] }, org: { id: "acme", name: "Acme", workspaces: [] },
}) }));
vi.mock("./host", async (orig) => ({ ...(await orig<typeof import("./host")>()), mini: {
  settings: {}, context: { workspace: "w1" }, on: () => () => {}, activeInterval: () => () => {}, kv: { get: async () => undefined, set: async () => {} },
  portal: { request: async (_: string, method: string, path: string) => {
    if (method !== "GET") { world.writes++; return {}; }
    if (path.endsWith("/policies")) return { policies: [{ area: world.area, published: { area: world.area, version: 1, isDraft: false, json: world.policy, publishedAt: 1 }, draft: null }] };
    if (path.includes("/snapshots/storage") || path.includes("storage")) return { usedBytes: 0, limitBytes: null, remainingBytes: null };
    if (path.endsWith("/access")) return { canEdit: true, access: { joinMode: "domain_request", allowedDomains: ["acme.com"], updatedAt: 1 } };
    if (path.endsWith("/federation")) return { portal: { enabled: true, host: "acme.example" }, canEdit: true, policy: { enabled: true, allow: [], deny: [] } };
    if (path.endsWith("/idp/mappings")) return { mappings: [{ group: "eng", workspaceId: "w1", role: "member" }, { group: "ops", workspaceId: "w1", role: "member" }] };
    if (path.endsWith("/workspaces")) return { workspaces: [{ id: "w1", name: "Design" }] };
    if (path.endsWith("/gateway")) return { canManage: true, supportsConditionalSave: true, gateway: { enabled: true, defaultModel: null, allowedModels: [], monthlyBudgetMicros: 0, perMemberDailyMicros: 0, workspaceBudgetsMicros: {}, providers: [{ id: "p1", kind: "anthropic", keySet: true }, { id: "p2", kind: "openai", keySet: true }], updatedAt: 1 }, usage: { month: "2026-12", spentMicros: 0, byWorkspace: [] } };
    return {};
  } },
} }));

const root = document.body.appendChild(document.createElement("div"));
afterEach(async () => { await act(() => render(null, root)); clearPortalGetCache(); world.area = "agent"; world.policy = {}; world.writes = 0; });

const need = <T,>(v: T | null | undefined, what: string): T => { if (v == null) throw new Error(`missing ${what}`); return v; };
const nameOf = (el: Element): string => el.getAttribute("aria-label") ?? root.querySelector(`label[for="${el.id}"]`)?.textContent ?? el.textContent ?? "";
const control = (name: string) => need([...root.querySelectorAll<HTMLInputElement>("input, textarea, select, button, fieldset")].find((el) => nameOf(el).trim() === name), name);
const saidWith = (el: Element) => (el.getAttribute("aria-describedby") ?? "").split(" ").filter(Boolean).map((id) => root.querySelector(`[id="${id}"]`)?.textContent ?? "(nothing)").join(" ");
const invalid = () => [...root.querySelectorAll('[aria-invalid="true"]')].map(nameOf);
const alerts = () => [...root.querySelectorAll('[role="alert"]')].map((el) => el.textContent);
const type = (el: HTMLInputElement, value: string) => act(() => { el.value = value; el.dispatchEvent(new Event("input", { bubbles: true })); });
const press = (name: string) => act(async () => { control(name).click(); });
const show = async (view: ComponentChildren, ready: string) => {
  setAccount("acct");
  await act(async () => { render(<>{view}<ToastHost /></>, root); });
  await vi.waitFor(() => control(ready));
  // The forms take their saved values once more just after the first paint.
  await act(async () => { await new Promise((r) => setTimeout(r, 30)); });
};
/** What the page's one live region was given. */
const live = () => root.querySelector(':scope > [aria-live="polite"]')?.textContent ?? "";

it("ties a policy number to its error, and a refused save names it once", async () => {
  world.area = "data";
  await show(<Policies />, "Audit retention");
  expect(saidWith(control("Audit retention"))).toContain("How long the activity log is kept.");
  await type(control("Audit retention"), "3");
  await press("Save draft");
  expect(invalid()).toEqual(["Audit retention"]);
  expect(saidWith(control("Audit retention"))).toMatch(/^Enter a whole number from 30 to 3650\./);
  expect(live()).toContain("Audit retention: Enter a whole number from 30 to 3650.");
  expect(alerts()).toEqual([]);
  expect(world.writes).toBe(0);
});

it("says which rule of the high-risk table is wrong, on the field that is", async () => {
  const rule = { action: "email.send", appliesTo: "Everyone", decision: "admin", routeTo: "admins", slaMinutes: 30 };
  world.policy = { highRisk: [rule, { ...rule, action: "terminal.run" }] };
  await show(<Policies />, "Action, rule 2");
  await type(control("Action, rule 2"), "");
  await press("Save draft");
  expect(invalid()).toEqual(["Action, rule 2"]);
  expect(saidWith(control("Action, rule 2"))).toBe("Every rule needs an action, for example terminal.run git push.");
  expect(live()).toContain("High-risk actions, rule 2: Every rule needs an action");
  await type(control("Action, rule 2"), "terminal.run");
  await type(control("Answer within, in minutes, rule 1"), "0");
  expect(invalid()).toEqual(["Answer within, in minutes, rule 1"]);
  expect(saidWith(control("Answer within, in minutes, rule 1"))).toBe("The time to answer must be between 1 minute and 7 days.");
});

it("ties a list, a switch and a set of boxes in a policy to their error", async () => {
  await show(<Policies />, "Add to Domains the agent may act on");
  const add = control("Add to Domains the agent may act on");
  await type(add, "not a domain");
  await act(() => { add.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true })); });
  await press("Save draft");
  expect(invalid()).toEqual(["Add to Domains the agent may act on"]);
  expect(saidWith(add)).toContain('"not a domain" is not a valid domain.');
  await act(() => render(null, root));
  clearPortalGetCache();
  world.area = "models";
  await show(<Policies />, "Providers members may use");
  for (const box of control("Providers members may use").querySelectorAll<HTMLInputElement>("input:checked")) await act(() => { box.click(); });
  await press("Save draft");
  expect(saidWith(control("Providers members may use"))).toMatch(/^Pick at least one\./);
});

it("says a wrong email domain when saving fails, not for every key after it", async () => {
  await show(<AccessSettings />, "Allowed email domains");
  expect(control("Allowed email domains").hasAttribute("aria-invalid")).toBe(false);
  await type(control("Allowed email domains"), "gmail.com");
  await press("Save access settings");
  expect(invalid()).toEqual(["Allowed email domains"]);
  expect(saidWith(control("Allowed email domains"))).toContain("gmail.com is a public mail provider");
  expect(live()).toMatch(/^Allowed email domains: gmail\.com is a public mail provider/);
  const first = live();
  await type(control("Allowed email domains"), "gmail.co");
  await type(control("Allowed email domains"), "acme");
  expect(live()).toBe(first);
  expect(alerts()).toEqual([]);
});

it("ties the allowed portals to their error and to Save, and does not read each key", async () => {
  await show(<FederationSettings />, "Allow");
  await type(control("Allow"), "part!ner");
  expect(invalid()).toEqual(["Allow"]);
  expect(saidWith(control("Allow"))).toMatch(/^Not a portal or org/);
  expect(saidWith(control("Save federation settings"))).toMatch(/^Not a portal or org/);
  expect(alerts()).toEqual([]);
});

it("names each group mapping and marks the field that is wrong", async () => {
  await show(<IdentityGroupsSection editable />, "Mapping 2");
  const second = control("Mapping 2");
  await type(need(second.querySelector("input"), "group"), "");
  expect(second.querySelector("input")?.getAttribute("aria-invalid")).toBe("true");
  expect(saidWith(need(second.querySelector("input"), "group"))).toBe("Every row needs a provider group name.");
  await type(need(second.querySelector("input"), "group"), "ops");
  const place = need(second.querySelector("select"), "workspace");
  await act(() => { place.value = ""; place.dispatchEvent(new Event("change", { bubbles: true })); });
  expect(saidWith(need(second.querySelector("select"), "workspace"))).toBe("Group 'ops' needs a workspace.");
  expect(control("Mapping 1").querySelector('[aria-invalid="true"]')).toBeNull();
  expect(alerts()).toEqual([]);
});

it("names each AI provider and marks the address or the key, whichever is wrong", async () => {
  await show(<Gateway />, "Provider 2, OpenAI");
  const second = () => control("Provider 2, OpenAI");
  const key = () => need(second().querySelector<HTMLInputElement>('input[type="password"]'), "key");
  await type(key(), "short");
  await press("Save changes");
  expect(key().getAttribute("aria-invalid")).toBe("true");
  expect(saidWith(key())).toContain("A key is at least 8 characters without spaces.");
  expect(second().querySelectorAll('[aria-invalid="true"]')).toHaveLength(1);
  await type(need(second().querySelector<HTMLInputElement>('input:not([type="password"])'), "address"), "ftp://x");
  expect(saidWith(need(second().querySelector<HTMLInputElement>('input:not([type="password"])'), "address"))).toContain("Use an https:// address");
  expect(key().hasAttribute("aria-invalid")).toBe(false);
});

it("marks the short name of a new workspace, and not its name, when that is what is wrong", async () => {
  await show(<NameDialog title="New workspace" confirmLabel="Create" onClose={() => {}} onSubmit={async () => true} />, "Name");
  expect(control("Name").getAttribute("aria-required")).toBe("true");
  await type(control("Name"), "Design");
  await type(control("Short name"), "a b");
  await press("Create");
  expect(invalid()).toEqual(["Short name"]);
  expect(saidWith(control("Short name"))).toContain("The short name can use lowercase letters");
});

it("says once why a draft rule did not run, and marks its field", async () => {
  const floor = { rooms: [{ id: "w1", name: "Design", desks: [] }] } as unknown as Floor;
  await show(<DraftRuleTray floor={floor} result={null} onResult={() => {}} />, "Action");
  await act(async () => { need([...root.querySelectorAll("button")].find((b) => b.textContent?.startsWith("Dry-run on")), "Dry-run").click(); });
  expect(invalid()).toEqual(["Action"]);
  expect(saidWith(control("Action"))).toBe("Every rule needs an action, for example terminal.run git push.");
  expect(alerts()).toEqual([]);
  expect(root.querySelector(".floor-traystatus")?.textContent).toMatch(/^Nothing ran\. Every rule needs an action/);
});
