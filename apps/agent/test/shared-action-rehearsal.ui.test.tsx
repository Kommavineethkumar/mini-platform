// @vitest-environment happy-dom
import type { Mini } from "@mini/sdk";
import { render } from "preact";
import { act } from "preact/test-utils";
import { expect, it, vi } from "vitest";
import { SharedActionRehearsal } from "../src/ui/SharedActionRehearsal";
import type { SharedPlaybookSelection } from "../src/ui/controllerPlaybooks";
import { fixtureCheckId, fixtureRehearsal, type FixtureRehearsal, type FixturePending } from "../src/ui/playbookFixtureRehearsal";
import { schemaHash, type PlaybookRevision } from "../src/core/playbooks";
import { MemoryKv } from "../src/core/store";
import { previewServiceFixtureAction } from "../src/core/shared-action-fixture";

const pin = { actionId: "mini.fixture.service-record", ownerTeamId: "fixture-team", revision: 1, contractHash: "fixture-hash" };
const policy = previewServiceFixtureAction(pin, pin.ownerTeamId);
  if (!policy) throw new Error("Missing fixture contract");
const shared: SharedPlaybookSelection = {
    target: { key: "fixture", account: "fixture", projectId: "project", projectName: "Project", author: "person" },
    entry: { projectId: "project", playbookId: "playbook", publisherId: "owner", title: "Example", revision: 1, methodHash: "hash" },
  };
const revision: PlaybookRevision = { projectId: "project", id: "playbook", revision: 1, hash: "hash", title: "Example", summary: "",
    steps: [], params: [], tools: [], sharedAction: pin, reviewPoints: [], outcome: "", source: { author: "owner", runId: "run", planId: "plan" }, publishedAt: 1 };

it.each(["preview pending", "preview ready"] as const)("requires a new fixture review after editing with %s", async state => {
  const reviewed = (input: string) => ({ binding: input, plan: { methodHash: "hash", input: { [policy.contract.input]: input } } });
  let finish!: (result: ReturnType<typeof reviewed>) => void;
  const pending = new Promise<ReturnType<typeof reviewed>>(resolve => { finish = resolve; });
  const preview = vi.fn<FixtureRehearsal["preview"]>().mockImplementation(async id => reviewed(id));
  if (state === "preview pending") preview.mockReturnValueOnce(pending);
  const run = vi.fn<FixtureRehearsal["run"]>().mockResolvedValue({ runId: "fixture-run", value: "checked", revision: 1 });
  const api: FixtureRehearsal = { preview, run, contract: policy.contract, pending: async () => undefined,
    check: async () => undefined, dismiss: async () => undefined };
  const actions = { fixtureRehearsal: () => api };
  const root = document.body.appendChild(document.createElement("div"));
  const button = (label: string) => [...root.querySelectorAll("button")].find(b => b.textContent?.trim() === label);
  const fill = (value: string) => {
    const input = root.querySelector<HTMLInputElement>('input[placeholder="example-service"]');
    if (!input) throw new Error("Missing synthetic record input");
    input.value = value;
    input.dispatchEvent(new Event("input", { bubbles: true }));
  };
  try {
    await act(async () => { render(<SharedActionRehearsal actions={actions} shared={shared} revision={revision} />, root); });
    await vi.waitFor(() => expect(button("Review fixture read")).toBeDefined());
    await act(() => fill("old-record"));
    if (state === "preview pending") {
      await act(() => { button("Review fixture read")?.click(); fill("current-record"); });
      await act(async () => { finish(reviewed("old-record")); await pending; });
    } else {
      await act(async () => { button("Review fixture read")?.click(); });
      await vi.waitFor(() => expect(button("Approve and rehearse")).toBeDefined());
      await act(async () => { fill("current-record"); button("Approve and rehearse")?.click(); });
    }
    expect(run).not.toHaveBeenCalled();
    expect(button("Approve and rehearse")).toBeUndefined();
    await act(async () => { button("Review fixture read")?.click(); });
    await vi.waitFor(() => expect(button("Approve and rehearse")).toBeDefined());
    await act(async () => { button("Approve and rehearse")?.click(); button("Approve and rehearse")?.click(); });
    expect(preview.mock.calls).toEqual([["old-record"], ["current-record"]]);
    expect(run).toHaveBeenCalledExactlyOnceWith(reviewed("current-record"));
  } finally {
    finish(reviewed("old-record"));
    await act(() => render(null, root));
    root.remove();
  }
});

