// @vitest-environment happy-dom
// PTL-41: Federation shows the saved allow list as a peers table with a Policy column, for editors and readers alike.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { clearPortalGetCache, setAccount } from "./portal";
import { PortalError } from "./host";
import { FederationSettings } from "./sections/FederationSettings";

const world = vi.hoisted(() => ({ canEdit: true, allow: ["riverbend.example", "northshore.example"], deny: ["northshore.example"], writes: [] as unknown[], puts: [] as string[], refuse: undefined as unknown, reads: [] as unknown[][], hold: undefined as Promise<void> | undefined }));
vi.mock("./session", () => ({ useSession: () => ({ account: "acct", org: { id: "org", name: "Halcyon" }, me: { orgs: [] } }) }));
vi.mock("./host", async (orig) => ({ ...await orig<typeof import("./host")>(), mini: { portal: { request: async (_a: string, method: string, path: string, body: unknown) => {
  if (method === "GET") world.reads.push([_a, method, path, body]);
  if (method === "PUT") {
    world.writes.push(body);
    world.puts.push(path);
    const refusal = world.refuse;
    world.refuse = undefined;
    if (refusal) throw refusal;
    await world.hold;
    if (world.hold && body && typeof body === "object" && "allow" in body && Array.isArray(body.allow)) world.allow = body.allow;
  }
  if (path.split("?")[0] === "/orgs/org/federation") return { portal: { enabled: true, host: "halcyon.example" }, canEdit: world.canEdit, policy: { enabled: true, allow: world.allow, deny: world.deny } };
  return {};
} } } }));

const root = document.body.appendChild(document.createElement("div"));
beforeEach(() => clearPortalGetCache());
afterEach(() => { render(null, root); world.writes.length = 0; world.puts.length = 0; world.refuse = undefined; world.reads.length = 0; world.hold = undefined; Object.assign(world, { canEdit: true, allow: ["riverbend.example", "northshore.example"], deny: ["northshore.example"] }); });
const table = () => root.querySelector('[aria-label="Federation peers"]');

for (const canEdit of [true, false]) {
  it(`shows each saved peer with its policy (${canEdit ? "editor" : "reader"})`, async () => {
    world.canEdit = canEdit;
    setAccount("acct");
    await act(async () => { render(<FederationSettings />, root); });
    await vi.waitFor(() => expect(table()).toBeTruthy());
    const rows = [...(table()?.querySelectorAll("tbody tr") ?? [])].map((r) => r.textContent);
    expect(rows).toEqual([
      "riverbend.exampleEvery organisation thereAllowed",
      "northshore.exampleEvery organisation thereDenied: a deny entry wins",
    ]);
    expect(root.textContent).not.toContain("Test");
    expect(root.querySelector('input[type="search"]')).toBeNull();
  });
}

it("puts what a peer covers under its name in a narrow pane, with the policy still in view", async () => {
  const box = vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockReturnValue({ width: 440, height: 0, top: 0, left: 0, right: 440, bottom: 0, x: 0, y: 0 } as DOMRect);
  try {
    setAccount("acct");
    await act(async () => { render(<FederationSettings />, root); });
    await vi.waitFor(() => expect([...(table()?.querySelectorAll("th") ?? [])].map((h) => h.textContent)).toEqual(["Peer", "Policy"]));
    expect(table()?.querySelector("tbody tr dd")?.textContent).toBe("Every organisation there");
  } finally { box.mockRestore(); }
});

it("says there are no peers yet when nothing is allowed", async () => {
  world.allow = [];
  world.deny = [];
  setAccount("acct");
  await act(async () => { render(<FederationSettings />, root); });
  await vi.waitFor(() => expect(root.textContent).toContain("No peers yet."));
});


