// @vitest-environment happy-dom
// The look's Tool steps choice: a turn's steps are listed from the start, or folded to their summary line
// until opened. A step that waits on the person opens the block either way, so a request is never hidden.
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { Run, Step } from "../src/core/types";
import { applyLook } from "../src/ui/look";
import { StepsBlock } from "../src/ui/parts";

const step = (o: Partial<Step> = {}): Step => ({ id: "s1", kind: "tool", action: "mail.send.v1", title: "Send the note", status: "ok", startedAt: 1, ...o });
const c = { state: { runs: {} }, mini: { ui: { openView() {} } } } as never;

let root: HTMLElement;
beforeEach(() => { root = document.createElement("div"); document.body.append(root); });
afterEach(() => { render(null, root); root.remove(); applyLook({}); });

const show = async (steps: Step[], status?: Run["status"]) => {
  await act(() => render(<StepsBlock steps={steps} run={{ id: "run_1", steps, status } as unknown as Run} c={c} />, root));
  return root.querySelector<HTMLButtonElement>(".steps-toggle") as HTMLButtonElement;
};

describe("the look's Tool steps choice", () => {
  it("lists the steps from the start by default", async () => {
    const toggle = await show([step()]);
    expect(toggle.getAttribute("aria-expanded")).toBe("true");
    expect(root.textContent).toContain("Send the note");
  });

  it("folds them when chosen, and a click opens them", async () => {
    applyLook({ lookSteps: "folded" });
    const toggle = await show([step()]);
    expect(toggle.getAttribute("aria-expanded")).toBe("false");
    expect(root.textContent).not.toContain("Send the note");
    await act(() => toggle.click());
    expect(toggle.getAttribute("aria-expanded")).toBe("true");
    expect(root.textContent).toContain("Send the note");
  });

  it("opens a folded block while a step waits on the person", async () => {
    applyLook({ lookSteps: "folded" });
    const toggle = await show([step(), step({ id: "s2", title: "Delete the folder", status: "waiting" })]);
    expect(toggle.getAttribute("aria-expanded")).toBe("true");
    expect(root.textContent).toContain("Delete the folder");
  });
});

describe("the mode a run was sent in", () => {
  const showRun = async (run: Partial<Run>, steps: Step[], ctl: unknown = c) => {
    await act(() => render(<StepsBlock steps={steps} run={{ id: "run_1", steps, status: "running", ...run } as unknown as Run} c={ctl as never} />, root));
    return root.querySelector<HTMLButtonElement>(".steps-toggle") as HTMLButtonElement;
  };
  const going = [step(), step({ id: "s2", title: "Read the calendar", status: "running" })];

  it("starts Chat and Vibe on one live line, and Work with its steps in sight", async () => {
    for (const mode of ["read", "full"] as const) {
      const toggle = await showRun({ mode }, going);
      expect(toggle.getAttribute("aria-expanded")).toBe("false");
      expect(toggle.querySelector(".steps-now")?.textContent).toContain("Read the calendar");
      render(null, root);
    }
    expect((await showRun({ mode: "ask" }, going)).getAttribute("aria-expanded")).toBe("true");
  });

  it("never folds away a step that waits on the person, nor a bot's run by its own setting", async () => {
    expect((await showRun({ mode: "full" }, [step(), step({ id: "s2", title: "Delete the folder", status: "waiting" })])).getAttribute("aria-expanded")).toBe("true");
    render(null, root);
    expect((await showRun({ mode: "read" }, going, { state: { runs: {}, conv: { bot: true } }, mini: { ui: { openView() {} } } })).getAttribute("aria-expanded")).toBe("true");
  });
});