it("can retry a failed receipt check without previewing or running an action", async () => {
  let finish = (_receipt: undefined) => {};
  const held = new Promise<undefined>(resolve => { finish = resolve; });
  const pending = vi.fn<FixtureRehearsal["pending"]>()
    .mockRejectedValueOnce(new Error("Fixture storage is unavailable"))
    .mockReturnValueOnce(held);
  const preview = vi.fn<FixtureRehearsal["preview"]>();
  const run = vi.fn<FixtureRehearsal["run"]>();
  const actions = { fixtureRehearsal: (): FixtureRehearsal => ({
    contract: policy.contract, pending, preview, run, check: async () => undefined, dismiss: async () => undefined,
  }) };
  const root = document.body.appendChild(document.createElement("div"));
  const button = (label: string) => [...root.querySelectorAll("button")].find(b => b.textContent?.trim() === label);
  try {
    await act(() => render(<SharedActionRehearsal actions={actions} shared={shared} revision={revision} />, root));
    await vi.waitFor(() => expect(root.textContent).toContain("Fixture storage is unavailable"));
    expect(button("Review fixture read")).toBeUndefined();
    const retry = button("Retry rehearsal status");
    expect(retry).toBeDefined();
    await act(async () => { retry?.click(); retry?.click(); });
    expect(pending).toHaveBeenCalledTimes(2);
    expect(button("Review fixture read")).toBeUndefined();
    await act(async () => { finish(undefined); await held; });
    await vi.waitFor(() => expect(button("Review fixture read")).toBeDefined());
    expect(preview).not.toHaveBeenCalled();
    expect(run).not.toHaveBeenCalled();
  } finally {
    finish(undefined);
    await act(() => render(null, root));
    root.remove();
  }
});

it("drops a late rehearsal preview when the pinned revision changes", async () => {
  const review = (input: string) => ({ binding: input, plan: { methodHash: "hash", input: { [policy.contract.input]: input } } });
  let release!: (value: ReturnType<typeof review>) => void;
  const held = new Promise<ReturnType<typeof review>>(resolve => { release = resolve; });
  const api = (preview: FixtureRehearsal["preview"]): FixtureRehearsal => ({
    preview, run: vi.fn<FixtureRehearsal["run"]>().mockResolvedValue({ runId: "new-run", value: "checked", revision: 2 }),
    contract: policy.contract, pending: async () => undefined, check: async () => undefined, dismiss: async () => undefined,
  });
  const first = api(vi.fn().mockReturnValue(held));
  const second = api(vi.fn(async id => review(id)));
  const actions = { fixtureRehearsal: (_shared: SharedPlaybookSelection, selected: PlaybookRevision) => selected.revision === 1 ? first : second };
  const root = document.body.appendChild(document.createElement("div"));
  const button = (label: string) => [...root.querySelectorAll("button")].find(b => b.textContent?.trim() === label);
  const fill = (value: string) => {
    const field = root.querySelector<HTMLInputElement>('input[placeholder="example-service"]');
    if (!field) throw new Error("Missing synthetic record input");
    field.value = value; field.dispatchEvent(new Event("input", { bubbles: true }));
  };
  const draw = (selected: PlaybookRevision) => act(() => render(<SharedActionRehearsal actions={actions} shared={shared} revision={selected} />, root));
  try {
    await draw(revision);
    await vi.waitFor(() => expect(button("Review fixture read")).toBeDefined());
    await act(() => fill("old-record"));
    await act(() => button("Review fixture read")?.click());
    expect(first.preview).toHaveBeenCalledExactlyOnceWith("old-record");
    await draw({ ...revision, revision: 2, sharedAction: { ...pin, revision: 2 } });
    await act(async () => { release(review("old-record")); await held; });
    expect(button("Approve and rehearse")).toBeUndefined();
    expect(first.run).not.toHaveBeenCalled();
    expect(second.run).not.toHaveBeenCalled();

    await act(() => fill("fresh-record"));
    await act(() => button("Review fixture read")?.click());
    await vi.waitFor(() => expect(button("Approve and rehearse")).toBeDefined());
    await act(async () => button("Approve and rehearse")?.click());
    expect(second.run).toHaveBeenCalledExactlyOnceWith(review("fresh-record"));
  } finally {
    release(review("old-record"));
    await act(() => render(null, root));
    root.remove();
  }
});

