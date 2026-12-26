// @vitest-environment happy-dom
// Changing a policy says what will differ before anything is saved: beside the setting, in one list under the settings, and
// in the dialog that publishes it.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, expect, it, vi } from "vitest";

const world = vi.hoisted(() => ({ rows: vi.fn(), save: vi.fn(async () => ({})), publish: vi.fn(async () => ({})) }));
vi.mock("./portal", async (orig) => ({ ...(await orig<typeof import("./portal")>()), policies: world.rows, saveDraftPolicy: world.save, publishPolicy: world.publish }));
vi.mock("./sections/PolicyRead", () => ({ usePolicyReadSwitch: () => false, PolicyReadsAs: () => null }));
vi.mock("./session", () => ({ useSession: () => session }));
const session = { account: "acct", role: "admin", me: { user: { id: "u1", name: "Uma" } }, people: [], badges: { members: 4 }, org: { id: "acme", name: "Acme", workspaces: [] }, nav: { section: "policies", params: {} } };

const { PortalError } = await import("./host");
const { Policies } = await import("./sections/Policies");
const root = document.body.appendChild(document.createElement("div"));
afterEach(() => { render(null, root); vi.clearAllMocks(); });

const row = (title: string) => [...root.querySelectorAll<HTMLElement>("[data-policy-row]")].find((r) => r.textContent?.startsWith(title));
const list = () => [...document.querySelectorAll('[aria-label="What will change"] li')].map((li) => li.textContent);
const button = (label: string) => [...document.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent?.trim() === label);

it("says what a changed setting becomes and was, before it is saved, and takes it back when it is undone", async () => {
  world.rows.mockResolvedValue([{ area: "agent", version: 2, isDraft: false, json: { allowFull: true }, publishedAt: 1 }]);
  await act(async () => { render(<Policies />, root); });
  await vi.waitFor(() => expect(row("Make changes in Mini")).toBeDefined());
  expect(root.textContent).toContain("Who it affects: Everyone who uses an agent");
  expect(list()).toEqual([]);
  const flip = () => act(async () => { row("Make changes in Mini")?.querySelector<HTMLElement>('[role="switch"]')?.click(); });
  await flip();
  expect(row("Make changes in Mini")?.textContent).toContain("Will change: off, was on");
  expect(list()).toEqual(["Make changes in Minioff, was on"]);
  expect(root.textContent).toContain("Not saved yet.");
  expect(world.save).not.toHaveBeenCalled();
  await act(async () => { button("Publish…")?.click(); });
  expect(document.querySelector('[role="dialog"]')?.textContent).toContain("Make changes in Minioff, was on");
  await act(async () => { button("Cancel")?.click(); });
  await flip();
  expect(row("Make changes in Mini")?.textContent).not.toContain("Will change");
  expect(list()).toEqual([]);
});

it("keeps an unsaved change when a teammate saved a draft first, shows theirs, and saves on the second press", async () => {
  session.nav.params = {};
  world.rows.mockResolvedValue([{ area: "agent", version: 2, isDraft: false, json: { allowFull: true }, publishedAt: 5 }]);
  world.save.mockRejectedValueOnce(new PortalError("conflict", "Changed", 409, { reason: "field_conflict", field: "policy", current: { json: { allowFull: true, allowAuto: false }, publishedAt: 9 } }));
  await act(async () => { render(<Policies />, root); });
  await vi.waitFor(() => expect(row("Make changes in Mini")).toBeDefined());
  await act(async () => { row("Make changes in Mini")?.querySelector<HTMLElement>('[role="switch"]')?.click(); });
  await act(async () => { button("Save draft")?.click(); });
  await vi.waitFor(() => expect(root.textContent).toContain("A teammate saved a draft of this while you had it open."));
  expect(row("Make changes in Mini")?.textContent).toContain("Will change: off, was on");
  await act(async () => { button("Save draft")?.click(); });
  expect(world.save.mock.calls.map((call: unknown[]) => call.slice(1))).toEqual([["agent", expect.objectContaining({ allowFull: false }), 5], ["agent", expect.objectContaining({ allowFull: false }), 9]]);
});

