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

const { Policies } = await import("./sections/Policies");
const root = document.body.appendChild(document.createElement("div"));
afterEach(() => { render(null, root); vi.clearAllMocks(); });

const row = (title: string) => [...root.querySelectorAll<HTMLElement>("[data-policy-row]")].find((r) => r.textContent?.startsWith(title));
const list = () => [...document.querySelectorAll('[aria-label="What will change"] li')].map((li) => li.textContent);
const button = (label: string) => [...document.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent?.trim() === label);

it("says what a changed setting becomes and was, before it is saved, and takes it back when it is undone", async () => {
  world.rows.mockResolvedValue([{ area: "agent", version: 2, isDraft: false, json: { allowFull: true }, publishedAt: 1 }]);
  await act(async () => { render(<Policies />, root); });
  await vi.waitFor(() => expect(row("Full mode")).toBeDefined());
  expect(root.textContent).toContain("Who it affects: Everyone who uses an agent");
  expect(list()).toEqual([]);
  const flip = () => act(async () => { row("Full mode")?.querySelector<HTMLElement>('[role="switch"]')?.click(); });
  await flip();
  expect(row("Full mode")?.textContent).toContain("Will change: off, was on");
  expect(list()).toEqual(["Full modeoff, was on"]);
  expect(root.textContent).toContain("Not saved yet.");
  expect(world.save).not.toHaveBeenCalled();
  await act(async () => { button("Publish…")?.click(); });
  expect(document.querySelector('[role="dialog"]')?.textContent).toContain("Full modeoff, was on");
  await act(async () => { button("Cancel")?.click(); });
  await flip();
  expect(row("Full mode")?.textContent).not.toContain("Will change");
  expect(list()).toEqual([]);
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
