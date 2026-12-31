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

it("leaves the reason box under the keyboard while the rest of the organisation goes on", async () => {
  const root = document.body.appendChild(document.createElement("div"));
  const review: AccessReview = { id: "review-id", orgId: "org", scopeKind: "org", status: "open", createdAt: 1, title: "Q4 review",
    items: [{ userId: "bo", name: "Bo", email: "bo@fixture.test", role: "member", decision: null }] };
  let answers: Promise<unknown> = Promise.resolve();
  request.mockImplementation(async (_account, _method, path) => { await answers; return path === "/access-reviews/review-id" ? review : { reviews: [review] }; });
  const button = (label: string) => [...root.querySelectorAll("button")].find(b => b.textContent?.includes(label));
  setAccount("fixture");
  try {
    await act(() => render(h(AccessReviews, { org: "org" }), root));
    await vi.waitFor(() => expect(button("Q4 review")).toBeTruthy());
    await act(() => button("Q4 review")?.click());
    await vi.waitFor(() => expect(button("Remove")).toBeTruthy());
    await act(() => button("Remove")?.click());
    const box = root.querySelector("textarea");
    expect(box).toBeTruthy();
    // A teammate moves a task, and the portal is slow.
    answers = new Promise(() => {});
    await act(() => { window.dispatchEvent(new CustomEvent("mini:portal.invalidate", { detail: { scopes: ["tasks"] } })); });
    expect(root.querySelector("textarea")).toBe(box);
  } finally {
    await act(() => render(null, root));
    root.remove();
    setAccount("");
    request.mockReset();
  }
});

it("offers an admin no Remove for an owner in a review of the organisation, as the portal refuses it", async () => {
  const root = document.body.appendChild(document.createElement("div"));
  const person = (userId: string, role: string) => ({ userId, name: userId, email: `${userId}@fixture.test`, role, decision: null });
  const review = { id: "owners", orgId: "org", scopeKind: "org", status: "open", createdAt: 1, title: "Owners too", items: [person("olga", "owner"), person("mo", "member")] };
  request.mockImplementation(async (_account, _method, path) => (path === "/access-reviews/owners" ? review : { reviews: [review] }));
  setAccount("fixture");
  await act(() => render(h(AccessReviews, { org: "org" }), root));
  const find = (label: string) => root.querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`);
  await vi.waitFor(() => expect(root.textContent).toContain("Owners too"));
  await act(() => { [...root.querySelectorAll("button")].find((b) => b.textContent?.includes("Owners too"))?.click(); });
  await vi.waitFor(() => expect(find("Keep olga")).toBeTruthy());
  expect([!!find("Remove olga"), !!find("Remove mo")]).toEqual([false, true]);
  act(() => render(null, root));
  root.remove();
});