it("saves the latest Deny list exactly once when edits and Save precede repaint", async () => {
  setAccount("acct");
  await act(() => render(<FederationSettings />, root));
  await vi.waitFor(() => expect(table()).toBeTruthy());
  const [allow, deny] = root.querySelectorAll("textarea");
  if (!allow || !deny) throw new Error("Missing federation peer fields");
  const type = (field: HTMLTextAreaElement, value: string) => {
    field.value = value;
    field.dispatchEvent(new Event("input", { bubbles: true }));
  };
  await act(async () => { await new Promise(resolve => setTimeout(resolve, 0)); });
  await act(() => type(allow, "riverbend.example\nnorthshore.example\nother.example"));
  const save = [...root.querySelectorAll("button")].find(b => b.textContent?.trim() === "Save federation settings");
  if (!save || save.disabled) throw new Error("Missing enabled Save");
  await act(async () => { type(deny, "other.example"); save.click(); save.click(); });
  expect(world.writes).toEqual([{ enabled: true, allow: ["riverbend.example", "northshore.example", "other.example"], deny: ["other.example"] }]);
});

it("keeps federation fields read-only while the reviewed policy is saving", async () => {
  setAccount("acct");
  await act(() => render(<FederationSettings />, root));
  await vi.waitFor(() => expect(table()).toBeTruthy());
  const [allow, deny] = root.querySelectorAll("textarea");
  const enabled = root.querySelector<HTMLButtonElement>('button[role="switch"]');
  if (!allow || !deny || !enabled) throw new Error("Missing cross-team federation settings");
  const type = (field: HTMLTextAreaElement, value: string) => {
    field.value = value;
    field.dispatchEvent(new Event("input", { bubbles: true }));
  };
  // Let the initial saved-policy effect settle before entering the review.
  await act(async () => { await new Promise(resolve => setTimeout(resolve, 0)); });
  await act(() => type(allow, "reviewed.example"));
  const save = [...root.querySelectorAll("button")].find(b => b.textContent?.trim() === "Save federation settings");
  if (!save || save.disabled) throw new Error("Missing enabled Save");
  let finish: (() => void) | undefined;
  world.hold = new Promise<void>(resolve => { finish = resolve; });
  const release = finish;
  if (!release) throw new Error("Missing save reply");
  try {
    await act(async () => save.click());
    expect(world.writes).toEqual([{ enabled: true, allow: ["reviewed.example"], deny: ["northshore.example"] }]);
    expect([allow.disabled, deny.disabled, enabled.disabled]).toEqual([true, true, true]);
  } finally {
    await act(async () => { release(); await world.hold; });
  }
  await vi.waitFor(() => expect(allow.disabled).toBe(false));
  expect(allow.value).toBe("reviewed.example");
});

it("keeps typed entries when a teammate saved first, takes theirs for what was not touched, and saves on the second press", async () => {
  setAccount("acct");
  await act(() => render(<FederationSettings />, root));
  await vi.waitFor(() => expect(table()).toBeTruthy());
  await act(async () => { await new Promise(resolve => setTimeout(resolve, 0)); });
  const [allow, deny] = root.querySelectorAll("textarea");
  if (!allow || !deny) throw new Error("Missing federation peer fields");
  const save = () => act(async () => [...root.querySelectorAll("button")].find(b => b.textContent?.trim() === "Save federation settings")?.click());
  const theirs = { enabled: true, allow: ["riverbend.example"], deny: ["theirs.example"], updatedAt: 77 };
  world.refuse = new PortalError("conflict", "Changed", 409, { reason: "field_conflict", field: "policy", current: theirs, conflicts: { policy: theirs } });
  await act(() => { allow.value = "mine.example"; allow.dispatchEvent(new Event("input", { bubbles: true })); });
  await save();
  await vi.waitFor(() => expect(root.textContent).toContain("Deny: theirs.example"));
  expect([allow.value, deny.value]).toEqual(["mine.example", "theirs.example"]);
  await save();
  expect(world.puts).toEqual(["/orgs/org/federation?expectedUpdatedAt=0", "/orgs/org/federation?expectedUpdatedAt=77"]);
  expect(world.writes.at(-1)).toEqual({ enabled: true, allow: ["mine.example"], deny: ["theirs.example"] });
});

