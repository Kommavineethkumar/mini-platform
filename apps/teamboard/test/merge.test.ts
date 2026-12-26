// @vitest-environment happy-dom
import { expect, it, vi } from "vitest";
import { act } from "preact/test-utils";
import { h, render } from "preact";
import { mini } from "@mini/sdk";
import { TaskProposals } from "../src/TaskProposals";
import type { ProposalReceiptStore } from "../src/proposalPending";
import type { ProposalTools } from "../src/portal";
import { mergeFields, mergeText } from "../../../sdk/js/src/collab";

const must = <T>(value: T | null | undefined, what = "value"): T => {
  if (value == null) throw new Error(`missing ${what}`);
  return value;
};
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
    const said = root.querySelector('.sr-only[role="status"]');
    await vi.waitFor(() => expect(root.querySelectorAll("select")[0]?.options.length).toBe(3));
    expect(said?.textContent).toBe("");
    const [first, second] = root.querySelectorAll("select");
    if (!first || !second) throw new Error("Missing proposal selectors");
    await act(() => {
      first.value = "p1"; first.dispatchEvent(new Event("change", { bubbles: true }));
      second.value = "p2"; second.dispatchEvent(new Event("change", { bubbles: true }));
    });
    await act(() => button("Compare").click());
    await vi.waitFor(() => expect(button("Apply compared edits").disabled).toBe(false));
    expect(said?.textContent).toBe("The comparison is below. There are no conflicts.");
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
  const button = (title: string) => must([...root.querySelectorAll<HTMLButtonElement>("button")].find(b => b.textContent?.trim() === title), `button ${title}`);
  const selectors = () => [...root.querySelectorAll("select")];
  try {
    await act(() => render(h(TaskProposals, { id: "task", tools, writable: true, receiptStore: null, onClose() {}, onApplied() {} }), root));
    await vi.waitFor(() => expect(selectors()[0]?.options).toHaveLength(3));
    await act(() => selectors().forEach((select, n) => { select.value = n ? "p2" : "p1"; select.dispatchEvent(new Event("change", { bubbles: true })); }));
    await act(() => button("Compare").click());
    await vi.waitFor(() => expect(button("Apply compared edits").disabled).toBe(false));
    await act(() => button("Refresh proposals").click());
    await vi.waitFor(() => expect(root.textContent).toContain("Proposals temporarily unavailable"));
    expect(root.textContent).not.toContain("A selected proposal is no longer listed.");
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
    expect(root.textContent).not.toContain("A selected proposal is no longer listed.");
    expect(selectors().map(select => select.value)).toEqual(["", ""]);
    expect(selectors()[0]?.options).toHaveLength(1);
  } finally { await act(() => render(null, root)); root.remove(); context.mockRestore(); }
});

