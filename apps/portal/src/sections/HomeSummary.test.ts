// @vitest-environment happy-dom
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, expect, it, vi } from "vitest";
import { HomeSummary } from "./HomeSummary";

const root = document.createElement("div");
afterEach(() => { render(null, root); });
const show = async (props: Parameters<typeof HomeSummary>[0]) => { await act(async () => { render(h(HomeSummary, props), root); }); };

it("states the organisation's people, workspaces and the member's role", async () => {
  await show({ orgName: "Halcyon Works", people: 58, workspaces: 3, role: "Member" });
  const text = root.textContent ?? "";
  expect(text).toContain("Halcyon Works");
  expect(text).toContain("People58");
  expect(text).toContain("Workspaces3");
  expect(text).toContain("Your roleMember");
});

it("shows an uncounted headcount as an ellipsis, never as zero", async () => {
  await show({ orgName: "Halcyon Works", workspaces: 1, role: "Member" });
  expect(root.textContent).toContain("People…");
});

it("hides the Approvals card from anyone who may not open Approvals", async () => {
  await show({ orgName: "Halcyon Works", people: 2, workspaces: 1, role: "Member" });
  expect(root.textContent).not.toContain("Approvals");
});

it("counts approvals waiting and opens the section from its button", async () => {
  const open = vi.fn();
  await show({ orgName: "Halcyon Works", people: 2, workspaces: 1, role: "Admin", approvals: 4, onApprovals: open });
  expect(root.textContent).toContain("4");
  expect(root.textContent).toContain("waiting for an approver");
  const btn = [...root.querySelectorAll("button")].find((b) => b.textContent === "Open approvals");
  await act(async () => { btn?.click(); });
  expect(open).toHaveBeenCalledTimes(1);
});
