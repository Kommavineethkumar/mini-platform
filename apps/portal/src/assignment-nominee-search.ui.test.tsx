// @vitest-environment happy-dom
import { render } from "preact";
import { act } from "preact/test-utils";
import { expect, it, vi } from "vitest";
import { AssignmentNomineeReview } from "./sections/AssignmentNomineeReview";
const must = <T,>(v: T | null | undefined, what = "value"): T => { if (v == null) throw new Error(`missing ${what}`); return v; };


const search = vi.hoisted(() => vi.fn(async (_account: string, _order: string, _query: string) => ({
  people: [{ id: "teammate", name: "設計" }], hasMore: false,
})));
const preflight = vi.hoisted(() => vi.fn());
vi.mock("./host", async original => ({ ...await original<typeof import("./host")>(), mini: {} }));
vi.mock("./portal", async original => ({
  ...await original<typeof import("./portal")>(), getAccount: () => "fixture", assignmentNominees: search, assignmentPreflight: preflight,
}));

it("finds teammates using only the finished name, including a click in the composition-end turn", async () => {
  const root = document.body.appendChild(document.createElement("div"));
  try {
    await act(() => render(<AssignmentNomineeReview account="fixture" order="fixture-order" />, root));
    const input = root.querySelector("input");
    const find = root.querySelector("button");
    if (!input || !find) throw new Error("Nominee search controls missing");
    const type = (value: string) => { input.value = value; input.dispatchEvent(new Event("input", { bubbles: true })); };
    await act(() => type("earlier"));
    await act(() => {
      input.dispatchEvent(new CompositionEvent("compositionstart", { bubbles: true }));
      type("sek");
      find.click();
    });
    expect(search).not.toHaveBeenCalled();
    await act(() => {
      input.value = "設計";
      input.dispatchEvent(new CompositionEvent("compositionend", { bubbles: true }));
      find.click();
    });
    expect(search.mock.calls).toEqual([["fixture", "fixture-order", "設計"]]);
    await vi.waitFor(() => expect(root.textContent).toContain("設計"));
  } finally {
    act(() => render(null, root));
    root.remove();
  }
});