it.each([
  { role: "editor", writable: true },
  { role: "read-only reviewer", writable: false },
])("explains when a selected proposal is no longer listed for the $role", async ({ writable }) => {
  const first = { id: "first", createdBy: { id: "first-author", name: "First" }, createdAt: 1 };
  const selected = { id: "selected", createdBy: { id: "second-author", name: "Second" }, createdAt: 2 };
  const replacement = { ...selected, id: "replacement", createdAt: 3 };
  const comparison = {
    taskId: "task", left: first, right: selected, mergeRevision: "a".repeat(64),
    safePatch: { notes: "Older proposal notes" }, conflicts: [],
  };
  const latest = { proposals: writable ? [first, replacement] : [], applyReceipts: true };
  let release!: () => void;
  const held = new Promise<typeof latest>(resolve => { release = () => resolve(latest); });
  const tools = {
    list: vi.fn().mockResolvedValueOnce({ proposals: [first, selected], applyReceipts: true }).mockReturnValueOnce(held),
    preview: vi.fn().mockResolvedValueOnce(comparison)
      .mockResolvedValueOnce({ ...comparison, right: replacement, mergeRevision: "b".repeat(64), safePatch: { notes: "Replacement proposal notes" } }),
    apply: vi.fn(), receipt: vi.fn(), current: vi.fn(),
  } satisfies ProposalTools;
  const context = vi.spyOn(mini, "context", "get").mockReturnValue({
    account: "acct", org: "org", workspace: "acct/workspace", project: "project",
  });
  const root = document.body.appendChild(document.createElement("div"));
  const button = (name: string) => must([...root.querySelectorAll("button")].find(b => b.textContent?.trim() === name), name);
  const select = (i: number, id: string) => act(() => {
    const el = must(root.querySelectorAll("select")[i], "proposal selector");
    el.value = id;
    el.dispatchEvent(new Event("change", { bubbles: true }));
  });
  const feedback = () => root.querySelector('[role="status"]')?.textContent;
  try {
    await act(() => render(h(TaskProposals, { id: "task", actor: writable ? "editor" : "reader", tools, writable,
      receiptStore: null, onClose() {}, onApplied() {} }), root));
    await vi.waitFor(() => expect(root.querySelector('option[value="selected"]')).not.toBeNull());
    expect(feedback()).toBe("");
    await select(0, first.id);
    await select(1, selected.id);
    await act(() => button("Compare").click());
    await vi.waitFor(() => expect(root.textContent).toContain("Older proposal notes"));
    await act(() => button("Refresh proposals").click());
    expect(feedback()).toBe("");
    expect(root.querySelector('option[value="selected"]')).not.toBeNull();
    expect(button("Compare").disabled).toBe(true);
    await act(async () => { release(); await held; });
    await vi.waitFor(() => expect(root.querySelector('option[value="selected"]')).toBeNull());
    const afterRefresh = feedback();
    expect([...root.querySelectorAll("select")].map(el => el.value)).toEqual(writable ? [first.id, ""] : ["", ""]);
    expect(root.textContent).not.toContain("Older proposal notes");
    expect(button("Compare").disabled).toBe(true);
    expect(tools.preview.mock.calls).toEqual([["task", first.id, selected.id]]);
    if (writable) {
      await select(1, replacement.id);
      expect(feedback()).toBe("");
      await act(() => button("Compare").click());
      await vi.waitFor(() => expect(root.textContent).toContain("Replacement proposal notes"));
      expect(tools.preview.mock.calls).toEqual([["task", first.id, selected.id], ["task", first.id, replacement.id]]);
    } else {
      expect(root.textContent).toContain("No current proposals for this task.");
      expect(root.textContent).not.toContain("Apply compared edits");
    }
    expect(tools.list.mock.calls).toEqual([["task"], ["task"]]);
    expect(tools.apply).not.toHaveBeenCalled();
    expect(tools.receipt).not.toHaveBeenCalled();
    expect(tools.current).not.toHaveBeenCalled();
    expect(afterRefresh).toBe(writable ? "A selected proposal is no longer listed." : "Neither selected proposal is still listed.");
  } finally { release(); await act(() => render(null, root)); root.remove(); context.mockRestore(); }
});

