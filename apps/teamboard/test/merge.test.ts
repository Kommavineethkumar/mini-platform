// @vitest-environment happy-dom
import { expect, it, vi } from "vitest";
import { act } from "preact/test-utils";
import { h, render } from "preact";
import { mini } from "@mini/sdk";
import { TaskProposals } from "../src/TaskProposals";
import type { ProposalReceiptStore } from "../src/proposalPending";
import type { ProposalTools } from "../src/portal";
import { mergeFields, mergeText } from "../../../sdk/js/src/collab";
it("merges independent field changes and disjoint line edits", () => {
  expect(
    mergeFields(
      { title: "old", notes: "one\ntwo\nthree" },
      { title: "new", notes: "one\ntwo\nthree" },
      { title: "old", notes: "ONE\ntwo\nthree" },
    ),
  ).toEqual({ ok: true, value: { title: "new", notes: "ONE\ntwo\nthree" } });
  expect(
    mergeText("one\ntwo\nthree", "ONE\ntwo\nthree", "one\ntwo\nTHREE"),
  ).toBe("ONE\ntwo\nTHREE");
  expect(mergeText("one\ntwo", "new\none\ntwo", "one\nTWO")).toBe(
    "new\none\nTWO",
  );
});
it("never overwrites overlapping changes silently", () => {
  expect(mergeText("one", "mine", "theirs")).toBeNull();
  expect(
    mergeFields({ title: "old" }, { title: "mine" }, { title: "theirs" }),
  ).toEqual({ ok: false, fields: ["title"] });
});

it("does not submit compared edits if the board becomes read-only while keeping their local receipt", async () => {
  const left = { id: "p1", createdBy: { id: "one", name: "One" }, createdAt: 1 };
  const right = { id: "p2", createdBy: { id: "two", name: "Two" }, createdAt: 2 };
  const revision = "a".repeat(64);
  const apply = vi.fn<ProposalTools["apply"]>().mockResolvedValue({ applied: false });
  const tools = {
    list: vi.fn().mockResolvedValue({ proposals: [left, right], applyReceipts: true }),
    preview: vi.fn().mockResolvedValue({ taskId: "task", left, right, mergeRevision: revision, safePatch: { title: "Reviewed title" }, conflicts: [] }),
    apply, receipt: vi.fn(), current: vi.fn(),
  } satisfies ProposalTools;
  let keep!: (saved: boolean) => void;
  const kept = new Promise<boolean>(resolve => { keep = resolve; });
  const receiptStore = { read: vi.fn().mockResolvedValue(undefined), save: vi.fn().mockReturnValue(kept), clear: vi.fn().mockResolvedValue(true) } satisfies ProposalReceiptStore;
  const context = vi.spyOn(mini, "context", "get").mockReturnValue({ workspace: "acct/workspace" });
  const root = document.body.appendChild(document.createElement("div"));
  const show = (writable: boolean) => act(() => render(h(TaskProposals, { id: "task", tools, writable, receiptStore, onClose() {}, onApplied() {} }), root));
  const button = (label: string) => {
    const found = [...root.querySelectorAll("button")].find(b => b.textContent?.trim() === label);
    if (!found) throw new Error(`Missing ${label} button`);
    return found;
  };
  try {
    await show(true);
    await vi.waitFor(() => expect(root.querySelectorAll("select")[0]?.options.length).toBe(3));
    const [first, second] = root.querySelectorAll("select");
    if (!first || !second) throw new Error("Missing proposal selectors");
    await act(() => {
      first.value = "p1"; first.dispatchEvent(new Event("change", { bubbles: true }));
      second.value = "p2"; second.dispatchEvent(new Event("change", { bubbles: true }));
    });
    await act(() => button("Compare").click());
    await vi.waitFor(() => expect(button("Apply compared edits").disabled).toBe(false));
    await act(() => button("Apply compared edits").click());
    expect(receiptStore.save).toHaveBeenCalledTimes(1);
    await show(false);
    await act(async () => { keep(true); await kept; });
    expect(apply).not.toHaveBeenCalled();
    expect(receiptStore.clear).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ mergeRevision: revision }));
  } finally { keep(false); await act(() => render(null, root)); root.remove(); context.mockRestore(); }
});