it("keeps the exact rehearsal check when Keep comes before a stale confirmation", async () => {
  const check = vi.fn<FixtureRehearsal["check"]>().mockResolvedValue(undefined);
  const dismiss = vi.fn<FixtureRehearsal["dismiss"]>().mockResolvedValue(undefined);
  const preview = vi.fn<FixtureRehearsal["preview"]>();
  const run = vi.fn<FixtureRehearsal["run"]>();
  const api: FixtureRehearsal = { preview, run, contract: policy.contract,
    pending: async () => ({ v: 1, requestId: "fixture-request", binding: "a".repeat(64) }), check, dismiss };
  const actions = { fixtureRehearsal: () => api };
  const root = document.body.appendChild(document.createElement("div"));
  const button = (label: string) => [...root.querySelectorAll("button")].find(b => b.textContent?.trim() === label);
  try {
    await act(async () => render(<SharedActionRehearsal actions={actions} shared={shared} revision={revision} />, root));
    await vi.waitFor(() => expect(button("Check rehearsal result")).toBeDefined());
    await act(async () => button("Check rehearsal result")?.click());
    expect(root.textContent).toContain("No result is recorded yet.");
    await vi.waitFor(() => expect(button("Dismiss local check")?.disabled).toBe(false));
    await act(() => button("Dismiss local check")?.click());
    await vi.waitFor(() => expect(button("Confirm local dismissal")?.disabled).toBe(false));
    const original = (button("Confirm local dismissal") as HTMLButtonElement);
    await act(async () => { button("Keep checking")?.click(); original.click(); });
    expect(dismiss).not.toHaveBeenCalled();
    expect(button("Check rehearsal result")).toBeDefined();
    await act(() => button("Dismiss local check")?.click());
    await vi.waitFor(() => expect(button("Confirm local dismissal")?.disabled).toBe(false));
    await act(async () => { const confirm = (button("Confirm local dismissal") as HTMLButtonElement); confirm.click(); confirm.click(); });
    expect(dismiss).toHaveBeenCalledTimes(1);
    expect(button("Check rehearsal result")).toBeUndefined();
    expect(check).toHaveBeenCalledTimes(1);
    expect(preview).not.toHaveBeenCalled();
    expect(run).not.toHaveBeenCalled();
  } finally {
    await act(() => render(null, root));
    root.remove();
  }
});

