// @vitest-environment happy-dom
// Labs: Worktree setup file. The "New worktree thread" dialog showing what `.mini/worktree.json` asks for, the Changes
// pane following the setup script, and the controller that reads the file, records the approval and starts the script.
import { MiniApiError } from "@mini/sdk";
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { K } from "../src/core/store";
import { SETUP_TIMEOUT_MS, setupHash, type WorktreeSeedPlan } from "../src/core/worktree-config";
import { ChangesPane } from "../src/ui/ChangesPane";
import { Controller, type UiState } from "../src/ui/controller";
import { reviewNoteQueues } from "../src/ui/reviewNotes";
import { WorktreeDialog } from "../src/ui/WorktreeDialog";
import { CONFIG, REPO, WT, config, seedHost, seedInit } from "./worktreeSeedFixture";

let root: HTMLElement;
beforeEach(() => { root = document.body.appendChild(document.createElement("div")); });
afterEach(async () => {
  await act(() => render(null, root));
  root.remove();
  reviewNoteQueues.reset();
  vi.useRealTimers();
});

const button = (label: string) => {
  const found = [...root.querySelectorAll("button")].find((el) => el.textContent?.trim() === label);
  if (!found) throw new Error(`Missing button: ${label}`);
  return found;
};
const statuses = () => [...root.querySelectorAll('[role="status"]')].map((el) => el.textContent);

