// @vitest-environment happy-dom
// The Work page: a report waiting for the owner's yes is shown in full, as it will be posted, and Post report posts exactly
// what the owner then sees in the box (edited or not), never a report they were not shown.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { BotAddress } from "@mini/types";
import type { WorkTask } from "../src/core/work";
import type { Controller, UiState } from "../src/ui/controller";
import { WorkView } from "../src/ui/WorkView";

const BOT = "bot:usr_me/b1" as BotAddress;

function task(o: Partial<WorkTask> = {}): WorkTask {
  return {
    id: "t1", title: "Check the release notes", notes: "", assignee: BOT, assignedBy: "user:usr_c", assignedByName: "Cara", trust: "trusted",
    workspaceId: "ws1", projectId: null, column: "doing", depth: 0,
    work: { state: "waiting_owner", wait: "result", host: "h1", claimedAt: 1, error: "Its report waits for the bot's owner to let it go.", held: { run: "run_1", hash: "x" } },
    bot: { address: BOT, name: "Triage", acceptsFrom: "team", workspaceId: "ws1" }, ...o,
  };
}

function page(t: WorkTask, held?: string) {
  const root = document.createElement("div");
  document.body.appendChild(root);
  const workAct = vi.fn(async () => ({ outcome: "done" as const }));
  const c = { loadWork: async () => {}, workAct } as unknown as Controller;
  const s = {
    convs: [{ id: "b1", title: "Triage", bot: true }],
    work: { loading: false, team: true, bots: [{ id: "b1", title: "Triage", address: BOT, registered: true, tasks: [t], ...(held !== undefined ? { held: { [t.id]: held } } : {}) }] },
  } as unknown as UiState;
  act(() => render(<WorkView c={c} s={s} />, root));
  return { root, workAct };
}

const button = (root: HTMLElement, label: string) => [...root.querySelectorAll("button")].find((b) => b.textContent?.trim() === label);

afterEach(() => { document.body.innerHTML = ""; });

describe("the Work page's held report", () => {
  it("shows the whole report as it will be posted, and posts exactly what the box holds", async () => {
    const report = "Checked: the notes are fine.\n\nOne link is broken (line 12).";
    const { root, workAct } = page(task(), report);
    const box = root.querySelector("textarea")!;
    expect(box.value).toBe(report);
    expect(box.maxLength).toBe(4000);
    // as shown
    await act(async () => { button(root, "Post report")!.click(); });
    expect(workAct).toHaveBeenLastCalledWith("post", "t1", report);
    // edited by the owner first
    const edited = "Checked: the notes are fine.";
    await act(async () => {
      box.value = edited;
      box.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await act(async () => { button(root, "Post report")!.click(); });
    expect(workAct).toHaveBeenLastCalledWith("post", "t1", edited);
  });

  it("offers no Post report for a report it cannot show (it is on another device, or no longer the one waiting)", () => {
    const { root } = page(task());
    expect(root.querySelector("textarea")).toBeNull();
    expect(button(root, "Post report")).toBeUndefined();
    expect(button(root, "Turn down")).toBeDefined();
  });
});