it.each(["still missing", "saved receipt"] as const)("retires the prior dismissal review when rechecking the same rehearsal (%s)", async outcome => {
  let fail = () => {};
  const held = new Promise<never>((_, reject) => { fail = () => reject(new Error("Fixture receipt unavailable")); });
  const settled = held.catch(() => {});
  const check = vi.fn<FixtureRehearsal["check"]>()
    .mockResolvedValueOnce(undefined)
    .mockReturnValueOnce(held)
    .mockResolvedValueOnce(outcome === "still missing" ? undefined : { runId: "confirmed-fixture-run", value: "confirmed", revision: 1 });
  const preview = vi.fn<FixtureRehearsal["preview"]>(), run = vi.fn<FixtureRehearsal["run"]>(), dismiss = vi.fn<FixtureRehearsal["dismiss"]>();
  const api: FixtureRehearsal = { preview, run, check, dismiss, contract: policy.contract,
    pending: async () => ({ v: 1, requestId: "fixture-request", binding: "a".repeat(64) }) };
  const actions = { fixtureRehearsal: () => api };
  const root = document.body.appendChild(document.createElement("div"));
  const button = (label: string) => [...root.querySelectorAll("button")].find(b => b.textContent?.trim() === label);
  const click = async (label: string) => {
    const target = button(label);
    expect(target).toBeDefined();
    await act(async () => { target?.click(); });
  };
  const staleReviewGone = () => {
    expect(root.textContent).not.toContain("No result is recorded yet.");
    expect(button("Confirm local dismissal")).toBeUndefined();
    expect(button("Dismiss local check")).toBeUndefined();
  };
  try {
    await act(() => render(<SharedActionRehearsal actions={actions} shared={shared} revision={revision} />, root));
    await vi.waitFor(() => expect(button("Check rehearsal result")?.disabled).toBe(false));
    await click("Check rehearsal result");
    await click("Dismiss local check");
    const old = button("Confirm local dismissal");
    expect(old?.disabled).toBe(false);
    await act(() => {
      const status = button("Check rehearsal result");
      status?.click();
      status?.click();
      old?.click();
    });
    expect(check).toHaveBeenCalledTimes(2);
    staleReviewGone();
    expect(root.querySelector('[role="status"]')?.textContent).toContain("Checking the rehearsal result");
    await act(async () => { fail(); await settled; });
    expect(root.textContent).toContain("Fixture receipt unavailable");
    staleReviewGone();
    expect(button("Check rehearsal result")?.disabled).toBe(false);

    await click("Check rehearsal result");
    expect(button("Confirm local dismissal")).toBeUndefined();
    if (outcome === "still missing") {
      expect(root.textContent).toContain("No result is recorded yet.");
      expect(button("Dismiss local check")?.disabled).toBe(false);
    } else {
      expect(root.textContent).toContain("rehearsal confirmed-fixture-run");
      expect(button("Dismiss local check")).toBeUndefined();
      expect(button("Check rehearsal result")).toBeUndefined();
    }
    expect(check.mock.calls).toEqual(Array.from({ length: 3 }, () => [fixtureCheckId("fixture-request")]));
    expect(preview).not.toHaveBeenCalled();
    expect(run).not.toHaveBeenCalled();
    expect(dismiss).not.toHaveBeenCalled();
  } finally { fail(); await act(() => render(null, root)); root.remove(); }
});