describe("a finished run's steps", () => {
  it("fold to their head once the run ended, and a click opens them", async () => {
    const toggle = await show([step(), step({ id: "s2", title: "File the reply", status: "error", error: "The folder is gone." })], "done");
    expect(toggle.getAttribute("aria-expanded")).toBe("false");
    expect(toggle.getAttribute("aria-controls")).toBeNull();
    expect(root.textContent).not.toContain("Send the note");
    expect(toggle.querySelector(".steps-label")?.textContent).toBe("2 steps");
    expect(toggle.querySelector(".steps-failed")?.textContent).toBe("· 1 failed");
    // Ended, the head has no spinner and no Open trace of its own: the footer holds it.
    expect(toggle.querySelector(".mini-spin")).toBeNull();
    expect(root.querySelector(".steps-trace")).toBeNull();
    await act(() => toggle.click());
    expect(toggle.getAttribute("aria-expanded")).toBe("true");
    const list = root.querySelector(".steps-list");
    expect(list?.id).toBeTruthy();
    expect(toggle.getAttribute("aria-controls")).toBe(list?.id);
    expect(list?.textContent).toContain("Send the note");
    // A failed row says so in a word, and why under it while closed.
    const failed = root.querySelector<HTMLButtonElement>("button.step.error");
    expect(failed?.querySelector(".step-state")?.textContent).toBe("Failed");
    expect(failed?.nextElementSibling?.classList.contains("step-err")).toBe(true);
    expect(failed?.nextElementSibling?.textContent).toBe("The folder is gone.");
  });

  it("stay open when a step waits on the person or was stopped at customs", async () => {
    const waiting = await show([step(), step({ id: "s2", title: "Delete the folder", status: "waiting" })], "done");
    expect(waiting.getAttribute("aria-expanded")).toBe("true");
    expect(root.textContent).toContain("Delete the folder");
    render(null, root);
    const customs = await show([step({ customs: { room: "room_birch", roomName: "Birch", itemId: "m_b" } })], "done");
    expect(customs.getAttribute("aria-expanded")).toBe("true");
    expect(root.textContent).toContain("Send the note");
  });

  it("folded while the run works, the head names the step at work beside the one spinner", async () => {
    applyLook({ lookSteps: "folded" });
    const toggle = await show([step(), step({ id: "s2", title: "Read the inbox", status: "running" })], "running");
    expect(toggle.getAttribute("aria-expanded")).toBe("false");
    expect(toggle.querySelector(".steps-now")?.textContent).toBe("· Read the inbox");
    expect(toggle.querySelectorAll(".mini-spin")).toHaveLength(1);
    expect(root.querySelectorAll(".mini-spin")).toHaveLength(1);
    expect(root.querySelector(".steps-trace")?.textContent).toBe("Open trace");
    await act(() => toggle.click());
    // Opened, the spinner is the row's and the head is the chevron again.
    expect(toggle.querySelector(".steps-now")).toBeNull();
    expect(toggle.querySelector(".mini-spin")).toBeNull();
    expect(root.querySelector("button.step.running .mini-spin")).not.toBeNull();
  });
});