it.each(["confirmed", "still missing"] as const)("rechecks the exact merge before dismissing when the receipt is %s", async verdict => {
  const record = { requestId: "fixture-merge-request", mergeRevision: "a".repeat(64) };
  const missing = Object.assign(new Error("No matching task proposal apply has been confirmed."), { code: "not_found" });
  const receipt = vi.fn<ProposalTools["receipt"]>().mockRejectedValueOnce(missing);
  if (verdict === "confirmed") receipt.mockResolvedValueOnce({ ...record, taskId: "task", recordedAt: 1, applied: true });
  else receipt.mockRejectedValueOnce(missing);
  const tools = {
    list: vi.fn().mockResolvedValue({ proposals: [], applyReceipts: true }),
    preview: vi.fn(), apply: vi.fn(), receipt, current: vi.fn(),
  } satisfies ProposalTools;
  const receiptStore = { read: vi.fn().mockResolvedValue(record), save: vi.fn(), clear: vi.fn().mockResolvedValue(true) } satisfies ProposalReceiptStore;
  const context = vi.spyOn(mini, "context", "get").mockReturnValue({ workspace: "acct/workspace" });
  const root = document.body.appendChild(document.createElement("div"));
  const button = (title: string) => [...root.querySelectorAll<HTMLButtonElement>("button")].find(b => b.textContent?.trim() === title);
  const click = async (title: string) => {
    await vi.waitFor(() => expect(button(title)?.disabled).toBe(false));
    await act(() => button(title)?.click());
  };
  try {
    await act(() => render(h(TaskProposals, { id: "task", tools, writable: true, receiptStore, onClose() {}, onApplied() {} }), root));
    await click("Check this exact merge");
    expect(receiptStore.clear).not.toHaveBeenCalled();
    await click("Dismiss local merge check");
    expect(receipt.mock.calls).toEqual([["task", record.requestId], ["task", record.requestId]]);
    expect(receiptStore.clear).toHaveBeenCalledExactlyOnceWith(record);
    expect(tools.apply).not.toHaveBeenCalled();
    await vi.waitFor(() => {
      if (verdict === "confirmed") expect(button("Open latest task")).toBeDefined();
      else expect(root.textContent).toContain("The local merge check was dismissed.");
    });
  } finally { await act(() => render(null, root)); root.remove(); context.mockRestore(); }
});

it("keeps proposal picks on a failed refresh but requires a new comparison before applying", async () => {
  const left = { id: "p1", createdBy: { id: "one", name: "One" }, createdAt: 1 };
  const right = { id: "p2", createdBy: { id: "two", name: "Two" }, createdAt: 2 };
  const full = { proposals: [left, right], applyReceipts: false };
  const tools = {
    list: vi.fn().mockResolvedValueOnce(full).mockRejectedValueOnce(new Error("Proposals temporarily unavailable"))
      .mockResolvedValueOnce(full).mockResolvedValueOnce({ ...full, proposals: [left] })
      .mockRejectedValueOnce(Object.assign(new Error("Proposal access changed"), { status: 403 })),
    preview: vi.fn().mockResolvedValue({ taskId: "task", left, right, mergeRevision: "a".repeat(64), safePatch: { title: "Reviewed title" }, conflicts: [] }),
    apply: vi.fn(), receipt: vi.fn(), current: vi.fn(),
  } satisfies ProposalTools;
  const context = vi.spyOn(mini, "context", "get").mockReturnValue({ workspace: "acct/workspace" });
  const root = document.body.appendChild(document.createElement("div"));
  const button = (title: string) => [...root.querySelectorAll<HTMLButtonElement>("button")].find(b => b.textContent?.trim() === title)!;
  const selectors = () => [...root.querySelectorAll("select")];
  try {
    await act(() => render(h(TaskProposals, { id: "task", tools, writable: true, receiptStore: null, onClose() {}, onApplied() {} }), root));
    await vi.waitFor(() => expect(selectors()[0]?.options).toHaveLength(3));
    await act(() => selectors().forEach((select, n) => { select.value = n ? "p2" : "p1"; select.dispatchEvent(new Event("change", { bubbles: true })); }));
    await act(() => button("Compare").click());
    await vi.waitFor(() => expect(button("Apply compared edits").disabled).toBe(false));
    await act(() => button("Refresh proposals").click());
    await vi.waitFor(() => expect(root.textContent).toContain("Proposals temporarily unavailable"));
    expect(selectors().map(select => select.value)).toEqual(["p1", "p2"]);
    expect(button("Compare").disabled).toBe(true);
    expect(button("Apply compared edits").disabled).toBe(true);
    await act(() => { button("Compare").click(); button("Apply compared edits").click(); });
    expect(tools.preview).toHaveBeenCalledTimes(1);
    expect(tools.apply).not.toHaveBeenCalled();

    await act(() => button("Refresh proposals").click());
    expect(selectors().map(select => select.value)).toEqual(["p1", "p2"]);
    await vi.waitFor(() => expect(button("Compare").disabled).toBe(false));
    expect(button("Apply compared edits").disabled).toBe(true);
    await act(() => button("Compare").click());
    await vi.waitFor(() => expect(tools.preview).toHaveBeenCalledTimes(2));
    expect(tools.preview).toHaveBeenLastCalledWith("task", "p1", "p2");
    await vi.waitFor(() => expect(button("Refresh proposals").disabled).toBe(false));
    await act(() => button("Refresh proposals").click());
    await vi.waitFor(() => expect(selectors().map(select => select.value)).toEqual(["p1", ""]));
    expect(button("Compare").disabled).toBe(true);
    expect(tools.apply).not.toHaveBeenCalled();
    await act(() => button("Refresh proposals").click());
    await vi.waitFor(() => expect(root.textContent).toContain("Proposal access changed"));
    expect(selectors().map(select => select.value)).toEqual(["", ""]);
    expect(selectors()[0]?.options).toHaveLength(1);
  } finally { await act(() => render(null, root)); root.remove(); context.mockRestore(); }
});