it.each(["same", "changed", "failed"] as const)("keeps unsent choices on a directly repeated Compare only when the proof is %s", async mode => {
  const left = { id: "left", createdBy: { id: "one", name: "One" }, createdAt: 1 };
  const right = { id: "right", createdBy: { id: "two", name: "Two" }, createdAt: 2 };
  const comparison = {
    taskId: "task", left, right, mergeRevision: "a".repeat(64), safePatch: { notes: "Verified teammate notes" },
    conflicts: [{ field: "title" as const, current: "Existing title", left: "One’s title", right: "Two’s title" }],
  };
  let settle!: (value: typeof comparison) => void;
  let refuse!: (error: Error) => void;
  const held = new Promise<typeof comparison>((resolve, reject) => { settle = resolve; refuse = reject; });
  const tools = {
    list: vi.fn().mockResolvedValue({ proposals: [left, right], applyReceipts: false }),
    preview: vi.fn<ProposalTools["preview"]>().mockResolvedValueOnce(comparison).mockReturnValueOnce(held).mockResolvedValueOnce(comparison),
    apply: vi.fn(), receipt: vi.fn(), current: vi.fn(),
  } satisfies ProposalTools;
  const context = vi.spyOn(mini, "context", "get").mockReturnValue({
    account: "acct", org: "org", workspace: "acct/workspace", project: "project",
  });
  const root = document.body.appendChild(document.createElement("div"));
  const button = (label: string) => must([...root.querySelectorAll("button")].find(b => b.textContent?.trim() === label), label);
  const radios = () => [...root.querySelectorAll<HTMLInputElement>('input[type="radio"]')];
  try {
    await act(() => render(h(TaskProposals, { id: "task", actor: "reviewer", writable: true, receiptStore: null, tools,
      onClose() {}, onApplied() {} }), root));
    await vi.waitFor(() => expect(root.querySelector('option[value="right"]')).not.toBeNull());
    await act(() => [...root.querySelectorAll("select")].forEach((select, i) => {
      select.value = i ? right.id : left.id;
      select.dispatchEvent(new Event("change", { bubbles: true }));
    }));
    await act(() => button("Compare").click());
    await vi.waitFor(() => expect(radios()).toHaveLength(3));
    await act(() => must(radios()[1], "second teammate").click());
    expect(radios()[1]?.checked).toBe(true);
    const compare = button("Compare"), apply = button("Apply compared edits");
    expect(apply.disabled).toBe(false);

    await act(() => { compare.click(); compare.click(); apply.click(); });
    expect(tools.preview.mock.calls).toEqual([["task", "left", "right"], ["task", "left", "right"]]);
    expect(radios()).toHaveLength(0);
    expect(apply.disabled).toBe(true);
    expect(tools.apply).not.toHaveBeenCalled();

    if (mode === "failed") {
      await act(async () => { refuse(new Error("Could not compare the proposals")); await held.catch(() => {}); });
      expect(root.textContent).toContain("Could not compare the proposals");
      expect(radios()).toHaveLength(0);
      expect(apply.disabled).toBe(true);
      await act(() => compare.click());
    } else {
      const latest = mode === "same" ? comparison : { ...comparison,
        conflicts: [{ ...must(comparison.conflicts[0]), right: "Two’s revised title" }],
      };
      await act(async () => { settle(latest); await held; });
    }
    await vi.waitFor(() => expect(radios()).toHaveLength(3));
    expect(radios()[1]?.checked).toBe(mode === "same");
    expect(apply.disabled).toBe(mode !== "same");
    expect(tools.list.mock.calls).toEqual([["task"]]);
    expect(tools.preview).toHaveBeenCalledTimes(mode === "failed" ? 3 : 2);
    expect(tools.apply).not.toHaveBeenCalled();
    expect(tools.receipt).not.toHaveBeenCalled();
  } finally {
    settle(comparison);
    await act(() => render(null, root));
    root.remove();
    context.mockRestore();
  }
});

it.each(["same", "changed conflict", "changed safe text", "changed revision", "different same-name proposal",
  "scope returns", "actor changes", "permission returns", "refused", "compare timeout then same",
  "compare timeout then changed conflict", "compare refused then same", "compare incomplete then same",
  "successful same", "successful changed conflict", "successful duplicate pick", "successful scope returns",
  "merge check timeout then same", "merge check timeout then changed conflict", "merge check timeout then scope returns",
  "merge check timeout then pending", "merge check unreadable then same"] as const)
