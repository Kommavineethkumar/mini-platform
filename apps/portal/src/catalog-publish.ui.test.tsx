// @vitest-environment happy-dom
import { render } from "preact";
import { act } from "preact/test-utils";
import { expect, it, vi } from "vitest";
import { Catalog } from "./sections/Catalog";

const fixture = vi.hoisted(() => ({ publish: vi.fn(), upload: vi.fn(), refreshBadges: vi.fn() }));
vi.mock("./session", () => ({ useSession: () => ({
  account: "fixture", org: { id: "fixture-org", name: "Fixture", workspaces: [] }, nav: { params: {} },
  role: "owner", isAdmin: false, refreshBadges: fixture.refreshBadges,
}) }));
vi.mock("./host", async original => ({
  ...await original<typeof import("./host")>(),
  mini: { context: { workspace: "fixture-workspace" }, portal: { request: async () => ({}) } },
  publishPackage: fixture.publish, uploadPackage: fixture.upload,
}));

it("cancels the old Catalog publish action and only submits a fresh review once", async () => {
  const root = document.createElement("div");
  document.body.append(root);
  const button = (label: string) => {
    const node = [...document.querySelectorAll("button")].find(b => b.textContent?.trim() === label);
    if (!node) throw new Error(`Missing ${label} button`);
    return node;
  };
  const prepare = async () => {
    await act(() => button("Publish…").click());
    await act(() => button("Use a file path").click());
    const path = document.querySelector<HTMLInputElement>("input[placeholder='/path/to/app.minipkg']");
    if (!path) throw new Error("Missing package path");
    await act(() => {
      path.value = "/fixture/mock.minipkg";
      path.dispatchEvent(new Event("input", { bubbles: true }));
    });
    return path;
  };
  try {
    await act(async () => render(<Catalog />, root));
    await prepare();
    const cancel = button("Cancel"), stalePublish = button("Publish");
    await act(async () => { cancel.click(); stalePublish.click(); });
    expect(fixture.publish).not.toHaveBeenCalled();
    expect(fixture.upload).not.toHaveBeenCalled();
    const path = await prepare();
    const fresh = button("Publish");
    await act(async () => {
      path.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
      fresh.click();
    });
    expect(fixture.publish).toHaveBeenCalledExactlyOnceWith({
      path: "/fixture/mock.minipkg", account: "fixture", scope: { kind: "user", id: undefined }, availability: undefined,
    });
    expect(fixture.upload).not.toHaveBeenCalled();
  } finally {
    await act(() => render(null, root));
    root.remove();
  }
});
