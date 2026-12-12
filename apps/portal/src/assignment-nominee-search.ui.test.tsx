// @vitest-environment happy-dom
import { render } from "preact";
import { act } from "preact/test-utils";
import { expect, it, vi } from "vitest";
import { AssignmentNomineeReview } from "./sections/AssignmentNomineeReview";

const search = vi.hoisted(() => vi.fn(async (_account: string, _order: string, _query: string) => ({
  people: [{ id: "teammate", name: "設計" }], hasMore: false,
})));
vi.mock("./host", async original => ({ ...await original<typeof import("./host")>(), mini: {} }));
vi.mock("./portal", async original => ({
  ...await original<typeof import("./portal")>(), getAccount: () => "fixture", assignmentNominees: search,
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