("restores unsent conflict choices only for the same verified refresh comparison (%s)", async scenario => {
  const left = { id:"left", createdBy:{ id:"one", name:"One" }, createdAt:1 };
  const right = { id:"right", createdBy:{ id:"two", name:"Two" }, createdAt:2 };
  const alternate = { ...right, id:"other", createdBy:{ id:"other", name:right.createdBy.name } };
  const local = scenario.startsWith("merge check");
  const list = { proposals:[left, right, alternate], applyReceipts:local };
  const initial = {
    taskId:"task", left, right, mergeRevision:"a".repeat(64), safePatch:{ notes:"Reviewed notes" },
    conflicts:[{ field:"title" as const, current:"Current text", left:"One’s title", right:"Two’s title" }],
  };
  const next = { ...initial,
    mergeRevision:scenario === "changed revision" ? "b".repeat(64) : initial.mergeRevision,
    right:scenario === "different same-name proposal" ? alternate : right,
    safePatch: scenario === "changed safe text" ? { notes:"Unseen notes" } : initial.safePatch,
    conflicts: scenario.endsWith("changed conflict") ? [{ ...must(initial.conflicts[0], "first conflict"), right:"Unseen replacement" }] : initial.conflicts,
  };
  const error = scenario === "refused" ? Object.assign(new Error("Proposal refresh refused"), { status:403 }) : new Error("Temporary refresh failure");
  const preview = vi.fn<ProposalTools["preview"]>().mockResolvedValueOnce(initial);
  const compareError = scenario.startsWith("compare timeout")
    ? Object.assign(new Error("Comparison timed out"), { code:"timeout" })
    : scenario === "compare refused then same" ? Object.assign(new Error("Comparison refused"), { status:403 }) : undefined;
  if (compareError) preview.mockRejectedValueOnce(compareError);
  if (scenario === "compare incomplete then same") preview.mockResolvedValueOnce({ ...initial, mergeRevision:"" });
  const retriedCompare = !!compareError || scenario === "compare incomplete then same";
  preview.mockResolvedValueOnce(next);
  const refreshed = scenario.startsWith("successful");
  const listProposals = vi.fn().mockResolvedValueOnce(list);
  const receiptError = scenario === "merge check unreadable then same"
    ? new Error("Mini could not read this saved merge check.")
    : Object.assign(new Error("Local merge check timed out"), { code:"timeout" });
  const pendingCheck = scenario === "merge check timeout then pending"
    ? { requestId:"fixture-merge-request", mergeRevision:initial.mergeRevision } : undefined;
  const read = vi.fn<ProposalReceiptStore["read"]>().mockResolvedValueOnce(undefined)
    .mockRejectedValueOnce(receiptError).mockResolvedValueOnce(pendingCheck);
  const receiptStore = local ? { read, save:vi.fn(), clear:vi.fn() } : null;
  if (local) listProposals.mockResolvedValueOnce(list);
  else if (refreshed) listProposals.mockResolvedValueOnce(scenario === "successful duplicate pick"
    ? { ...list, proposals:[left, right, { ...right }, alternate] } : list);
  else listProposals.mockRejectedValueOnce(error).mockResolvedValueOnce(list);
  const tools = {
    list:listProposals, preview,
    apply:vi.fn(), receipt:vi.fn(), current:vi.fn(),
  } satisfies ProposalTools;
  const originalScope = { account:"acct", org:"org", workspace:"acct/workspace", project:"project" };
  const context = vi.spyOn(mini, "context", "get").mockReturnValue(originalScope);
  const listeners = new Set<() => void>();
  const events = vi.spyOn(mini, "on").mockImplementation((event, fn) => {
    if (event === "context") listeners.add(fn as () => void);
    return () => { listeners.delete(fn as () => void); };
  });
  const root = document.body.appendChild(document.createElement("div"));
  const button = (title: string) => must([...root.querySelectorAll<HTMLButtonElement>("button")].find(b => b.textContent?.trim() === title), `button ${title}`);
  const radios = () => [...root.querySelectorAll<HTMLInputElement>('input[type="radio"]')];
  const show = (writable = true, actor = "reviewer") => act(() => render(h(TaskProposals, {
    id:"task", actor, tools, writable, receiptStore, onClose() {}, onApplied() {},
  }), root));
  const select = (rightId: string) => act(() => [...root.querySelectorAll("select")].forEach((node, n) => {
    node.value = n ? rightId : left.id;
    node.dispatchEvent(new Event("change", { bubbles:true }));
  }));
  try {
    await show();
    await vi.waitFor(() => expect(root.querySelector('option[value="right"]')).not.toBeNull());
    await select(right.id);
    await act(() => button("Compare").click());
    await vi.waitFor(() => expect(radios()).toHaveLength(3));
    await act(() => must(radios()[1], "second choice").click());
    expect(radios()[1]?.checked).toBe(true);
    expect(button("Apply compared edits").disabled).toBe(false);

    await act(() => button("Refresh proposals").click());
    if (refreshed) await vi.waitFor(() => expect(button("Compare").disabled).toBe(false));
    else {
      const message = !local ? error.message : scenario === "merge check unreadable then same"
        ? receiptError.message : "That took too long. Try again.";
      await vi.waitFor(() => expect(root.textContent).toContain(message));
    }
    if (local) {
      expect(button("Compare").disabled).toBe(true);
      expect(listProposals.mock.calls).toEqual([["task"]]);
      expect(read).toHaveBeenCalledTimes(2);
    }
    expect(radios()).toHaveLength(0);
    expect(button("Apply compared edits").disabled).toBe(true);
    if (scenario.endsWith("scope returns")) await act(() => {
      context.mockReturnValue({ ...originalScope, workspace:"acct/other" });
      listeners.forEach(fn => { fn(); });
      context.mockReturnValue(originalScope);
      listeners.forEach(fn => { fn(); });
    });
    if (scenario === "actor changes") await show(true, "other-reviewer");
    if (scenario === "permission returns") { await show(false); await show(); }

    if (!refreshed) {
      await act(() => button("Refresh proposals").click());
      await vi.waitFor(() => expect(button(pendingCheck ? "Check this exact merge" : "Refresh proposals").disabled).toBe(false));
    }
    if (local) {
      expect(read).toHaveBeenCalledTimes(3);
      expect(radios()).toHaveLength(0);
      expect(tools.preview).toHaveBeenCalledTimes(1);
      expect(listProposals.mock.calls).toEqual([["task"], ["task"]]);
      expect(receiptStore?.save).not.toHaveBeenCalled();
      expect(receiptStore?.clear).not.toHaveBeenCalled();
    }
    if (pendingCheck) {
      expect(button("Check this exact merge").disabled).toBe(false);
      expect(button("Compare").disabled).toBe(true);
      expect(button("Apply compared edits").disabled).toBe(true);
      expect(tools.receipt).not.toHaveBeenCalled();
      expect(tools.apply).not.toHaveBeenCalled();
      return;
    }
    if (scenario === "refused" || scenario === "different same-name proposal") await select(next.right.id);
    expect(button("Apply compared edits").disabled).toBe(true);
    await act(() => button("Compare").click());
    if (retriedCompare) {
      const comparisonMessage = scenario.startsWith("compare timeout") ? "That took too long. Try again."
        : compareError?.message ?? "Portal did not return the selected proposal pair.";
      await vi.waitFor(() => expect(root.textContent).toContain(comparisonMessage));
      expect(radios()).toHaveLength(0);
      expect(button("Apply compared edits").disabled).toBe(true);
      expect(tools.preview).toHaveBeenCalledTimes(2);
      await act(() => button("Compare").click());
    }
    await vi.waitFor(() => expect(radios()).toHaveLength(3));
    const restored = scenario === "same" || scenario === "compare timeout then same" || scenario === "successful same" || scenario === "merge check timeout then same";
    expect(radios().map(radio => radio.checked)).toEqual([false, restored, false]);
    expect(button("Apply compared edits").disabled).toBe(!restored);
    expect(tools.list.mock.calls).toEqual(refreshed || local ? [["task"], ["task"]] : [["task"], ["task"], ["task"]]);
    const pair = ["task", left.id, next.right.id];
    expect(tools.preview.mock.calls).toEqual([["task", left.id, right.id], pair, ...(retriedCompare ? [pair] : [])]);
    expect(tools.apply).not.toHaveBeenCalled();
    expect(tools.receipt).not.toHaveBeenCalled();
  } finally {
    await act(() => render(null, root));
    root.remove();
    context.mockRestore();
    events.mockRestore();
  }
});