it("requires a read-only status retry when both the rehearsal reply and saved check are unavailable", async () => {
  const preview = vi.fn<FixtureRehearsal["preview"]>().mockImplementation(async input => ({
    binding: input, plan: { methodHash: "hash", input: { [policy.contract.input]: input } },
  }));
  const run = vi.fn<FixtureRehearsal["run"]>().mockRejectedValue(new Error("Result reply lost"));
  const pending = vi.fn<FixtureRehearsal["pending"]>()
    .mockResolvedValueOnce(undefined)
    .mockRejectedValueOnce(new Error("Saved check unreadable"))
    .mockResolvedValueOnce({ v: 1, requestId: "fixture-request", binding: "a".repeat(64) });
  const check = vi.fn<FixtureRehearsal["check"]>().mockResolvedValue({ runId: "fixture-run", value: "checked", revision: 1 });
  const api: FixtureRehearsal = { preview, run, pending, check, contract: policy.contract, dismiss: async () => undefined };
  const actions = { fixtureRehearsal: () => api };
  const root = document.body.appendChild(document.createElement("div"));
  const button = (label: string) => [...root.querySelectorAll("button")].find(b => b.textContent?.trim() === label);
  try {
    await act(() => render(<SharedActionRehearsal actions={actions} shared={shared} revision={revision} />, root));
    await vi.waitFor(() => expect(button("Review fixture read")).toBeDefined());
    const field = root.querySelector<HTMLInputElement>('input[placeholder="example-service"]');
    if (!field) throw new Error("Missing synthetic record input");
    await act(() => {
      field.value = "fixture-record";
      field.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await act(async () => button("Review fixture read")?.click());
    await vi.waitFor(() => expect(button("Approve and rehearse")?.disabled).toBe(false));
    await act(async () => button("Approve and rehearse")?.click());
    expect(run).toHaveBeenCalledTimes(1);
    await vi.waitFor(() => expect(root.textContent).toMatch(/saved check|Saved check/));
    expect(pending).toHaveBeenCalledTimes(2);
    expect(button("Review fixture read")).toBeUndefined();
    const retry = button("Retry rehearsal status");
    expect(retry).toBeDefined();
    await act(async () => retry?.click());
    expect(pending).toHaveBeenCalledTimes(3);
    expect(button("Review fixture read")).toBeUndefined();
    await vi.waitFor(() => expect(button("Check rehearsal result")?.disabled).toBe(false));
    await act(async () => button("Check rehearsal result")?.click());
    expect(check).toHaveBeenCalledTimes(1);
    expect(run).toHaveBeenCalledTimes(1);
    await vi.waitFor(() => expect(root.textContent).toContain("rehearsal fixture-run"));
  } finally {
    await act(() => render(null, root));
    root.remove();
  }
});

it.each(["Check rehearsal result", "Confirm local dismissal"] as const)(
  "does not use a replacement receipt through the old %s control", async staleAction => {
    const selected = { ...revision, sharedAction: { ...pin, contractHash: schemaHash(policy.contract) } };
    const { target, entry } = shared;
    const journal = `fixture-rehearsal:v1:${schemaHash([null, target.key, target.account, target.author,
      target.projectId, entry.publisherId, entry.playbookId, entry.revision, entry.methodHash])}`;
    const old: FixturePending = { v: 1, requestId: "original-fixture-request", binding: "a".repeat(64) };
    const current: FixturePending = { v: 1, requestId: "replacement-fixture-request", binding: "b".repeat(64) };
    const kv = new MemoryKv();
    const request = vi.fn(async (_account: string, method: string, path: string) => {
      expect(method).toBe("GET");
      expect(path).toContain("/fixture-receipts/");
      return { state: "unconfirmed" };
    });
    const mini = { portal: { request } } as unknown as Mini;
    const actions = { fixtureRehearsal: () => fixtureRehearsal({
      mini, kv, store: { getRun: async () => undefined }, catalog: () => [], mode: () => "read",
    }, shared, selected, () => {}) };
    const root = document.body.appendChild(document.createElement("div"));
    const button = (label: string) => [...root.querySelectorAll("button")].find(b => b.textContent?.trim() === label);
    const press = async (label: string) => {
      await vi.waitFor(() => expect(button(label)?.disabled).toBe(false));
      await act(async () => button(label)?.click());
    };
    try {
      await kv.set(journal, old);
      await act(() => render(<SharedActionRehearsal actions={actions} shared={shared} revision={selected} />, root));
      await press("Check rehearsal result");
      expect(request.mock.calls.map(call => call[2].split("/").at(-1)?.split("?")[0])).toEqual([old.requestId]);
      if (staleAction === "Confirm local dismissal") await press("Dismiss local check");

      // A second pane replaced the old local check while this review was still displayed.
      await kv.set(journal, current);
      await press(staleAction);
      await act(async () => { await new Promise(resolve => setTimeout(resolve, 0)); });
      expect(await kv.get(journal)).toEqual(current);
      expect(request).toHaveBeenCalledTimes(1);
      expect(root.textContent).toContain("This rehearsal check changed.");
      expect(button("Confirm local dismissal")).toBeUndefined();
      expect(button("Review fixture read")).toBeUndefined();

      await press("Retry rehearsal status");
      expect(request).toHaveBeenCalledTimes(1);
      await press("Check rehearsal result");
      expect(request.mock.calls.map(call => call[2].split("/").at(-1)?.split("?")[0])).toEqual([old.requestId, current.requestId]);
      expect(await kv.get(journal)).toEqual(current);
      if (staleAction === "Confirm local dismissal") {
        await press("Dismiss local check");
        await press("Confirm local dismissal");
        await vi.waitFor(async () => expect(await kv.get(journal)).toBeUndefined());
        expect(request.mock.calls.map(call => call[2].split("/").at(-1)?.split("?")[0]))
          .toEqual([old.requestId, current.requestId, current.requestId]);
      }
    } finally {
      await act(() => render(null, root));
      root.remove();
    }
  },
);