describe("New worktree thread dialog", () => {
  const SCRIPT = "pnpm install --offline";
  const HASH = setupHash(SCRIPT);

  async function dialog(plan?: WorktreeSeedPlan | null | "absent" | "rejects") {
    const make = vi.fn<Controller["newWorktreeThread"]>().mockResolvedValue("thread");
    const c = {
      newWorktreeThread: make,
      gitBranches: vi.fn<Controller["gitBranches"]>().mockResolvedValue({ branches: [], current: "main" }),
      ...(plan === "absent" ? {} : { worktreeSeedPlan: plan === "rejects" ? vi.fn().mockRejectedValue(new Error("no git")) : vi.fn().mockResolvedValue(plan ?? null) }),
    };
    await act(async () => { render(<WorktreeDialog c={c} onClose={() => {}} />, root); await Promise.resolve(); });
    const section = () => root.querySelector(".ag-wt-seed");
    const box = () => section()?.querySelector<HTMLInputElement>('input[type="checkbox"]') ?? null;
    return { make, section, box };
  }
  const payload = (make: ReturnType<typeof vi.fn>) => make.mock.calls[0][0] as Record<string, unknown>;

  it.each(["absent", null, "rejects"] as const)("stays as it was when there is no plan (%s)", async (plan) => {
    const { make, section } = await dialog(plan);
    expect(section()).toBeNull();
    expect(root.textContent).not.toContain("From .mini/worktree.json");
    await act(async () => button("Make thread").click());
    expect(make).toHaveBeenCalledExactlyOnceWith({ title: "" });
    expect(Object.keys(payload(make))).not.toContain("seed");
  });

  it("shows the folders to link and the files to copy, and sends them", async () => {
    const { make, section, box } = await dialog({ share: ["node_modules", "vendor"], copy: [".env.local"] });
    expect(section()?.getAttribute("aria-label")).toBe("From .mini/worktree.json");
    expect(section()?.textContent).toContain("Link from the main checkout: node_modules, vendor");
    expect(section()?.textContent).toContain("Copy: .env.local");
    expect(box()).toBeNull();
    expect(section()?.querySelector("pre")).toBeNull();
    await act(async () => button("Make thread").click());
    expect(make).toHaveBeenCalledExactlyOnceWith({ title: "", seed: { share: ["node_modules", "vendor"], copy: [".env.local"] } });
  });

  it("leaves out an empty list", async () => {
    const { section } = await dialog({ share: [], copy: [".env.local"] });
    expect(section()?.textContent).not.toContain("Link from the main checkout");
    expect(section()?.textContent).toContain("Copy: .env.local");
  });

  it("leaves a script the person has not run before unticked, and sends its hash only once ticked", async () => {
    const plan = { share: ["node_modules"], copy: [], setup: { script: SCRIPT, hash: HASH, trusted: false } };
    const first = await dialog(plan);
    expect(first.section()?.querySelector("pre")?.textContent).toBe(SCRIPT);
    expect(first.box()?.checked).toBe(false);
    expect(first.section()?.textContent).toContain("Run this after the folder is made");
    expect(first.section()?.textContent).toContain("Approves this command line. Files it runs are not checked.");
    expect(first.section()?.textContent).toContain("You have not run this version before. Read it first.");
    await act(async () => button("Make thread").click());
    expect(first.make).toHaveBeenCalledExactlyOnceWith({ title: "", seed: { share: ["node_modules"], copy: [] } });

    await act(() => render(null, root));
    const second = await dialog(plan);
    await act(() => second.box()?.click());
    expect(second.box()?.checked).toBe(true);
    await act(async () => button("Make thread").click());
    expect(second.make).toHaveBeenCalledExactlyOnceWith({ title: "", seed: { share: ["node_modules"], copy: [], setupHash: HASH } });
  });

  it("ticks a script approved before, and keeps an untick made before the form repaints", async () => {
    const plan = { share: [], copy: [], setup: { script: SCRIPT, hash: HASH, trusted: true } };
    const first = await dialog(plan);
    expect(first.box()?.checked).toBe(true);
    expect(first.section()?.textContent).toContain("Approves this command line. Files it runs are not checked.");
    expect(first.section()?.textContent).not.toContain("You have not run this version before");
    await act(async () => button("Make thread").click());
    expect(first.make).toHaveBeenCalledExactlyOnceWith({ title: "", seed: { share: [], copy: [], setupHash: HASH } });

    await act(() => render(null, root));
    const second = await dialog(plan);
    await act(async () => { const make = button("Make thread"); second.box()?.click(); make.click(); });
    expect(second.make).toHaveBeenCalledExactlyOnceWith({ title: "", seed: { share: [], copy: [] } });
  });

  it.each([false, true])("retries the worktree setup preview without accepting a setup choice (previous trust: %s)", async trusted => {
    const target = `${REPO}/${CONFIG}`;
    const host = seedHost({ files: { [target]: config({ share: ["fixture-cache"], copy: ["fixture-settings.json"], setup: SCRIPT }) } });
    if (trusted) await host.mini.kv.set(K.worktreeTrust, { [REPO]: { hashes: [HASH], at: 1 } });
    const calls: string[] = [];
    let finish!: () => void;
    const pending = new Promise<void>(resolve => { finish = resolve; });
    const raw = host.mini.cap.bind(host.mini);
    vi.spyOn(host.mini, "cap").mockImplementation(async (cap, op, args) => {
      if (cap === "host.fs" && op === "read" && (args as { path?: string })?.path === target) {
        calls.push(target);
        if (calls.length === 1) throw new MiniApiError("network_error", "Fixture preview temporarily unavailable");
        await pending;
      }
      return raw(cap, op, args);
    });
    const c = new Controller(host.mini as never, seedInit as never);
    const make = vi.spyOn(c, "newWorktreeThread").mockResolvedValue("fixture-thread");
    try {
      await c.load();
      await act(async () => { render(<WorktreeDialog c={c} onClose={() => {}} />, root); });
      await vi.waitFor(() => expect(root.querySelector(".ag-wt-seed [role=status]")).not.toBeNull());
      expect(calls).toEqual([target]);
      const retry = [...root.querySelectorAll("button")].find(element => element.textContent?.trim() === "Retry setup preview");
      expect(retry).toBeDefined();
      expect(root.querySelector('[aria-label="Setup script"]')).toBeNull();
      const fields = [...root.querySelectorAll<HTMLInputElement>("form input")].slice(0, 3);
      const values = ["Keep my worktree title", "mini/keep-this", "review~2"];
      await act(() => fields.forEach((field, i) => {
        field.value = values[i] ?? "";
        field.dispatchEvent(new Event("input", { bubbles: true }));
      }));
      const oldMake = button("Make thread");
      await act(() => { retry?.click(); retry?.click(); oldMake.click(); });
      await vi.waitFor(() => expect(calls).toEqual([target, target]));
      expect(button("Make thread").disabled).toBe(true);
      expect(root.textContent).toContain("Checking worktree setup preview…");
      await act(async () => { finish(); await pending; });
      await vi.waitFor(() => expect(root.textContent).toContain("fixture-settings.json"));
      expect(fields.map(field => field.value)).toEqual(values);
      expect(root.querySelector<HTMLInputElement>('.ag-wt-seed input[type="checkbox"]')?.checked).toBe(false);
      expect(button("Make thread").disabled).toBe(false);
      expect(root.textContent).not.toContain("Retry setup preview");
      expect(make).not.toHaveBeenCalled();
      expect(host.added).toEqual([]);
      expect(host.started).toEqual([]);
    } finally { finish(); await act(() => render(null, root)); await c.dispose(); }
  });

  it("says why a file cannot be used and makes the thread without it", async () => {
    const { make, section, box } = await dialog({ share: [], copy: [], problem: "“version” must be 1" });
    expect(section()?.querySelector('[role="status"]')?.textContent).toBe("This file could not be used: “version” must be 1. The thread is made without it.");
    expect(box()).toBeNull();
    await act(async () => button("Make thread").click());
    expect(make).toHaveBeenCalledExactlyOnceWith({ title: "" });
  });
});

