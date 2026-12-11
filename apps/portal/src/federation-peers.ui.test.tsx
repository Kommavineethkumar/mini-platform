// @vitest-environment happy-dom
// PTL-41: Federation shows the saved allow list as a peers table with a Policy column, for editors and readers alike.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, expect, it, vi } from "vitest";
import { setAccount } from "./portal";
import { FederationSettings } from "./sections/FederationSettings";

const world = vi.hoisted(() => ({ canEdit: true, allow: ["riverbend.example", "northshore.example"], deny: ["northshore.example"] }));
vi.mock("./session", () => ({ useSession: () => ({ account: "acct", org: { id: "org", name: "Halcyon" }, me: { orgs: [] } }) }));
vi.mock("./host", async (orig) => ({ ...await orig<typeof import("./host")>(), mini: { portal: { request: async (_a: string, _m: string, path: string) => {
  if (path === "/orgs/org/federation") return { portal: { enabled: true, host: "halcyon.example" }, canEdit: world.canEdit, policy: { enabled: true, allow: world.allow, deny: world.deny } };
  return {};
} } } }));

const root = document.body.appendChild(document.createElement("div"));
afterEach(() => { render(null, root); Object.assign(world, { canEdit: true, allow: ["riverbend.example", "northshore.example"], deny: ["northshore.example"] }); });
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
