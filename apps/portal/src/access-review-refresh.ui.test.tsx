// @vitest-environment happy-dom
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { expect, it, vi } from "vitest";
import { setAccount } from "./portal";
import { AccessReviews } from "./sections/AccessReviews";
import type { AccessReview } from "./types";

const { request } = vi.hoisted(() => ({ request: vi.fn() }));
vi.mock("./session", () => ({ useSession: () => ({
  account: "fixture", me: { user: { id: "reviewer" } }, org: { id: "org", name: "Fixture org", workspaces: [] }, role: "admin",
}) }));
vi.mock("./host", async original => ({ ...await original<typeof import("./host")>(), mini: { portal: { request } } }));

it.each(["role", "scope"] as const)("keeps a typed access review reason until the %s changes", async mismatch => {
  const root = document.body.appendChild(document.createElement("div"));
  const item = { userId: "fixture-person", name: "Fixture member", email: "person@fixture.test", role: "member", decision: null };
  const title = "Fixture access review";
  const review: AccessReview = { id: "review-id", orgId: "org", scopeKind: "org", status: "open", createdAt: 1,
    title, items: [item] };
  let succeed = (): void => {};
  const pending = new Promise<typeof review>(resolve => { succeed = () => resolve(review); });
  let details: typeof review | Promise<typeof review> = review;
  request.mockImplementation(async (_account, method, path) => {
    if (method !== "GET") throw new Error("The fixture is read-only");
    return path === "/access-reviews/review-id" ? details : { reviews: [review] };
  });
  const button = (label: string) => [...root.querySelectorAll("button")].find(b => b.textContent?.trim() === label);
  const reason = () => root.querySelector<HTMLTextAreaElement>("textarea");
  const refresh = () => act(() => { window.dispatchEvent(new CustomEvent("mini:portal.invalidate")); });
  setAccount("fixture");
  try {
    await act(() => render(h(AccessReviews, { org: "org" }), root));
    const row = await vi.waitFor(() => {
      const found = [...root.querySelectorAll("button")].find(b => b.textContent?.includes(title));
      if (!found) throw new Error("Missing fixture review");
      return found;
    });
    await act(() => row.click());
    await vi.waitFor(() => expect(button("Remove")).toBeTruthy());
    await act(() => button("Remove")?.click());
    const input = reason();
    if (!input) throw new Error("Missing fixture reason");
    await act(() => {
      input.value = "Fixture reason in progress";
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
    details = pending;
    await refresh();
    await vi.waitFor(() => expect(button("Record removal")).toBeUndefined());
    await act(async () => { succeed(); await pending; });
    await vi.waitFor(() => expect(reason()?.value).toBe("Fixture reason in progress"));

    details = mismatch === "role" ? { ...review, items: [{ ...item, role: "admin" }] }
      : { ...review, scopeKind: "workspace", scopeId: "new-scope" };
    await refresh();
    await vi.waitFor(() => expect(button("Remove")).toBeTruthy());
    expect(reason()).toBeNull();
    await act(() => button("Remove")?.click());
    expect(reason()?.value).toBe("");
    const reopened = reason();
    if (!reopened) throw new Error("Missing reopened review reason");
    await act(() => {
      reopened.value = "Cancelled local draft";
      reopened.dispatchEvent(new Event("input", { bubbles: true }));
      button("Cancel")?.click();
    });
    await act(() => button("Remove")?.click());
    expect(reason()?.value).toBe("");
    expect(request.mock.calls.every(([, method]) => method === "GET")).toBe(true);
  } finally {
    succeed();
    await act(() => render(null, root));
    root.remove();
    setAccount("");
    request.mockReset();
  }
});