describe("Changes pane: worktree setup", () => {
  type Status = Awaited<ReturnType<Controller["worktreeSetupStatus"]>>;
  // `states` is what the host answers, one per question, the last one from then on; none at all is a host that fails.
  async function pane(worktree: Record<string, unknown>, states: Status[] = []) {
    const worktreeSetupStatus = vi.fn(async (): Promise<Status> => {
      if (!states.length) throw new Error("host down");
      return (states.length > 1 ? states.shift() : undefined) ?? states[0];
    });
    const worktreeSetupOutput = vi.fn(async () => "installed 3 packages\n");
    const stopWorktreeSetup = vi.fn(async () => { states.splice(0, states.length, { state: "killed" }); });
    const c = {
      gitRepo: () => ({ repo: WT }),
      gitChanges: async () => ({ status: { repo: WT, branch: "mini/fix-login", ahead: 0, behind: 0, files: [] }, diff: { files: [], patch: null } }),
      removeWorktree: vi.fn(async () => true),
      worktreeSetupStatus, worktreeSetupOutput, stopWorktreeSetup,
    } as unknown as Controller;
    const s = { conv: { id: "chat", worktree: { path: WT, branch: "mini/fix-login", base: "main", repo: REPO, ...worktree } }, sessions: {}, runs: {} } as unknown as UiState;
    // Not `vi.waitFor`: under fake timers it would move the clock the polling tests count on.
    await act(async () => { render(<ChangesPane c={c} s={s} />, root); for (let turn = 0; turn < 10; turn++) await Promise.resolve(); });
    expect(button("Remove worktree…")).toBeDefined();
    return { worktreeSetupStatus, worktreeSetupOutput, stopWorktreeSetup, c, s };
  }
  const setup = (extra: Record<string, unknown>) => ({ setup: { hash: "h", startedAt: 1, ...extra } });

  it("does not show one chat's setup output under another chat", async () => {
    const { c, s, worktreeSetupStatus } = await pane(setup({ taskId: "task-1" }), [{ state: "exited", exitCode: 0 }]);
    await act(async () => { button("Show output").click(); for (let turn = 0; turn < 5; turn++) await Promise.resolve(); });
    expect(root.querySelector('pre[aria-label="Setup output"]')).not.toBeNull();
    const other = { ...s, conv: { ...s.conv, id: "other", worktree: { ...s.conv?.worktree, setup: { hash: "h", startedAt: 2, taskId: "task-2" } } } } as unknown as UiState;
    await act(async () => { render(<ChangesPane c={c} s={other} />, root); for (let turn = 0; turn < 30; turn++) await Promise.resolve(); });
    // Real timers here, so waiting for the pane to reload for the other chat is safe.
    await vi.waitFor(() => expect(button("Show output")).toBeDefined());
    expect(worktreeSetupStatus).toHaveBeenLastCalledWith("other");
    expect(root.querySelector('pre[aria-label="Setup output"]')).toBeNull();
  });

  it("retries an unavailable setup output read without treating it as empty", async () => {
    const { worktreeSetupOutput, stopWorktreeSetup } = await pane(setup({ taskId: "task-1" }), [{ state: "exited", exitCode: 0 }]);
    let finish!: (text: string) => void;
    const reply = new Promise<string>(resolve => { finish = resolve; });
    worktreeSetupOutput.mockRejectedValueOnce(new Error("Fixture read unavailable")).mockReturnValueOnce(reply).mockResolvedValueOnce("");
    const output = () => root.querySelector('pre[aria-label="Setup output"]');
    const error = () => root.querySelector(".ag-wt-setup [role='alert']");
    await act(async () => { button("Show output").click(); });
    expect(error()?.textContent ?? "").toContain("Could not read setup output");
    expect(output()).toBeNull();
    expect(statuses()).toContain("Setup finished.");

    await act(() => {
      const retry = button("Retry output");
      retry.click();
      retry.click();
    });
    expect(button("Reading output…").disabled).toBe(true);
    expect(worktreeSetupOutput.mock.calls).toEqual([["chat"], ["chat"]]);
    await act(async () => { finish("installed 3 packages\n"); });
    expect(error()).toBeNull();
    expect(output()?.textContent).toBe("installed 3 packages\n");

    await act(async () => { button("Hide output").click(); });
    await act(async () => { button("Show output").click(); });
    expect(error()).toBeNull();
    expect(output()?.textContent).toBe("No output yet.");
    expect(stopWorktreeSetup).not.toHaveBeenCalled();
  });

  it("shows nothing about setup for a worktree made without one", async () => {
    const { worktreeSetupStatus } = await pane({});
    expect(statuses().join(" ")).not.toContain("Setup");
    expect(worktreeSetupStatus).not.toHaveBeenCalled();
  });

  it.each([
    ["changed", "Setup was not run: the script on this branch is not the one you approved."],
    ["unavailable", "Setup could not be started here."],
    ["blocked", "Setup was not run: a permission rule blocks shell commands."],
  ])("says why setup was skipped (%s)", async (skipped, line) => {
    const { worktreeSetupStatus } = await pane(setup({ skipped }));
    expect(statuses()).toContain(line);
    expect(worktreeSetupStatus).not.toHaveBeenCalled();
  });

  it("follows a running script until it finishes, and shows its output on request", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const { worktreeSetupStatus, worktreeSetupOutput } = await pane(setup({ taskId: "task-1" }), [{ state: "running" }, { state: "running" }, { state: "exited", exitCode: 0 }]);
    expect(statuses()).toContain("Setup is running…");
    expect(button("Stop")).toBeDefined();
    expect(worktreeSetupStatus).toHaveBeenCalledExactlyOnceWith("chat");
    await act(async () => { await vi.advanceTimersByTimeAsync(1999); });
    expect(worktreeSetupStatus).toHaveBeenCalledTimes(1);
    await act(async () => { await vi.advanceTimersByTimeAsync(1); });
    expect(worktreeSetupStatus).toHaveBeenCalledTimes(2);
    expect(statuses()).toContain("Setup is running…");
    await act(async () => { await vi.advanceTimersByTimeAsync(2000); });
    expect(statuses()).toContain("Setup finished.");
    expect(() => button("Stop")).toThrow();
    await act(async () => { await vi.advanceTimersByTimeAsync(10_000); });
    expect(worktreeSetupStatus).toHaveBeenCalledTimes(3);

    await act(async () => { button("Show output").click(); for (let turn = 0; turn < 5; turn++) await Promise.resolve(); });
    expect(worktreeSetupOutput).toHaveBeenCalledExactlyOnceWith("chat");
    expect(root.querySelector('pre[aria-label="Setup output"]')?.textContent).toBe("installed 3 packages\n");
    await act(async () => button("Hide output").click());
    expect(root.querySelector('pre[aria-label="Setup output"]')).toBeNull();
  });

  it.each([
    [{ state: "exited", exitCode: 1 }, "Setup failed (exit 1)."],
    [{ state: "exited" }, "Setup failed (exit unknown)."],
    [{ state: "killed" }, "Setup was stopped."],
    [{ state: "timed_out" }, "Setup ran out of time and was stopped."],
  ] as const)("says how the script ended (%j)", async (status, line) => {
    await pane(setup({ taskId: "task-1" }), [status]);
    expect(statuses()).toContain(line);
    expect(button("Show output")).toBeDefined();
  });

  it("treats confirmed gone as terminal, but an unreadable setup status is retryable", async () => {
    await pane(setup({ taskId: "task-1" }), [{ state: "gone" }]);
    expect(statuses()).toContain("Setup status is no longer available.");
    expect(() => button("Show output")).toThrow();
    expect(() => button("Retry setup status")).toThrow();

    await act(() => render(null, root));
    const { worktreeSetupStatus, worktreeSetupOutput, stopWorktreeSetup } = await pane(setup({ taskId: "task-1" }));
    await expect(worktreeSetupStatus.mock.results[0].value).rejects.toThrow("host down");
    expect(statuses()).toContain("Could not check setup status.");
    expect(statuses()).not.toContain("Setup status is no longer available.");
    worktreeSetupStatus.mockResolvedValueOnce({ state: "exited", exitCode: 0 });
    await act(async () => {
      const retry = button("Retry setup status");
      retry.click();
      retry.click();
    });
    expect(statuses()).toContain("Setup finished.");
    expect(worktreeSetupStatus.mock.calls).toEqual([["chat"], ["chat"]]);
    expect(worktreeSetupOutput).not.toHaveBeenCalled();
    expect(stopWorktreeSetup).not.toHaveBeenCalled();
  });

  it("keeps last confirmed setup status and output when a poll fails", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const { worktreeSetupStatus, worktreeSetupOutput, stopWorktreeSetup } = await pane(setup({ taskId: "task-1" }), [{ state: "running" }]);
    await act(async () => { button("Show output").click(); for (let turn = 0; turn < 5; turn++) await Promise.resolve(); });
    worktreeSetupStatus.mockRejectedValueOnce(new Error("Fixture setup status unavailable"));
    await act(async () => { await vi.advanceTimersByTimeAsync(2000); });
    expect(statuses()).toContain("Could not check setup status.");
    expect(root.textContent).toContain("Last confirmed: Setup is running…");
    expect(button("Stop").disabled).toBe(true);
    expect(root.querySelector('pre[aria-label="Setup output"]')?.textContent).toBe("installed 3 packages\n");
    await act(async () => { await vi.advanceTimersByTimeAsync(10_000); });
    expect(worktreeSetupStatus).toHaveBeenCalledTimes(2);

    worktreeSetupStatus.mockResolvedValueOnce({ state: "exited", exitCode: 0 });
    await act(async () => { button("Retry setup status").click(); await vi.advanceTimersByTimeAsync(0); });
    expect(statuses()).toContain("Setup finished.");
    expect(statuses()).not.toContain("Could not check setup status.");
    expect(worktreeSetupStatus.mock.calls).toEqual([["chat"], ["chat"], ["chat"]]);
    expect(worktreeSetupOutput).toHaveBeenCalledExactlyOnceWith("chat");
    expect(stopWorktreeSetup).not.toHaveBeenCalled();
  });

  it("stops a running script and stops asking once the pane is gone", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const { worktreeSetupStatus, stopWorktreeSetup } = await pane(setup({ taskId: "task-1" }), [{ state: "running" }]);
    await act(async () => { button("Stop").click(); await vi.advanceTimersByTimeAsync(0); });
    expect(stopWorktreeSetup).toHaveBeenCalledExactlyOnceWith("chat");
    expect(statuses()).toContain("Setup was stopped.");
    const asked = worktreeSetupStatus.mock.calls.length;
    await act(() => render(null, root));
    await vi.advanceTimersByTimeAsync(10_000);
    expect(worktreeSetupStatus).toHaveBeenCalledTimes(asked);
  });

  it("keeps keyboard focus on setup status when the focused Stop button disappears", async () => {
    const { stopWorktreeSetup } = await pane(setup({ taskId: "task-1" }), [{ state: "running" }]);
    const stop = button("Stop");
    stop.focus();
    expect(document.activeElement).toBe(stop);
    await act(async () => stop.click());
    const status = root.querySelector(".ag-wt-setup [role='status']");
    await vi.waitFor(() => expect(status?.textContent).toBe("Setup was stopped."));
    expect(document.activeElement).toBe(status);
    expect(stopWorktreeSetup).toHaveBeenCalledExactlyOnceWith("chat");
  });

  it.each(["before Stop", "while stopping"])("leaves newer focus alone %s", async (when) => {
    const states: Status[] = [{ state: "running" }];
    const { stopWorktreeSetup } = await pane(setup({ taskId: "task-1" }), states);
    let finish = () => {};
    stopWorktreeSetup.mockImplementationOnce(() => new Promise<void>(resolve => {
      finish = () => { states.splice(0, states.length, { state: "killed" }); resolve(); };
    }));
    const stop = button("Stop"), output = button("Show output");
    (when === "before Stop" ? output : stop).focus();
    await act(async () => stop.click());
    if (when === "while stopping") output.focus();
    await act(async () => finish());
    await vi.waitFor(() => expect(statuses()).toContain("Setup was stopped."));
    expect(document.activeElement).toBe(output);
    expect(stopWorktreeSetup).toHaveBeenCalledExactlyOnceWith("chat");
  });

  it("checks again when Stop completes during an earlier polling request", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const { worktreeSetupStatus, stopWorktreeSetup } = await pane(setup({ taskId: "task-1" }), [{ state: "running" }]);
    let finishStop = () => {};
    let finishPoll: (status: Status) => void = () => {};
    stopWorktreeSetup.mockReturnValueOnce(new Promise<void>(resolve => { finishStop = resolve; }));
    worktreeSetupStatus.mockReturnValueOnce(new Promise<Status>(resolve => { finishPoll = resolve; }))
      .mockResolvedValueOnce({ state: "killed" });

    await act(async () => { button("Stop").click(); await vi.advanceTimersByTimeAsync(2_000); });
    expect(worktreeSetupStatus).toHaveBeenCalledTimes(2);
    expect(button("Stop").disabled).toBe(true);
    await act(async () => { finishStop(); await vi.advanceTimersByTimeAsync(0); });
    expect(button("Stop").disabled).toBe(true);
    await act(async () => { finishPoll({ state: "running" }); await vi.advanceTimersByTimeAsync(0); });

    expect(statuses()).toContain("Setup was stopped.");
    expect(() => button("Stop")).toThrow();
    expect(stopWorktreeSetup.mock.calls).toEqual([["chat"]]);
    expect(worktreeSetupStatus.mock.calls).toEqual([["chat"], ["chat"], ["chat"]]);
    await act(async () => { await vi.advanceTimersByTimeAsync(4_000); });
    expect(worktreeSetupStatus).toHaveBeenCalledTimes(3);
  });

  it("keeps a reopened setup on its own terminal status when an abandoned poll completes", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const { c, s, worktreeSetupStatus, stopWorktreeSetup } = await pane(setup({ taskId: "task-1" }), [{ state: "running" }]);
    let finishStop = () => {};
    let finishPoll: (status: Status) => void = () => {};
    stopWorktreeSetup.mockReturnValueOnce(new Promise<void>(resolve => { finishStop = resolve; }));
    worktreeSetupStatus.mockReturnValueOnce(new Promise<Status>(resolve => { finishPoll = resolve; }))
      .mockResolvedValueOnce({ state: "killed" });

    await act(async () => { button("Stop").click(); await vi.advanceTimersByTimeAsync(2_000); });
    await act(async () => { finishStop(); await vi.advanceTimersByTimeAsync(0); });
    await act(() => render(null, root));
    await act(async () => {
      render(<ChangesPane c={c} s={s} />, root);
      for (let turn = 0; turn < 10; turn++) await Promise.resolve();
    });
    await vi.waitFor(() => expect(statuses()).toContain("Setup was stopped."));

    await act(async () => { finishPoll({ state: "running" }); await vi.advanceTimersByTimeAsync(4_000); });
    expect(statuses()).toContain("Setup was stopped.");
    expect(stopWorktreeSetup.mock.calls).toEqual([["chat"]]);
    expect(worktreeSetupStatus.mock.calls).toEqual([["chat"], ["chat"], ["chat"]]);
  });

  it("says when stopping a running setup failed, and lets the person try again", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const { worktreeSetupStatus, stopWorktreeSetup } = await pane(setup({ taskId: "task-1" }), [{ state: "running" }]);
    stopWorktreeSetup.mockRejectedValueOnce(new Error("Fixture stop unavailable"));
    await act(async () => { button("Stop").click(); await vi.advanceTimersByTimeAsync(0); });
    expect(statuses()).toContain("Setup is running…");
    expect(root.querySelector(".ag-wt-setup [role='alert']")?.textContent).toBe("Could not stop setup. Try again.");
    expect(button("Stop").disabled).toBe(false);
    expect(stopWorktreeSetup).toHaveBeenCalledExactlyOnceWith("chat");

    await act(async () => {
      const stop = button("Stop");
      stop.click();
      stop.click();
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(statuses()).toContain("Setup was stopped.");
    expect(root.querySelector(".ag-wt-setup [role='alert']")).toBeNull();
    expect(stopWorktreeSetup.mock.calls).toEqual([["chat"], ["chat"]]);
    expect(worktreeSetupStatus.mock.calls).toEqual([["chat"], ["chat"], ["chat"]]);
  });

  it("stops asking about a running script when the pane closes", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const { worktreeSetupStatus } = await pane(setup({ taskId: "task-1" }), [{ state: "running" }]);
    await act(() => render(null, root));
    await vi.advanceTimersByTimeAsync(10_000);
    expect(worktreeSetupStatus).toHaveBeenCalledTimes(1);
  });

  it("tells what was left out when the worktree was made", async () => {
    await pane({ seeded: [{ path: "node_modules", kind: "share", done: true }, { path: ".env.local", kind: "copy", done: false, reason: "not_ignored" }] });
    expect(statuses()).toContain("Linked node_modules. Did not copy .env.local: it is not ignored by git.");
  });
});

