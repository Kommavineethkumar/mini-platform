// @vitest-environment happy-dom
import { render } from "preact";
import { act } from "preact/test-utils";
import { expect, it, vi } from "vitest";
import { SharedActionRehearsal } from "../src/ui/SharedActionRehearsal";
import type { SharedPlaybookSelection } from "../src/ui/controllerPlaybooks";
import type { FixtureRehearsal } from "../src/ui/playbookFixtureRehearsal";
import type { PlaybookRevision } from "../src/core/playbooks";
import { previewServiceFixtureAction } from "../src/core/shared-action-fixture";

it.each(["preview pending", "preview ready"] as const)("requires a new fixture review after editing with %s", async state => {
  const pin = { actionId: "mini.fixture.service-record", ownerTeamId: "fixture-team", revision: 1, contractHash: "fixture-hash" };
  const policy = previewServiceFixtureAction(pin, pin.ownerTeamId);
  if (!policy) throw new Error("Missing fixture contract");
  const shared: SharedPlaybookSelection = {
    target: { key: "fixture", account: "fixture", projectId: "project", projectName: "Project", author: "person" },
    entry: { projectId: "project", playbookId: "playbook", publisherId: "owner", title: "Example", revision: 1, methodHash: "hash" },
  };
  const revision: PlaybookRevision = { projectId: "project", id: "playbook", revision: 1, hash: "hash", title: "Example", summary: "",
    steps: [], params: [], tools: [], sharedAction: pin, reviewPoints: [], outcome: "", source: { author: "owner", runId: "run", planId: "plan" }, publishedAt: 1 };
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
