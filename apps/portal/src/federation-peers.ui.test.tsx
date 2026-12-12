// @vitest-environment happy-dom
// PTL-41: Federation shows the saved allow list as a peers table with a Policy column, for editors and readers alike.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, expect, it, vi } from "vitest";
import { setAccount } from "./portal";
import { FederationSettings } from "./sections/FederationSettings";

const world = vi.hoisted(() => ({ canEdit: true, allow: ["riverbend.example", "northshore.example"], deny: ["northshore.example"], writes: [] as unknown[], hold: undefined as Promise<void> | undefined }));
vi.mock("./session", () => ({ useSession: () => ({ account: "acct", org: { id: "org", name: "Halcyon" }, me: { orgs: [] } }) }));
vi.mock("./host", async (orig) => ({ ...await orig<typeof import("./host")>(), mini: { portal: { request: async (_a: string, method: string, path: string, body: unknown) => {
  if (method === "PUT") {
    world.writes.push(body);
    await world.hold;
    if (world.hold && body && typeof body === "object" && "allow" in body && Array.isArray(body.allow)) world.allow = body.allow;
  }
  if (path === "/orgs/org/federation") return { portal: { enabled: true, host: "halcyon.example" }, canEdit: world.canEdit, policy: { enabled: true, allow: world.allow, deny: world.deny } };
  return {};
} } } }));

const root = document.body.appendChild(document.createElement("div"));
afterEach(() => { render(null, root); world.writes.length = 0; world.hold = undefined; Object.assign(world, { canEdit: true, allow: ["riverbend.example", "northshore.example"], deny: ["northshore.example"] }); });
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
  });
}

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