it("checks the selected replacement teammate rather than the previously rendered choice", async () => {
  const root = document.body.appendChild(document.createElement("div"));
  search.mockResolvedValueOnce({ people: [{ id: "first", name: "First teammate" }, { id: "second", name: "Second teammate" }], hasMore: false });
  preflight.mockImplementation(async (_account, _order, nominee) => ({
    blockers: nominee === "first" ? ["nominee_ineligible"] : [],
  }));
  const button = (label: string) => [...root.querySelectorAll("button")].find(b => b.textContent?.trim() === label);
  try {
    await act(() => render(<AssignmentNomineeReview account="fixture" order="fixture-order" />, root));
    const name = root.querySelector("input");
    if (!name) throw new Error("Missing teammate search");
    await act(() => {
      name.value = "teammate";
      name.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await act(() => button("Find teammate")?.click());
    const select = await vi.waitFor(() => {
      const found = root.querySelector("select");
      if (!found) throw new Error("Missing fixture choices");
      return found;
    });
    const choose = (id: string) => {
      select.value = id;
      select.dispatchEvent(new Event("change", { bubbles: true }));
    };
    await act(() => choose("first"));
    const check = button("Check assignment");
    if (!check) throw new Error("Missing assignment check control");
    await act(() => { choose("second"); check.click(); });
    expect(preflight).toHaveBeenCalledExactlyOnceWith("fixture", "fixture-order", "second");
    await vi.waitFor(() => expect(root.textContent).toContain("Second teammate: No Portal-recorded blockers found."));
    expect(root.textContent).not.toContain("no longer has the required task access");
  } finally {
    await act(() => render(null, root));
    root.remove();
    preflight.mockReset();
  }
});

it("keeps the first assignment check when the control is activated twice before repaint", async () => {
  const root = document.body.appendChild(document.createElement("div"));
  search.mockClear().mockResolvedValueOnce({ people: [{ id: "second", name: "Second teammate" }], hasMore: false });
  preflight.mockClear()
    .mockResolvedValueOnce({ blockers: [] })
    .mockRejectedValueOnce(new Error("Duplicate check failed"));
  const button = (label: string) => [...root.querySelectorAll("button")].find(b => b.textContent?.trim() === label);
  try {
    await act(() => render(<AssignmentNomineeReview account="fixture" order="fixture-order" />, root));
    const input = must(root.querySelector("input"), "input");
    await act(() => {
      input.value = "teammate";
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await act(() => button("Find teammate")?.click());
    const select = await vi.waitFor(() => {
      const found = root.querySelector("select");
      if (!found) throw new Error("Missing fixture choices");
      return found;
    });
    await act(() => {
      select.value = "second";
      select.dispatchEvent(new Event("change", { bubbles: true }));
    });
    const check = button("Check assignment");
    if (!check) throw new Error("Missing assignment check control");
    await act(() => { check.click(); check.click(); });
    expect(preflight).toHaveBeenCalledExactlyOnceWith("fixture", "fixture-order", "second");
    await vi.waitFor(() => expect(root.textContent).toContain("Second teammate: No Portal-recorded blockers found."));
    expect(root.querySelector('[role="alert"]')).toBeNull();
  } finally {
    await act(() => render(null, root));
    root.remove();
    preflight.mockReset();
  }
});

it("points temporary lookup failure to the same Find teammate control, not order refresh", async () => {
  const root = document.body.appendChild(document.createElement("div"));
  const { PortalError } = await import("./host");
  search.mockClear()
    .mockRejectedValueOnce(new PortalError("upstream_error", "Fixture lookup unavailable", 503))
    .mockResolvedValueOnce({ people: [{ id: "second", name: "Second teammate" }], hasMore: false })
    .mockRejectedValueOnce(new PortalError("not_found", "Fixture order unavailable", 404));
  preflight.mockClear().mockRejectedValueOnce(new PortalError("upstream_error", "Fixture check unavailable", 503));
  const button = (label: string) => [...root.querySelectorAll("button")].find(b => b.textContent?.trim() === label);
  const alert = () => root.querySelector('[role="alert"]')?.textContent;
  try {
    await act(() => render(<AssignmentNomineeReview account="fixture" order="fixture-order" />, root));
    const input = root.querySelector("input");
    if (!input) throw new Error("Missing teammate input");
    await act(() => {
      input.value = "teammate";
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await act(() => button("Find teammate")?.click());
    await vi.waitFor(() => expect(alert()).toContain("Use Find teammate to try again."));
    expect(alert()).not.toContain("Refresh the order");
    expect(input.value).toBe("teammate");
    expect(root.textContent).not.toContain("No eligible teammates");
    expect(search).toHaveBeenCalledExactlyOnceWith("fixture", "fixture-order", "teammate");
    expect(preflight).not.toHaveBeenCalled();
    await act(() => button("Find teammate")?.click());
    await vi.waitFor(() => expect(root.textContent).toContain("Second teammate"));
    expect(alert()).toBeUndefined();
    expect(search.mock.calls).toEqual([["fixture", "fixture-order", "teammate"], ["fixture", "fixture-order", "teammate"]]);
    const select = root.querySelector("select");
    if (!select) throw new Error("Missing teammate choices");
    await act(() => {
      select.value = "second";
      select.dispatchEvent(new Event("change", { bubbles: true }));
    });
    await act(() => button("Check assignment")?.click());
    await vi.waitFor(() => expect(alert()).toContain("Refresh the order before trying again."));
    expect(preflight).toHaveBeenCalledExactlyOnceWith("fixture", "fixture-order", "second");
    await act(() => button("Find teammate")?.click());
    await vi.waitFor(() => expect(alert()).toContain("Refresh the order before trying again."));
    expect(alert()).not.toContain("Use Find teammate");
    expect(search).toHaveBeenCalledTimes(3);
    expect(preflight).toHaveBeenCalledTimes(1);
  } finally {
    act(() => render(null, root));
    root.remove();
    preflight.mockReset();
  }
});
