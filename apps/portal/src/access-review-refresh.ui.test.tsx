// @vitest-environment happy-dom
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { expect, it, vi } from "vitest";
import { clearPortalGetCache, setAccount } from "./portal";
import { AccessReviews } from "./sections/AccessReviews";
import { ToastHost } from "./kitx";
import type { AccessReview } from "./types";

const { request } = vi.hoisted(() => ({ request: vi.fn() }));
vi.mock("./session", () => ({ useSession: () => ({
  account: "fixture", me: { user: { id: "reviewer" } }, org: { id: "org", name: "Fixture org", role: "admin", workspaces: [] }, role: "admin",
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
  clearPortalGetCache();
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

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>(done => { resolve = done; });
  return { promise, resolve };
}

it.each(["held list refresh", "cancelled while creating", "before-create reply selection", "different organisation receipt"] as const)(
  "P3798 preserves the current Access Reviews choice (%s)", async scenario => {
    const root = document.body.appendChild(document.createElement("div"));
    const oldItem = { userId: "reviewed-teammate", name: "Ari Example", email: "ari@fixture.test", role: "member", decision: null };
    const previous: AccessReview = { id: "previous", orgId: "org", scopeKind: "org", scopeId: "org", status: "open", title: "Existing team review", createdAt: 1, items: [oldItem] };
    const created: AccessReview = { id: "new", orgId: scenario === "different organisation receipt" ? "other-org" : "org",
      scopeKind: "org", scopeId: "org", status: "open", title: "New team review", createdAt: 2, items: [] };
    const list = deferred<{ reviews: AccessReview[] }>();
    const inv = deferred<{ review: AccessReview }>();
    const listPath = "/orgs/org/access-reviews";
    const details = (id: string) => `/access-reviews/${id}`;
    const beforeReply = scenario === "cancelled while creating" || scenario === "before-create reply selection";
    let listReads = 0;
    request.mockImplementation(async (_account, method, path) => {
      if (method === "POST" && path === listPath) return beforeReply ? inv.promise : { review: created };
      if (method === "GET" && path === listPath) return ++listReads === 1 ? { reviews: [previous] } : list.promise;
      if (method === "GET" && path === details(previous.id)) return { review: previous };
      if (method === "GET" && path === details(created.id)) return { review: created };
      throw new Error(`Unexpected review fixture request ${method} ${path}`);
    });
    const byText = (value: string) => [...root.querySelectorAll("button")].find(b => b.textContent?.trim() === value);
    const body = () => [...root.querySelectorAll('[role="dialog"]')].map(node => node.textContent ?? "").join(" ");
    const openPrevious = () => [...root.querySelectorAll<HTMLButtonElement>('ul[aria-label="Access reviews"] button')].find(b => b.textContent?.includes(previous.title ?? ""));
    const writes = () => request.mock.calls.filter(([, method]) => method === "POST");
    const newReads = () => request.mock.calls.filter(([, method, path]) => method === "GET" && path === details(created.id));
    const reviewDraft = "Keep the existing teammate review visible.";
    const startVisibleDraft = async () => {
      await vi.waitFor(() => expect(byText("Keep")).toBeTruthy());
      await act(() => byText("Keep")?.click());
      const field = root.querySelector("textarea");
      if (!field) throw new Error("Missing existing review reason");
      await act(() => {
        field.value = reviewDraft;
        field.dispatchEvent(new Event("input", { bubbles: true }));
      });
      return field;
    };
    clearPortalGetCache();
    setAccount("fixture");
    try {
      await act(() => render(h("div", null, h(ToastHost, {}), h(AccessReviews, { org: "org" })), root));
      await vi.waitFor(() => expect(openPrevious()).toBeDefined());
      await act(() => byText("Start access review")?.click());
      const input = root.querySelector<HTMLInputElement>('input[placeholder="Optional, for example Q4 review"]');
      if (!input) throw new Error("Missing new review title field");
      await act(() => {
        input.value = "New team review";
        input.dispatchEvent(new Event("input", { bubbles: true }));
      });
      await act(() => byText("Start review")?.click());
      expect(writes()).toEqual([["fixture", "POST", listPath, { scopeKind: "org", title: "New team review" }]]);

      if (scenario === "different organisation receipt") {
        await vi.waitFor(() => expect(listReads).toBe(2));
        await act(async () => { list.resolve({ reviews: [previous] }); await list.promise; });
        await vi.waitFor(() => expect(root.textContent).toMatch(/Portal did not confirm this new access review|Portal did not return this access review/));
        expect(newReads(), "A different organisation receipt must not open a new review").toEqual([]);
        expect(body()).not.toContain(created.title);
        return;
      }
      if (scenario === "held list refresh") {
        await vi.waitFor(() => expect(listReads).toBe(2));
        await vi.waitFor(() => expect(body(), "The new review must open before the list refresh is released").toContain(created.title));
        const close = root.querySelector<HTMLButtonElement>('button[aria-label="Close"]');
        if (!close) throw new Error("Missing Close for newly opened review");
        await act(() => close.click());
      } else if (scenario === "cancelled while creating") {
        await act(() => byText("Cancel")?.click());
      }
      const old = openPrevious();
      if (!old) throw new Error("Missing previous review");
      await act(() => old.click());
      const field = await startVisibleDraft();
      await act(async () => {
        inv.resolve({ review: created }); list.resolve({ reviews: [previous, created] });
        await Promise.all([inv.promise, list.promise]);
      });
      if (scenario !== "cancelled while creating") {
        await vi.waitFor(() => expect([...root.querySelectorAll<HTMLButtonElement>('ul[aria-label="Access reviews"] button')]
          .some(b => b.textContent?.includes(created.title ?? ""))).toBe(true));
      }
      expect(body(), "The later Access Reviews choice must survive the creation reply and list refresh").toContain(previous.title);
      expect(root.querySelector("textarea")).toBe(field);
      expect(field.value).toBe(reviewDraft);
      expect(newReads()).toHaveLength(scenario === "held list refresh" ? 1 : 0);
      expect(writes()).toHaveLength(1);
    } finally {
      inv.resolve({ review: created }); list.resolve({ reviews: [previous, created] });
      await act(() => render(null, root));
      root.remove(); setAccount(""); clearPortalGetCache(); request.mockReset();
    }
  },
);
