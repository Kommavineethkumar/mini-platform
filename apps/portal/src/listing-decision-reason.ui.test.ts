// @vitest-environment happy-dom
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { expect, it, vi } from "vitest";
import { ListingDecision } from "./sections/ApprovalsQueue";
import type { Listing } from "./types";

const { decide } = vi.hoisted(() => ({ decide: vi.fn() }));
vi.mock("./session", () => ({ useSession: () => ({ me: { user: { id: "reviewer" } }, nameOf: (id: string) => id }) }));
vi.mock("./sections/ListingFacts", () => ({ CapabilitiesCard: () => null, ScanCard: () => null, ChangesCard: () => null, VibeCard: () => null }));
vi.mock("./portal", async original => ({ ...await original<typeof import("./portal")>(), decideListing: decide }));

it("sends a listing back once with the latest reason, not another decision from the same turn", async () => {
  const root = document.body.appendChild(document.createElement("div"));
  const listing: Listing = { id: "fixture", packageId: "suite.fixture", version: "1.0.0", scopeKind: "org", scopeId: "org",
    availability: "available", status: "pending", requestedBy: "publisher", requestedAt: 1, name: "Fixture app" };
  decide.mockResolvedValue({});
  try {
    await act(() => render(h(ListingDecision, { listing, onDecided: vi.fn() }), root));
    const reason = root.querySelector("input");
    if (!reason) throw new Error("Missing listing reason");
    const button = (label: string) => {
      const match = [...root.querySelectorAll("button")].find(b => b.textContent?.trim() === label);
      if (!match) throw new Error(`Missing button "${label}"`);
      return match;
    };
    const type = (value: string) => { reason.value = value; reason.dispatchEvent(new Event("input", { bubbles: true })); };
    await act(() => type("Previous reason"));
    await act(() => {
      reason.dispatchEvent(new CompositionEvent("compositionstart", { bubbles: true }));
      type("修");
      button("Send back").click();
      button("Approve").click();
    });
    expect(decide).not.toHaveBeenCalled();
    await act(() => {
      reason.value = "修正をお願いします";
      reason.dispatchEvent(new CompositionEvent("compositionend", { bubbles: true }));
      button("Send back").click();
      button("Approve").click();
    });
    expect(decide).toHaveBeenCalledExactlyOnceWith("fixture", { decision: "reject", note: "修正をお願いします" });
  } finally {
    await act(() => render(null, root));
    root.remove();
    decide.mockReset();
  }
});
