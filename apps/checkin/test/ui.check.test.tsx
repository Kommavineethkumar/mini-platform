// @vitest-environment happy-dom
// Prompt 34: the owner can tell when the check runs, what each run gathered, what failed and whether anyone saw it.
import { afterEach, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
const mocks = vi.hoisted(() => ({ call: vi.fn() }));
vi.mock("@mini/sdk", () => ({ mini: { context: {}, on: () => () => {}, ui: {}, call: mocks.call } }));
import { CheckPanel } from "../src/CheckPanel";
if (!globalThis.ResizeObserver) globalThis.ResizeObserver = class { observe() {} disconnect() {} unobserve() {} } as typeof ResizeObserver;
const host = document.createElement("div"); document.body.append(host);
afterEach(() => { render(null, host); vi.clearAllMocks(); });
const ctx = { account: "a", org: "org_1", workspace: "ws_1", project: "prj_1" };
const gathered = { overdueTests: [{ id: "t1", title: "Run the payments regression", detail: "due 2026-11-10" }], staleReviews: [], tasksRead: 5, today: "2026-11-23" };
const check = { id: "chk1", title: "Weekly test and review check", owner: { userId: "u1", name: "Olive" }, status: "active", schedule: { weekday: 1, time: "09:00", timeZone: "Europe/Berlin" }, scope: { project: "prj_1", audience: [{ userId: "u1", name: "Olive" }, { userId: "u2", name: "Dev" }] } };
const listed = { checks: [{ check, when: { rule: "Every Monday at 09:00 (Europe/Berlin)", next: "Mon 30 Nov, 09:00 CET · 2026-11-30 08:00 UTC" }, seen: { "2026-W47": { count: 1, names: ["Dev"] } }, runs: [
  { period: "2026-W48", scheduledFor: 1, status: "held_scope", scopeHash: "reviewed-scope", trigger: "schedule", startedAt: 1, attempts: 1, duplicateWakes: 2, gathered, audience: [{ userId: "u3", name: "Casey" }], widenedBy: [{ userId: "u3", name: "Casey" }], digest: { title: "Weekly check 2026-W48", body: "## Overdue", health: "at_risk" } },
  { period: "2026-W47", scheduledFor: 0, status: "published", trigger: "schedule", startedAt: 0, attempts: 1, duplicateWakes: 0, gathered, publication: { updateId: "pup_1", publishedAt: 0, created: true } },
  { period: "2026-W46", scheduledFor: 0, status: "failed", trigger: "schedule", startedAt: 0, attempts: 1, duplicateWakes: 0, failure: { stage: "provider", message: "The digest provider is not answering.", retryable: true } },
  { period: "2026-W45", scheduledFor: 0, status: "missed", trigger: "ledger", startedAt: 0, attempts: 0, duplicateWakes: 0 },
] }] };
const flush = async () => { for (let i = 0; i < 6; i++) await act(async () => { await Promise.resolve(); }); };
const button = (s: string) => [...host.querySelectorAll("button")].find(b => b.textContent?.trim() === s) as HTMLButtonElement;
// Pause, Remove and (on a paused check) Run this week now sit in the card's More (⋯) menu, which portals outside `host`.
const menuRow = async (name: string) => {
  if (!document.querySelector('[role="menuitem"]')) await act(() => { host.querySelector<HTMLButtonElement>('[aria-label="More"]')?.click(); });
  const row = [...document.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')].find(b => b.textContent?.trim() === name);
  if (!row) throw new Error(`Missing menu row: ${name}`);
  return row;
};

it("shows when it runs, what each run gathered, what failed and who saw it", async () => {
  mocks.call.mockImplementation(async (action: string) => action === "checkin.check.list.v1" ? listed : {});
  await act(async () => { render(<CheckPanel ctx={ctx} />, host); });
  await flush();
  const text = host.textContent ?? "";
  expect(text).toContain("Every Monday at 09:00 (Europe/Berlin)");
  expect(text).toContain("Mon 30 Nov, 09:00 CET");
  expect(host.querySelector('.num[title="2026-11-30 08:00 UTC"]')).not.toBeNull();
  expect(text).toContain("Seen by 1: Dev");
  expect(text).toContain("Failed while writing the digest: The digest provider is not answering.");
  expect(text).toContain("Missed");
  expect(text).toContain("New readers since your approval: Casey");
  expect(text).toContain("Started 2 extra times");
  expect(text).toContain("Run the payments regression");
  await act(async () => { button("Approve and publish").click(); });
  await flush();
  expect(mocks.call).toHaveBeenCalledWith("checkin.check.approve.v1", { checkId: "chk1", period: "2026-W48", reviewedScopeHash: "reviewed-scope" });
  await act(async () => { button("Retry").click(); });
  expect(mocks.call).toHaveBeenCalledWith("checkin.check.run.v1", { checkId: "chk1", trigger: "retry", retryPeriod: "2026-W46" });
});

it("previews the inputs and audience before scheduling with the previewed scope", async () => {
  const preview = { check, gathered, digest: { title: "Weekly check 2026-W48", body: "## Overdue", health: "at_risk" }, audience: check.scope.audience, scopeHash: "h1", when: { rule: "Every Monday at 09:00 (Europe/Berlin)", next: "Mon 30 Nov" }, definitions: { testTask: "A test task.", staleReview: "A stale review.", audience: "Members.", delivery: "Inside Mini only." } };
  mocks.call.mockImplementation(async (action: string) => action === "checkin.check.list.v1" ? { checks: [] } : action === "checkin.check.preview.v1" ? preview : {});
  await act(async () => { render(<CheckPanel ctx={ctx} />, host); });
  await flush();
  expect(button("Schedule")).toBeUndefined();
  const said = host.querySelector('.composer [role="status"]');
  expect(said?.textContent).toBe("");
  await act(async () => { button("Preview").click(); });
  await flush();
  expect(said?.textContent).toBe("The preview is below.");
  expect(host.textContent).toContain("Who reads it: Olive, Dev");
  expect(host.textContent).toContain("Inside Mini only.");
  await act(async () => { button("Schedule").click(); });
  await flush();
  expect(mocks.call).toHaveBeenCalledWith("checkin.check.save.v1", expect.objectContaining({ weekday: 1, time: "09:00", previewHash: "h1" }));
});

it("takes a city for the time zone, and shows the zone it stands for", async () => {
  mocks.call.mockImplementation(async (action: string) => action === "checkin.check.list.v1" ? { checks: [] } : { check, gathered, digest: { title: "Weekly check", body: "", health: "at_risk" }, audience: [], scopeHash: "h1", when: { rule: "", next: "" }, definitions: {} });
  await act(async () => { render(<CheckPanel ctx={ctx} />, host); });
  await flush();
  const zone = [...host.querySelectorAll("input")].find((i) => [...(i.labels ?? [])].some((l) => l.textContent?.trim() === "City or time zone")) as HTMLInputElement;
  await act(() => { zone.value = "new york"; zone.dispatchEvent(new Event("input", { bubbles: true })); });
  expect(host.textContent).toContain("America/New York");
  await act(async () => { button("Preview").click(); });
  expect(mocks.call).toHaveBeenCalledWith("checkin.check.preview.v1", expect.objectContaining({ timeZone: "America/New_York" }));
});

it("discards an old preview if the schedule is edited while it loads", async () => {
  const previewFor = (time: string) => ({ check, gathered, digest: { title: "Weekly check", body: "## Overdue", health: "at_risk" },
    audience: check.scope.audience, scopeHash: "reviewed", when: { rule: `Every Monday at ${time}`, next: "Mon 30 Nov" }, definitions: {} });
  let finish!: (value: ReturnType<typeof previewFor>) => void;
  mocks.call.mockImplementation(async (action: string, input?: { time: string }) => {
    if (action === "checkin.check.list.v1") return { checks: [] };
    if (action === "checkin.check.preview.v1") {
      if (input?.time === "09:00") return new Promise(resolve => { finish = resolve; });
      return previewFor(input?.time ?? "");
    }
    return {};
  });
  await act(async () => { render(<CheckPanel ctx={ctx} />, host); });
  await flush();
  await act(() => { button("Preview").click(); });
  const time = [...host.querySelectorAll("input")].find((i) => [...(i.labels ?? [])].some((l) => l.textContent?.trim() === "Time")) as HTMLInputElement;
  await act(() => {
    time.value = "11:30";
    time.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await act(async () => { finish(previewFor("09:00")); });
  await flush();
  expect(button("Preview").disabled).toBe(false);
  expect(button("Schedule")).toBeUndefined();
  expect(host.textContent).not.toContain("Every Monday at 09:00");
  expect(time.value).toBe("11:30");
  await act(async () => { button("Preview").click(); });
  await flush();
  expect(host.textContent).toContain("Every Monday at 11:30");
  await act(async () => { button("Schedule").click(); });
  expect(mocks.call.mock.calls.filter(([action]) => action === "checkin.check.save.v1")).toEqual([
    ["checkin.check.save.v1", expect.objectContaining({ time: "11:30", previewHash: "reviewed" })],
  ]);
});

it.each([
  [{ period: "2026-W48", status: "publishing" }, "Publication is not confirmed yet."],
  [{ period: "2026-W48", status: "blocked_access" }, "Not published: project access was lost."],
  [{ period: "2026-W49", status: "published", publication: { updateId: "other" } }, "Could not confirm publication for this run."],
  [{ period: "2026-W48", status: "published", publication: { updateId: "fixture-update" } }, "Published to the project."],
])("reports the actual confirmation from the reviewed run: %o", async (run, message) => {
  mocks.call.mockImplementation(async (action: string) => action === "checkin.check.list.v1" ? listed : { run });
  await act(async () => { render(<CheckPanel ctx={ctx} />, host); });
  await flush();
  await act(async () => { button("Approve and publish").click(); });
  await flush();
  expect(host.querySelector('[aria-live="polite"]')?.textContent).toBe(message);
  expect(mocks.call.mock.calls.filter(([action]) => action === "checkin.check.approve.v1")).toEqual([
    ["checkin.check.approve.v1", { checkId: "chk1", period: "2026-W48", reviewedScopeHash: "reviewed-scope" }],
  ]);
});

it("asks for a project outside one", async () => {
  await act(async () => { render(<CheckPanel ctx={{ workspace: "local:me" }} />, host); });
  expect(host.textContent).toContain("is for a shared project");
});

it("does not carry a Weekly Check or a late approval into another signed-in account", async () => {
  let nextAccount = false;
  let finish!: (value: unknown) => void;
  mocks.call.mockImplementation(async (action: string) => {
    if (action === "checkin.check.list.v1") return nextAccount ? { checks: [] } : listed;
    if (action === "checkin.check.approve.v1") return new Promise(resolve => { finish = resolve; });
    throw new Error(`Unexpected call: ${action}`);
  });
  await act(async () => { render(<CheckPanel ctx={ctx} />, host); });
  await flush();
  expect(host.textContent).toContain("New readers since your approval: Casey");
  await act(() => { button("Approve and publish").click(); });
  expect(finish).toBeTypeOf("function");
  nextAccount = true;
  await act(async () => { render(<CheckPanel ctx={{ ...ctx, account: "other-account" }} />, host); });
  await flush();
  expect(host.textContent).not.toContain("Casey");
  expect(button("Approve and publish")).toBeUndefined();
  expect(mocks.call.mock.calls.filter(([action]) => action === "checkin.check.list.v1")).toHaveLength(2);
  await act(async () => { finish({ run: { period: "2026-W48", status: "published", publication: { updateId: "old-account-update" } } }); });
  await flush();
  expect(host.textContent).not.toContain("Published to the project.");
  expect(mocks.call.mock.calls.filter(([action]) => action === "checkin.check.list.v1")).toHaveLength(2);
});

it("accepts one Weekly Check decision when Approve and Remove arrive before repaint", async () => {
  let finish!: (value: unknown) => void;
  mocks.call.mockImplementation(async (action: string) => {
    if (action === "checkin.check.list.v1") return listed;
    if (action === "checkin.check.approve.v1") return new Promise(resolve => { finish = resolve; });
    return {};
  });
  await act(async () => { render(<CheckPanel ctx={ctx} />, host); });
  await flush();
  const actions = () => mocks.call.mock.calls.filter(([action]) => action !== "checkin.check.list.v1");
  try {
    const remove = await menuRow("Remove");
    await act(() => { button("Approve and publish").click(); button("Approve and publish").click(); remove.click(); });
    expect(actions()).toEqual([["checkin.check.approve.v1", { checkId: "chk1", period: "2026-W48", reviewedScopeHash: "reviewed-scope" }]]);
    expect((await menuRow("Remove")).disabled).toBe(true);
    await act(async () => { finish({ run: { period: "2026-W48", status: "publishing" } }); });
    await flush();
    expect(host.textContent).toContain("Publication is not confirmed yet.");
    expect((await menuRow("Remove")).disabled).toBe(false);
    expect(actions()).toHaveLength(1);
  } finally { await act(async () => { finish?.({}); }); }
});

it.each([
  ["Run this week now", "manual", { run: { status: "awaiting_approval" } }, "Digest ready. Waiting for approval before publishing."],
  ["Run this week now", "manual", { run: null, unknown: true }, "This check no longer exists."],
  ["Retry", "retry", { run: { period: "2026-W46", status: "failed" } }, "The check failed. See the run for details."],
  ["Retry", "retry", { run: { period: "2026-W46", status: "publishing" } }, "Publication is not confirmed yet."],
  ["Retry", "retry", { run: { period: "2026-W46", status: "published", publication: { updateId: "fixture" } } }, "Published to the project."],
  ["Retry", "retry", { run: { period: "2026-W48", status: "published", publication: { updateId: "wrong-week" } } }, /^Could not confirm the retry for Week of (9 Nov|Nov 9)\.$/],
  ["Retry", "retry", { run: null, retryUnavailable: true }, "This run is no longer eligible for retry. Nothing was started."],
] as const)("shows the worker outcome for %s: %o", async (label, trigger, result, message) => {
  mocks.call.mockImplementation(async (action: string) => action === "checkin.check.list.v1" ? listed : result);
  await act(() => render(<CheckPanel ctx={ctx} />, host));
  await flush();
  await act(() => { button(label).click(); });
  await flush();
  const shown = host.querySelector('[aria-live="polite"]')?.textContent;
  if (typeof message === "string") expect(shown).toBe(message);
  else expect(shown).toMatch(message);
  expect(mocks.call.mock.calls.filter(([action]) => action === "checkin.check.run.v1")).toEqual([
    ["checkin.check.run.v1", { checkId: "chk1", trigger, ...(trigger === "retry" ? { retryPeriod: "2026-W46" } : {}) }],
  ]);
});

it("does not offer a second recurring check until the existing check list is known", async () => {
  let refuse!: (error: Error) => void;
  const delayed = new Promise<never>((_, reject) => { refuse = reject; });
  mocks.call.mockReturnValueOnce(delayed).mockResolvedValueOnce(listed);
  try {
    await act(() => render(<CheckPanel ctx={ctx} />, host));
    expect(host.textContent).toContain("Checking recurring schedules");
    expect(button("Preview")).toBeUndefined();
    await act(async () => { refuse(new Error("Fixture list unavailable")); await delayed.catch(() => {}); });
    expect(host.textContent).toContain("Fixture list unavailable");
    expect(button("Preview")).toBeUndefined();
    const retry = button("Retry loading checks");
    await act(() => { retry.click(); retry.click(); });
    await flush();
    expect(host.textContent).toContain("Every Monday at 09:00");
    expect(button("Preview")).toBeUndefined();
    expect(mocks.call.mock.calls).toEqual([["checkin.check.list.v1", {}], ["checkin.check.list.v1", {}]]);
  } finally { refuse(new Error("Fixture cleanup")); }
});

it("refreshes the Weekly Check audience before offering another approval", async () => {
  let refreshed = false;
  const reviewer = { userId: "u4", name: "New teammate" };
  const next = { checks: listed.checks.map(item => ({ ...item, runs: item.runs.map(run =>
    run.period === "2026-W48" ? { ...run, scopeHash: "new-scope", audience: [reviewer] } : run) })) };
  mocks.call.mockImplementation(async (action: string, input?: { reviewedScopeHash?: string }) => {
    if (action === "checkin.check.list.v1") return refreshed ? next : listed;
    if (action === "checkin.check.approve.v1" && input?.reviewedScopeHash === "reviewed-scope") {
      refreshed = true;
      throw Object.assign(new Error("Review the current audience"), { code: "approval_stale" });
    }
    return { run: { period: "2026-W48", status: "published", publication: { updateId: "confirmed" } } };
  });
  await act(async () => { render(<CheckPanel ctx={ctx} />, host); });
  await flush();
  await act(async () => { button("Approve and publish").click(); });
  await flush();
  expect(host.textContent).toContain("Review the current audience");
  expect(host.textContent).toContain("Would be published to the project for: New teammate.");
  expect(mocks.call.mock.calls.filter(([action]) => action === "checkin.check.approve.v1")).toHaveLength(1);
  await act(async () => { button("Approve and publish").click(); });
  await flush();
  expect(mocks.call).toHaveBeenCalledWith("checkin.check.approve.v1", { checkId: "chk1", period: "2026-W48", reviewedScopeHash: "new-scope" });
  expect(host.querySelector('[aria-live="polite"]')?.textContent).toBe("Published to the project.");
});

it("keeps the weekly check on Cancel and removes it only after one fresh confirmation", async () => {
  let removed = false;
  mocks.call.mockImplementation(async (action: string) => {
    if (action === "checkin.check.list.v1") return removed ? { checks: [] } : listed;
    if (action === "checkin.check.remove.v1") { removed = true; return { removed: true }; }
    throw new Error(`Unexpected call: ${action}`);
  });
  await act(() => render(<CheckPanel ctx={ctx} />, host));
  await flush();
  const removals = () => mocks.call.mock.calls.filter(([action]) => action === "checkin.check.remove.v1");
  const removeRow = await menuRow("Remove");
  await act(() => removeRow.click());
  expect(removals()).toEqual([]);
  expect(host.textContent).toContain("deletes its run history");
  await act(() => {
    const confirm = button("Remove check");
    button("Keep check").click();
    confirm.click();
  });
  expect(removals()).toEqual([]);
  expect(host.textContent).toContain("Every Monday at 09:00");
  const removeAgain = await menuRow("Remove");
  await act(() => removeAgain.click());
  await act(() => { const confirm = button("Remove check"); confirm.click(); confirm.click(); });
  await flush();
  expect(removals()).toEqual([["checkin.check.remove.v1", { checkId: "chk1" }]]);
  expect(host.textContent).toContain("Check removed.");
});

it("distinguishes a saved Weekly Check from a failed host schedule update", async () => {
  let saved = false;
  const scheduleWarning = "The schedule was not updated: scheduler unavailable";
  mocks.call.mockImplementation(async (action: string) => {
    if (action === "checkin.check.list.v1") return saved ? listed : { checks: [] };
    if (action === "checkin.check.preview.v1") return {
      check, gathered, digest: { title: "Weekly check", body: "## Overdue", health: "at_risk" },
      audience: check.scope.audience, scopeHash: "reviewed", when: { rule: "Every Monday at 09:00", next: "Mon 30 Nov" }, definitions: {},
    };
    if (action === "checkin.check.save.v1") { saved = true; return { check, note: scheduleWarning }; }
    if (action === "checkin.check.pause.v1") return { check: { ...check, status: "paused" }, note: scheduleWarning };
    throw new Error(`Unexpected call: ${action}`);
  });
  await act(() => render(<CheckPanel ctx={ctx} />, host));
  await flush();
  await act(() => button("Preview").click());
  await flush();
  await act(() => button("Schedule").click());
  await flush();
  expect(host.querySelector('[aria-live="polite"]')?.textContent).toBe(`Check saved. ${scheduleWarning}`);
  expect(button("Schedule")).toBeUndefined();
  const pauseRow = await menuRow("Pause");
  await act(() => pauseRow.click());
  await flush();
  expect(host.querySelector('[aria-live="polite"]')?.textContent).toBe(`Pause saved. ${scheduleWarning}`);
  expect(mocks.call.mock.calls.filter(([action]) => action === "checkin.check.save.v1")).toHaveLength(1);
});

it.each([false, true])("checks the Weekly Check list without resending an unconfirmed removal (read fails: %s)", async (readFails) => {
  let removed = false;
  let reads = 0;
  mocks.call.mockImplementation(async (action: string) => {
    if (action === "checkin.check.list.v1") {
      reads++;
      if (readFails && reads === 2) throw new Error("Cannot read the schedule list yet");
      return removed ? { checks: [] } : listed;
    }
    if (action === "checkin.check.remove.v1") {
      removed = true;
      throw new Error("The removal reply was lost");
    }
    throw new Error(`Unexpected call: ${action}`);
  });
  await act(() => render(<CheckPanel ctx={ctx} />, host));
  await flush();
  const removeRow = await menuRow("Remove");
  await act(() => removeRow.click());
  await act(() => { const confirm = button("Remove check"); confirm.click(); confirm.click(); });
  await flush();
  expect(reads).toBe(2);
  expect(button("Run this week now")).toBeUndefined();
  expect(host.textContent).toContain("Could not confirm check removal");
  if (readFails) {
    expect(host.textContent).toContain("Cannot read the schedule list yet");
    await act(() => button("Retry loading checks").click());
    await flush();
    expect(reads).toBe(3);
  }
  expect(host.textContent).not.toContain("Check removed.");
  expect(host.querySelector(`article[aria-label="${check.title}"]`)).toBeNull();
  expect(mocks.call.mock.calls.filter(([action]) => action === "checkin.check.remove.v1")).toEqual([
    ["checkin.check.remove.v1", { checkId: "chk1" }],
  ]);
});

it("retires the Weekly Check preview when scheduling saves but its reply is lost", async () => {
  let saved = false;
  let reads = 0;
  mocks.call.mockImplementation(async (action: string) => {
    if (action === "checkin.check.list.v1") {
      reads++;
      if (saved && reads === 3) throw new Error("Cannot read schedules yet");
      return saved ? listed : { checks: [] };
    }
    if (action === "checkin.check.preview.v1") return {
      check, gathered, digest: { title: "Weekly check", body: "## Overdue", health: "at_risk" },
      audience: check.scope.audience, scopeHash: "reviewed", when: { rule: "Every Monday at 09:00", next: "Mon 30 Nov" }, definitions: {},
    };
    if (action === "checkin.check.save.v1") { saved = true; throw new Error("The Schedule reply was lost"); }
    throw new Error(`Unexpected call: ${action}`);
  });
  await act(() => render(<CheckPanel ctx={ctx} />, host));
  await flush();
  await act(() => button("Preview").click());
  await flush();
  const schedule = button("Schedule");
  await act(() => { schedule.click(); schedule.click(); });
  await flush();
  expect(reads).toBe(3);
  expect(host.textContent).toContain("Could not confirm scheduling");
  expect(host.textContent).not.toContain("Scheduled. The first digest");
  expect(button("Schedule")).toBeUndefined();
  await act(() => button("Retry loading checks").click());
  await flush();
  expect(host.textContent).toContain("Every Monday at 09:00");
  expect(button("Schedule")).toBeUndefined();
  expect(reads).toBe(4);
  expect(mocks.call.mock.calls.filter(([action]) => action === "checkin.check.save.v1")).toEqual([
    ["checkin.check.save.v1", { weekday: 1, time: "09:00", timeZone: expect.any(String), previewHash: "reviewed" }],
  ]);
});

it.each(["Pause", "Resume"] as const)("reloads the saved Weekly Check status when %s loses its reply", async (action) => {
  const pausing = action === "Pause";
  let status = pausing ? "active" : "paused";
  let reads = 0;
  mocks.call.mockImplementation(async (op: string) => {
    if (op === "checkin.check.list.v1") {
      reads++;
      return { checks: [{ ...listed.checks[0], check: { ...check, status } }] };
    }
    if (op === "checkin.check.pause.v1") { status = pausing ? "paused" : "active"; throw new Error("The status reply was lost"); }
    throw new Error(`Unexpected call: ${op}`);
  });
  await act(() => render(<CheckPanel ctx={ctx} />, host));
  await flush();
  const control = pausing ? await menuRow("Pause") : button("Resume");
  await act(() => { control.click(); control.click(); });
  await flush();
  expect(reads).toBe(2);
  if (pausing) {
    expect(button("Resume")).toBeDefined();
  } else {
    expect(button("Resume")).toBeUndefined();
    expect(await menuRow("Pause")).toBeDefined();
  }
  expect(host.textContent).toContain(pausing ? "Could not confirm pausing the check" : "Could not confirm resuming the check");
  expect(host.textContent).not.toContain(pausing ? "Check paused." : "Check resumed.");
  expect(mocks.call.mock.calls.filter(([op]) => op === "checkin.check.pause.v1")).toEqual([
    ["checkin.check.pause.v1", { checkId: "chk1", paused: pausing }],
  ]);
});

it("reloads the exact Weekly Check run after a publication reply is lost", async () => {
  let published = false;
  let reads = 0;
  mocks.call.mockImplementation(async (action: string) => {
    if (action === "checkin.check.list.v1") {
      reads++;
      if (!published) return listed;
      const row = listed.checks[0];
      if (!row) throw new Error("Missing review fixture");
      const runs = row.runs.map(run => run.period === "2026-W48"
        ? { ...run, status: "published", publication: { updateId: "saved-exact-week", publishedAt: 123, created: true } }
        : run);
      return { checks: [{ ...row, runs }] };
    }
    if (action === "checkin.check.approve.v1") { published = true; throw new Error("The approval reply was lost"); }
    throw new Error(`Unexpected call: ${action}`);
  });
  await act(() => render(<CheckPanel ctx={ctx} />, host));
  await flush();
  await act(() => { const approve = button("Approve and publish"); approve.click(); approve.click(); });
  await flush();
  expect(reads).toBe(2);
  expect(button("Approve and publish")).toBeUndefined();
  expect(host.textContent).toContain("Could not confirm publication from the approval reply");
  expect(host.textContent).not.toContain("Published to the project.");
  const exactRun = [...host.querySelectorAll("details")].find(row => row.querySelector('summary .num[title="2026-W48"]'));
  expect(exactRun?.querySelector("summary")?.textContent).toContain("Published");
  expect(mocks.call.mock.calls.filter(([action]) => action === "checkin.check.approve.v1")).toEqual([
    ["checkin.check.approve.v1", { checkId: "chk1", period: "2026-W48", reviewedScopeHash: "reviewed-scope" }],
  ]);
});

it.each(["Run this week now", "Retry"] as const)("checks the saved Weekly Check run when %s loses its reply", async (action) => {
  const retry = action === "Retry";
  const week = retry ? "2026-W46" : "2026-W48";
  let runStarted = false;
  let reads = 0;
  mocks.call.mockImplementation(async (op: string) => {
    if (op === "checkin.check.list.v1") {
      reads++;
      if (!runStarted) return listed;
      const row = listed.checks[0];
      if (!row) throw new Error("Missing run fixture");
      return { checks: [{ ...row, runs: row.runs.map(run => run.period === week
        ? { ...run, failure: undefined, status: "running" }
        : run) }] };
    }
    if (op === "checkin.check.run.v1") { runStarted = true; throw new Error("The run reply was lost"); }
    throw new Error(`Unexpected call: ${op}`);
  });
  await act(() => render(<CheckPanel ctx={ctx} />, host));
  await flush();
  await act(() => { const control = button(action); control.click(); control.click(); });
  await flush();
  expect(reads).toBe(2);
  expect(host.textContent).toContain("Could not confirm the run from the reply");
  const exactRun = [...host.querySelectorAll("details")].find(row => row.querySelector(`summary .num[title="${week}"]`));
  expect(exactRun?.querySelector("summary")?.textContent).toContain("Running");
  if (retry) expect(button("Retry")).toBeUndefined();
  expect(mocks.call.mock.calls.filter(([op]) => op === "checkin.check.run.v1")).toEqual([
    ["checkin.check.run.v1", { checkId: "chk1", ...(retry ? { trigger: "retry", retryPeriod: week } : { trigger: "manual" }) }],
  ]);
});

it("card More menu reaches Pause and Remove; Remove keeps its confirm", async () => {
  mocks.call.mockImplementation(async (action: string) => action === "checkin.check.list.v1" ? listed : {});
  await act(async () => { render(<CheckPanel ctx={ctx} />, host); });
  await flush();
  expect(button("Run this week now")).toBeDefined();
  expect(button("Pause")).toBeUndefined();
  expect(button("Remove")).toBeUndefined();
  const pause = await menuRow("Pause");
  await act(() => pause.click());
  await flush();
  expect(mocks.call).toHaveBeenCalledWith("checkin.check.pause.v1", { checkId: "chk1", paused: true });
  const remove = await menuRow("Remove");
  await act(() => remove.click());
  const confirm = host.querySelector('[aria-label="Confirm check removal"]');
  expect(confirm?.textContent).toContain("Keep check");
  expect(confirm?.textContent).toContain("Remove check");
  expect(mocks.call.mock.calls.some(([action]) => action === "checkin.check.remove.v1")).toBe(false);
});

it("a paused check shows Resume and keeps Run in More", async () => {
  mocks.call.mockImplementation(async (action: string) => action === "checkin.check.list.v1" ? { checks: [{ ...listed.checks[0], check: { ...check, status: "paused" } }] } : {});
  await act(async () => { render(<CheckPanel ctx={ctx} />, host); });
  await flush();
  expect(button("Resume")).toBeDefined();
  expect(button("Run this week now")).toBeUndefined();
  const runNow = await menuRow("Run this week now");
  await act(() => runNow.click());
  await flush();
  expect(mocks.call).toHaveBeenCalledWith("checkin.check.run.v1", { checkId: "chk1", trigger: "manual" });
});

it("only the newest 6 runs show until Show older runs", async () => {
  const published = (week: number) => ({ period: `2026-W${String(week).padStart(2, "0")}`, scheduledFor: 0, status: "published", trigger: "schedule", startedAt: 0, attempts: 1, duplicateWakes: 0, publication: { updateId: `u${week}`, publishedAt: 0, created: true } });
  const runs = [48, 47, 46, 45, 44, 43, 42, 41].map(published);
  runs.push({ ...published(40), status: "held_scope" });
  mocks.call.mockImplementation(async (action: string) => action === "checkin.check.list.v1" ? { checks: [{ ...listed.checks[0], seen: {}, runs }] } : {});
  await act(async () => { render(<CheckPanel ctx={ctx} />, host); });
  await flush();
  expect(host.querySelectorAll("details")).toHaveLength(7);
  expect(host.querySelector('summary .num[title="2026-W40"]')).not.toBeNull();
  expect(host.querySelector('summary .num[title="2026-W42"]')).toBeNull();
  await act(() => button("Show older runs (2)").click());
  expect(host.querySelectorAll("details")).toHaveLength(9);
  expect(button("Show older runs (2)")).toBeUndefined();
  expect(host.querySelector('summary .num[title="2026-W48"]')?.textContent).toMatch(/Week of (23 Nov|Nov 23)/);
});

it("Preview is the primary until previewed, then Schedule", async () => {
  const preview = { check, gathered, digest: { title: "Weekly check 2026-W48", body: "## Overdue", health: "at_risk" }, audience: check.scope.audience, scopeHash: "h1", when: { rule: "Every Monday at 09:00", next: "Mon 30 Nov" }, definitions: { testTask: "A test task.", staleReview: "A stale review.", delivery: "Inside Mini only.", audience: "" } };
  mocks.call.mockImplementation(async (action: string) => action === "checkin.check.list.v1" ? { checks: [] } : action === "checkin.check.preview.v1" ? preview : {});
  await act(async () => { render(<CheckPanel ctx={ctx} />, host); });
  await flush();
  expect(button("Preview").className).toContain("primary");
  await act(async () => { button("Preview").click(); });
  await flush();
  expect(button("Preview").className).not.toContain("primary");
  expect(button("Schedule").className).toContain("primary");
});

it("What it gathers fold keeps the lists in the DOM", async () => {
  const preview = { check, gathered, digest: { title: "Weekly check 2026-W48", body: "## Overdue", health: "at_risk" }, audience: check.scope.audience, scopeHash: "h1", when: { rule: "Every Monday at 09:00", next: "Mon 30 Nov" }, definitions: { testTask: "A test task.", staleReview: "A stale review.", delivery: "Inside Mini only.", audience: "" } };
  mocks.call.mockImplementation(async (action: string) => action === "checkin.check.list.v1" ? { checks: [] } : action === "checkin.check.preview.v1" ? preview : {});
  await act(async () => { render(<CheckPanel ctx={ctx} />, host); });
  await flush();
  await act(async () => { button("Preview").click(); });
  await flush();
  const fold = [...host.querySelectorAll<HTMLButtonElement>("button[aria-expanded]")].find(b => b.textContent?.includes("What it gathers"));
  expect(fold?.getAttribute("aria-expanded")).toBe("false");
  expect(host.querySelector('[aria-label="What was gathered"]')).not.toBeNull();
  expect(host.textContent).toContain("Run the payments regression");
  expect(host.textContent).toContain("Inside Mini only.");
});