describe("Controller: worktree setup file", () => {
  const SCRIPT = "pnpm install --offline";
  const HASH = setupHash(SCRIPT);
  const FULL = config({ share: ["node_modules"], copy: [".env.local"], setup: SCRIPT });
  const controllers: Controller[] = [];
  afterEach(async () => { for (const c of controllers.splice(0)) await c.dispose(); });

  async function start(opts: Parameters<typeof seedHost>[0] = {}) {
    const host = seedHost(opts);
    const c = new Controller(host.mini as never, seedInit as never);
    controllers.push(c);
    await c.load();
    return { c, ...host };
  }
  /** A worktree thread whose approved script was started; fails the test when the thread was not made. */
  async function thread(c: Controller): Promise<string> {
    const id = await c.newWorktreeThread({ title: "Fix login", seed: { share: [], copy: [], setupHash: HASH } });
    if (!id) throw new Error(`No thread was made: ${c.state.error}`);
    return id;
  }
  const both = { [`${REPO}/${CONFIG}`]: FULL, [`${WT}/${CONFIG}`]: FULL };

  it("has no plan with the lab off, and does not read the file", async () => {
    const { c, reads } = await start({ lab: false, files: both });
    expect(await c.worktreeSeedPlan()).toBeNull();
    expect(reads).toEqual([]);
  });

  it("has no plan for a repository without the file", async () => {
    const { c, reads } = await start();
    expect(await c.worktreeSeedPlan()).toBeNull();
    expect(reads).toEqual([`${REPO}/${CONFIG}`]);
  });

  it("reads the plan from the main checkout, untrusted until the script is approved", async () => {
    const { c } = await start({ files: both });
    expect(await c.worktreeSeedPlan()).toEqual({ share: ["node_modules"], copy: [".env.local"], setup: { script: SCRIPT, hash: HASH, trusted: false } });
  });

  it("reports a file it cannot use instead of part of it", async () => {
    const broken = await start({ files: { [`${REPO}/${CONFIG}`]: config({ share: ["node_modules", "../outside"] }) } });
    expect(await broken.c.worktreeSeedPlan()).toEqual({ share: [], copy: [], problem: "“share” has “../outside”, which is not a plain path inside the repository" });
    const denied = await start({ unreadable: [`${REPO}/${CONFIG}`] });
    expect(await denied.c.worktreeSeedPlan()).toEqual({ share: [], copy: [], problem: "it could not be read" });
  });

  it("passes the lists to git, starts the approved script in the new folder and remembers the approval", async () => {
    const seeded = [{ path: "node_modules", kind: "share" as const, done: true }, { path: ".env.local", kind: "copy" as const, done: false, reason: "not_ignored" as const }];
    const { c, added, started, stored } = await start({ files: both, seeded });
    const id = await c.newWorktreeThread({ title: "Fix login", seed: { share: ["node_modules"], copy: [".env.local"], setupHash: HASH } });
    expect(added).toEqual([{ branch: "mini/fix-login", base: "main", share: ["node_modules"], copy: [".env.local"] }]);
    expect(started).toHaveLength(1);
    expect(started[0]).toMatchObject({ command: "sh", args: ["-c", SCRIPT, "mini-worktree-setup", REPO, WT], cwd: WT, timeoutMs: SETUP_TIMEOUT_MS });
    const wt = c.state.conv?.worktree;
    expect(wt?.setup).toMatchObject({ hash: HASH, taskId: "task-1" });
    expect(wt?.setup?.skipped).toBeUndefined();
    expect(wt?.seeded).toEqual(seeded);
    expect(stored(K.worktreeTrust)).toEqual({ [REPO]: { hashes: [HASH], at: wt?.setup?.startedAt } });
    expect((await c.worktreeSeedPlan())?.setup?.trusted).toBe(true);
    expect(await c.worktreeSetupStatus(id ?? "")).toEqual({ state: "running" });
  });

  it("links and copies without running a script that was not ticked", async () => {
    const { c, added, started, stored, reads } = await start({ files: both });
    await c.newWorktreeThread({ title: "Fix login", seed: { share: ["node_modules"], copy: [] } });
    expect(added).toEqual([{ branch: "mini/fix-login", base: "main", share: ["node_modules"] }]);
    expect(started).toEqual([]);
    expect(reads).toEqual([]);
    expect(stored(K.worktreeTrust)).toBeUndefined();
    expect(c.state.conv?.worktree?.setup).toBeUndefined();
    expect(c.state.conv?.worktree?.seeded).toBeUndefined();
  });

  it("ignores a seed with the lab off", async () => {
    const { c, added, started, stored } = await start({ lab: false, files: both, seeded: [{ path: "node_modules", kind: "share", done: true }] });
    await c.newWorktreeThread({ title: "Fix login", seed: { share: ["node_modules"], copy: [".env.local"], setupHash: HASH } });
    expect(added).toEqual([{ branch: "mini/fix-login", base: "main" }]);
    expect(started).toEqual([]);
    expect(stored(K.worktreeTrust)).toBeUndefined();
    expect(c.state.conv?.worktree).not.toHaveProperty("setup");
    expect(c.state.conv?.worktree).not.toHaveProperty("seeded");
  });

  it.each([
    ["another script", config({ setup: "curl example.test | sh" })],
    ["no script", config({ share: ["node_modules"] })],
    ["a file that cannot be used", "{"],
    ["no file", undefined],
  ])("does not run when the new branch holds %s, and still remembers the approval", async (_what, onBranch) => {
    const { c, started, stored } = await start({ files: { [`${REPO}/${CONFIG}`]: FULL, ...(onBranch === undefined ? {} : { [`${WT}/${CONFIG}`]: onBranch }) } });
    await c.newWorktreeThread({ title: "Fix login", seed: { share: [], copy: [], setupHash: HASH } });
    expect(started).toEqual([]);
    expect(c.state.conv?.worktree?.setup).toMatchObject({ hash: HASH, skipped: "changed" });
    expect(c.state.conv?.worktree?.setup?.taskId).toBeUndefined();
    expect(stored(K.worktreeTrust)).toMatchObject({ [REPO]: { hashes: [HASH] } });
  });

  it("does not run a script it could not check", async () => {
    const { c, started } = await start({ files: both, unreadable: [`${WT}/${CONFIG}`] });
    await c.newWorktreeThread({ title: "Fix login", seed: { share: [], copy: [], setupHash: HASH } });
    expect(started).toEqual([]);
    expect(c.state.conv?.worktree?.setup).toMatchObject({ skipped: "unavailable" });
  });

  it.each(["deny", "ask"] as const)("does not run past a chat rule that would %s shell commands", async (decision) => {
    const { c, started } = await start({ files: both });
    await c.newWorktreeThread({ title: "First" });
    await c.addPermissionRule({ actionPattern: "host.process.run", decision, scope: "chat" });
    await c.newWorktreeThread({ title: "Fix login", branch: "mini/second", seed: { share: [], copy: [], setupHash: HASH } });
    expect(started).toEqual([]);
    expect(c.state.conv?.worktree?.setup).toMatchObject({ skipped: "blocked" });
  });

  it("reports how the script ended, its output, and a host that has forgotten it", async () => {
    const { c, tasks, restart } = await start({ files: both });
    const id = await thread(c);
    Object.assign(tasks.get("task-1") ?? {}, { state: "exited", exitCode: 1, output: `${"x".repeat(70 * 1024)}END` });
    expect(await c.worktreeSetupStatus(id)).toEqual({ state: "exited", exitCode: 1 });
    const output = await c.worktreeSetupOutput(id);
    if (output === null) throw new Error("Setup output was unexpectedly unavailable");
    expect(output).toHaveLength(64 * 1024);
    expect(output.endsWith("END")).toBe(true);
    restart();
    expect(await c.worktreeSetupStatus(id)).toEqual({ state: "gone" });
    expect(await c.worktreeSetupOutput(id)).toBeNull();
    await expect(c.stopWorktreeSetup(id)).resolves.toBeUndefined();
    expect(await c.worktreeSetupStatus("no-such-chat")).toEqual({ state: "gone" });
  });

  it("reports output lost after a confirmed setup, and reopens without starting it again", async () => {
    const { c, tasks, restart, started } = await start({ files: both });
    const id = await thread(c);
    const task = tasks.get("task-1");
    if (!task) throw new Error("The setup task was not started");
    Object.assign(task, { state: "exited", exitCode: 0, output: "Setup was recorded." });
    const show = async () => {
      await act(async () => { render(<ChangesPane c={c} s={c.state} />, root); });
    };
    await show();
    await vi.waitFor(() => expect(statuses()).toContain("Setup finished."));

    await act(async () => { button("Show output").click(); });
    await vi.waitFor(() => expect(root.querySelector('pre[aria-label="Setup output"]')?.textContent).toBe("Setup was recorded."));
    await act(async () => { button("Hide output").click(); });
    restart();
    await act(async () => { button("Show output").click(); });
    await vi.waitFor(() => expect(root.textContent).toContain("Setup output is no longer available."));
    expect(root.textContent).not.toContain("No output yet.");
    expect(button("Hide output")).toBeDefined();
    expect(statuses()).toContain("Setup finished.");

    await act(() => render(null, root));
    await c.open(id);
    await show();
    await vi.waitFor(() => expect(statuses()).toContain("Setup status is no longer available."));
    expect(() => button("Show output")).toThrow("Missing button");
    expect(started).toHaveLength(1);
  });

  it("deleting one of two chats on a worktree leaves its script running; deleting the last one stops it", async () => {
    const { c, order } = await start({ files: both });
    const id = await thread(c);
    // A fork shares the worktree and the script that sets it up.
    const source = await c.store.getConversation(id);
    if (!source) throw new Error("The thread was not stored");
    await c.store.saveConversation({ ...source, id: "fork-1", title: "Fix login (fork)" });
    await c.load();
    expect(c.state.convs.filter((x) => x.worktree?.path === WT).map((x) => x.id).sort()).toEqual([id, "fork-1"].sort());
    await c.remove("fork-1");
    expect(order).toEqual(["worktreeAdd", "start task-1"]);
    expect(await c.worktreeSetupStatus(id)).toEqual({ state: "running" });
    await c.remove(id);
    expect(order).toEqual(["worktreeAdd", "start task-1", "kill task-1"]);
  });

  it("stops the script on request", async () => {
    const { c, order } = await start({ files: both });
    const id = await thread(c);
    await c.stopWorktreeSetup(id);
    expect(order).toEqual(["worktreeAdd", "start task-1", "kill task-1"]);
    expect(await c.worktreeSetupStatus(id)).toEqual({ state: "killed" });
  });
});