it("says beside a setting that nothing applies it yet", async () => {
  session.nav.params = { area: "data" };
  world.rows.mockResolvedValue([]);
  await act(async () => { render(<Policies />, root); });
  await vi.waitFor(() => expect(row("Allow export")).toBeDefined());
  expect(row("Allow export")?.textContent).toContain("Saved, but not in effect yet.");
  expect(row("Audit retention")?.textContent).not.toContain("not in effect");
});

it("marks the areas where a saved draft waits, and only for someone who can publish it", async () => {
  session.nav.params = {};
  const row = (area: string, isDraft: boolean, json: object) => ({ area, version: 1, isDraft, json, publishedAt: isDraft ? undefined : 1 });
  // Agent has a draft that changes something; Devices has one that says what is already in force.
  world.rows.mockResolvedValue([row("agent", false, { allowFull: true }), row("agent", true, { allowFull: false }), row("devices", false, {}), row("devices", true, {})]);
  const marked = () => [...root.querySelectorAll<HTMLElement>(".portal-policy-area")].filter((b) => b.querySelector(".portal-policy-draft")).map((b) => b.dataset.area);
  await act(async () => { render(<Policies />, root); });
  await vi.waitFor(() => expect(marked()).toEqual(["agent"]));
  expect(root.querySelector('option[value="agent"]')?.textContent).toContain("(draft)");
  expect(root.querySelector('option[value="devices"]')?.textContent).not.toContain("(draft)");
  await act(async () => { render(null, root); });
  session.role = "member";
  await act(async () => { render(<Policies />, root); });
  await vi.waitFor(() => expect(row0()).toBeDefined());
  expect(marked()).toEqual([]);
  session.role = "admin";
});
const row0 = () => root.querySelector("[data-policy-row]") ?? undefined;

it("adds a rule for a common action without its name, and says it as a sentence before it is published", async () => {
  session.nav.params = {};
  world.rows.mockResolvedValue([{ area: "agent", version: 2, isDraft: false, json: { highRisk: [{ action: "notes.delete", appliesTo: "Everyone", decision: "member", routeTo: "approvers", slaMinutes: 30 }] }, publishedAt: 1 }]);
  await act(async () => { render(<Policies />, root); });
  await vi.waitFor(() => expect(button("Add rule")).toBeDefined());
  await act(async () => { button("Add rule")?.click(); });
  const dialog = () => document.querySelector('[role="dialog"]');
  const pick = () => dialog()?.querySelector("select");
  const names = [...(pick()?.options ?? [])].map((o) => o.label || o.textContent);
  expect(names).toContain("Running “git push” in the terminal");
  // Already ruled on, so it is not offered twice.
  expect(names).not.toContain("Deleting notes");
  // Nothing chosen says so beside the list; the name is asked for only under "Something else".
  await act(async () => { [...(dialog()?.querySelectorAll("button") ?? [])].find((b) => b.textContent === "Add rule")?.click(); });
  expect(dialog()?.querySelector('[role="alert"]')?.textContent).toContain("Choose what the agent does");
  expect(dialog()?.querySelector('input[placeholder="terminal.run git push"]')).toBeNull();
  await act(async () => { const el = pick(); if (!el) throw new Error("no list"); el.value = "terminal.run git push"; el.dispatchEvent(new Event("change", { bubbles: true })); });
  await act(async () => { [...(dialog()?.querySelectorAll("button") ?? [])].find((b) => b.textContent === "Add rule")?.click(); });
  expect(dialog()).toBeNull();
  await act(async () => { root.querySelector<HTMLButtonElement>('button[aria-label="Remove rule notes.delete"]')?.click(); });
  const said = ["New ruleRunning “git push” in the terminal needs an approver, answer within 30 minutes.", "Removed ruleDeleting notes follows each person’s own settings again.Now: Deleting notes waits for the person’s own yes."];
  expect(list()).toEqual(said);
  await act(async () => { button("Publish…")?.click(); });
  expect([...(dialog()?.querySelectorAll(".portal-policy-delta li") ?? [])].map((li) => li.textContent)).toEqual(said);
});