it.each([false, true])("finds only matching saved federation allow entries without a new request (editor: %s)", async canEdit => {
  world.canEdit = canEdit;
  world.allow = ["riverbend.example", "northshore.example", "local/research", "ocean.example", "ridge.example", "bay.example", "field.example"];
  world.deny = ["northshore.example", "riverbend.example/studio"];
  setAccount("acct");
  await act(async () => { render(<FederationSettings />, root); });
  await vi.waitFor(() => expect(table()?.querySelectorAll("tbody tr")).toHaveLength(7));
  const match = root.querySelector<HTMLInputElement>('input[aria-label="Find saved peer"]');
  if (!match) throw new Error("A long saved allow list needs a local find control");
  expect(root.textContent).toContain("Saved federation peers");
  const type = async (value: string) => await act(() => {
    match.value = value;
    match.dispatchEvent(new Event("input", { bubbles: true }));
  });
  const rows = () => [...(table()?.querySelectorAll("tbody tr") ?? [])].map(row => row.textContent);
  await type("  NORTHSHORE.EXAMPLE ");
  expect(rows()).toEqual(["northshore.exampleEvery organisation thereDenied: a deny entry wins"]);
  await type("riverbend.example/studio");
  expect(rows()).toEqual(["riverbend.exampleEvery organisation thereAllowed, except riverbend.example/studio"]);
  await type("local/research");
  expect(rows()).toEqual(["research (this portal)One organisation on this portalAllowed"]);
  if (canEdit) {
    const allow = root.querySelector("textarea");
    if (!allow) throw new Error("Missing existing Allow editor");
    await act(() => {
      allow.value = "unsaved-allow.example";
      allow.dispatchEvent(new Event("input", { bubbles: true }));
    });
  }
  await type("unsaved-allow.example");
  expect(table()).toBeNull();
  expect(root.querySelector('[role="status"]')?.textContent).toContain("No matches in this saved allow list.");
  match.focus();
  await act(() => { match.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })); });
  expect(rows()).toHaveLength(7);
  expect(match.value).toBe("");
  expect(document.activeElement).toBe(match);
  expect(world.reads).toEqual([["acct", "GET", "/orgs/org/federation", undefined]]);
  expect(world.writes).toEqual([]);
});

it.each([false, true])("finds the saved scope already shown in the Covers column (editor: %s)", async canEdit => {
  world.canEdit = canEdit;
  world.allow = ["riverbend.example", "riverbend.example/studio", "northshore.example", "local/research", "ocean.example", "ridge.example", "bay.example"];
  world.deny = ["riverbend.example/studio"];
  setAccount("acct");
  await act(async () => { render(<FederationSettings />, root); });
  await vi.waitFor(() => expect(table()?.querySelectorAll("tbody tr")).toHaveLength(7));
  const find = root.querySelector<HTMLInputElement>('input[aria-label="Find saved peer"]');
  if (!find) throw new Error("Missing saved peer search");
  const rows = () => [...(table()?.querySelectorAll("tbody tr") ?? [])].map(row => row.textContent);
  const type = async (query: string) => await act(() => { find.value = query; find.dispatchEvent(new Event("input", { bubbles:true })); });
  await type("  ONE ORGANISATION  ");
  expect(rows()).toEqual([
    "riverbend.example/studioOne organisation thereDenied: a deny entry wins",
    "research (this portal)One organisation on this portalAllowed",
  ]);
  await type("on this portal");
  expect(rows()).toEqual(["research (this portal)One organisation on this portalAllowed"]);
  find.focus();
  await act(() => { find.dispatchEvent(new KeyboardEvent("keydown", { key:"Escape", bubbles:true })); });
  expect(rows()).toHaveLength(7);
  expect(document.activeElement).toBe(find);
  expect(world.reads).toEqual([["acct", "GET", "/orgs/org/federation", undefined]]);
  expect(world.writes).toEqual([]);
});

it.each([false, true])("shows the empty saved-peer next step only to someone who can take it (editor: %s)", async canEdit => {
  world.canEdit = canEdit;
  world.allow = [];
  world.deny = [];
  setAccount("acct");
  await act(() => render(<FederationSettings />, root));
  await vi.waitFor(() => expect(root.textContent).toContain("No peers yet."));
  expect(root.textContent).toContain(canEdit ? "Add a portal or organisation to Allow and save." : "An owner or admin can add one.");
  if (!canEdit) expect(root.textContent).not.toContain("Allow and save.");
  expect(root.querySelectorAll("textarea")).toHaveLength(canEdit ? 2 : 0);
  expect(table()).toBeNull();
  expect(root.textContent).toContain("Saved policy, not delivery status");
  expect(world.reads).toEqual([["acct", "GET", "/orgs/org/federation", undefined]]);
  expect(world.writes).toEqual([]);
});