describe("the block's head line", () => {
  it("counts the steps by kind alone, every piece parted by the middle dot", async () => {
    const sub = step({ id: "d1", action: "agent.delegate.v1", virtual: "delegate", title: "Explore · List every note", input: { task: "List every note" } });
    let toggle = await show([sub], "done");
    expect(toggle.querySelector(".steps-label")?.textContent).toBe("1 sub-task");
    expect(toggle.querySelector(".steps-sum")?.textContent).toBe("1 sub-task");
    render(null, root);
    toggle = await show([step({ id: "r1", action: "notes.read.v1", title: "Read a note" }), { ...sub, id: "d2" }, { ...sub, id: "d3" }], "done");
    // No "3 steps" before the kinds (it would only say their sum again), and no comma beside the dots.
    expect(toggle.querySelector(".steps-sum")?.textContent).toBe("1 file · 2 sub-tasks");
    render(null, root);
    toggle = await show([step({ id: "r1", action: "notes.read.v1", title: "Read a note" }), { ...sub, id: "d2", status: "error", error: "No." }], "done");
    expect(toggle.querySelector(".steps-sum")?.textContent).toBe("1 file · 1 sub-task · 1 failed");
    // The pieces sit in one line of text: no flex gap adds to the space before a separator.
    expect([...(toggle.querySelector(".steps-sum")?.children ?? [])].map((el) => el.className)).toEqual(["steps-label", "steps-failed"]);
  });

  it("calls steps of no named kind steps, and others beside named ones other steps", async () => {
    const { headFamilies } = await import("../src/ui/parts");
    const other = (id: string) => step({ id, action: "weather.now.v1", title: "Weather" });
    expect(headFamilies([other("a"), other("b")])).toBe("2 steps");
    expect(headFamilies([other("a")])).toBe("1 step");
    expect(headFamilies([step({ id: "r", action: "notes.read.v1" }), other("a")])).toBe("1 file · 1 other step");
  });

  it("names reads in the words of the row under it: the head and Explored agree", async () => {
    const { headFamilies, ExploreBatch } = await import("../src/ui/parts");
    const reads = [step({ id: "s1", action: "notes.list.v1", title: "List notes" }), step({ id: "s2", action: "recipes.list.v1", title: "List recipes" })];
    expect(headFamilies(reads)).toBe("2 searches");
    render(<ExploreBatch steps={reads} />, root);
    expect(root.querySelector(".explore-head .t")?.textContent).toMatch(/^Explored 2 searches/);
    render(null, root);
    const mixed = [step({ id: "f", action: "notes.read.v1" }), step({ id: "q", action: "notes.search.v1" }), step({ id: "p", action: "browser.read.v1" }), step({ id: "e", action: "notes.create.v1" })];
    expect(headFamilies(mixed)).toBe("1 file · 1 search · Looked at 1 page · 1 edit");
  });

  it("keeps the same words in a narrow block: no rule hides the kinds or a fan-out child's task", () => {
    const css = readFileSync(resolve(__dirname, "../src/ui/agent.css"), "utf8");
    expect(css).not.toMatch(/\.steps-fam\s*\{[^}]*display:\s*none/);
    expect(css).not.toMatch(/\.fan-task\s*\{[^}]*display:\s*none/);
    expect(css).toMatch(/\.fan-report \{[^}]*color: var\(--muted\)/);
  });
});

describe("an explore batch's head", () => {
  it("says the time inside the line's own text, so no flex gap stands before its dot", async () => {
    const { ExploreBatch } = await import("../src/ui/parts");
    const reads = [step({ id: "x1", action: "notes.search.v1", title: "Search", startedAt: 1, endedAt: 300 }), step({ id: "x2", action: "notes.search.v1", title: "Search", startedAt: 2, endedAt: 400 })];
    await act(() => render(<ExploreBatch steps={reads} c={c} />, root));
    const t = root.querySelector(".explore-head > .t");
    expect(t?.textContent).toBe("Explored 2 searches · under 1s");
    expect(root.querySelector(".explore-head > .muted")).toBeNull();
  });
});

describe("rows inside something that already spins", () => {
  it("show a call in hand as a static dot, with no second spinner", async () => {
    const { QuietLiveSteps } = await import("../src/ui/parts");
    const steps = [step({ id: "s2", title: "Read the inbox", status: "running" })];
    await act(() => render(<QuietLiveSteps.Provider value={true}><StepsBlock steps={steps} run={{ id: "run_1", steps, status: "running" } as unknown as Run} c={c} compact /></QuietLiveSteps.Provider>, root));
    expect(root.querySelector(".mini-spin")).toBeNull();
    const icon = root.querySelector("button.step.running .sicon");
    expect(icon?.hasAttribute("data-quiet")).toBe(true);
    expect(icon?.getAttribute("aria-hidden")).toBe("true");
  });
});

describe("a step's line", () => {
  it("leaves the engine's record id out", async () => {
    await show([step({ action: "notes.create.v1", title: "Create a note", summary: "id n_mxkwfxzvgjwv" })]);
    const row = root.querySelector("button.step .t");
    expect(row?.textContent).toBe("Create a note");
  });
});
