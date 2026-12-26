// @vitest-environment happy-dom
// What a script did, in the chat (`ScriptSteps`, ui/parts.tsx): one line that counts, and the whole list under it.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it } from "vitest";
import type { Step } from "../src/core/types";
import { StepList, familySummary, groupSteps } from "../src/ui/parts";

const step = (id: string, action: string, o: Partial<Step> = {}): Step => ({ id, kind: "tool", action, title: `Step ${id}`, status: "ok", startedAt: 1000, endedAt: 1500, ...o });
const listed = Array.from({ length: 20 }, (_, i) => `Change a note · Note ${i + 1} · title: T${i + 1}`);
const lead = (o: Partial<Step> = {}) => step("s", "agent.run.script.v1", { title: "Give each note a title", listed, ...o });
const read = step("r", "notes.list.v1", { batch: "s", risk: "read" });
const made = (n: number, o: Partial<Step> = {}) => Array.from({ length: n }, (_, i) => step(`c${i + 1}`, "notes.update.v1", { batch: "s", risk: "write_local", input: { id: `n${i + 1}` }, ...(i === n - 1 ? o : {}) }));

let root: HTMLElement;
beforeEach(() => { root = document.createElement("div"); document.body.append(root); });
afterEach(async () => { await act(() => render(null, root)); root.remove(); });
const draw = (steps: Step[]) => act(() => render(<StepList steps={steps} />, root));
const head = () => root.querySelector<HTMLButtonElement>(".script > .explore-head")!;
const all = () => root.querySelector<HTMLButtonElement>(".script-all");
const rows = () => [...root.querySelectorAll(".explore-body .step .t, .explore-body .script-next")].map((x) => x.textContent);

it("puts a script and every call it made in one group, and counts the calls once", () => {
  const other = step("x", "notes.create.v1");
  const groups = groupSteps([lead(), read, ...made(20), other]);
  expect(groups.map((g) => g.kind)).toEqual(["script", "step"]);
  expect(groups[0]).toMatchObject({ step: { id: "s" }, steps: { length: 21 } });
  expect(familySummary([lead(), read, ...made(20)])).toBe("1 read, 20 edits");
});

it("ends as one line, and opens to the list with each change's own row", async () => {
  await draw([lead({ summary: "Made 20 changes" }), read, ...made(20)]);
  expect(head().textContent).toContain("Give each note a title · Made 20 changes");
  expect(head().getAttribute("aria-expanded")).toBe("false");
  expect(root.querySelectorAll(".step")).toHaveLength(0);
  await act(() => head().click());
  expect(rows()).toHaveLength(9);
  expect(rows()[1]).toContain("Change a note · Note 1 · title: T1");
  expect(all()!.textContent).toBe("Show all 20");
  await act(() => all()!.click());
  expect(rows()).toHaveLength(21);
  expect(all()).toBeNull();
});

it("has the whole list before anything on it is made, and says what is still to come", async () => {
  await draw([lead({ status: "running", endedAt: undefined, summary: "0 of 20 done" }), read]);
  // The question under it holds the first lines, so they are not on show twice.
  expect(head().getAttribute("aria-expanded")).toBe("false");
  await act(() => head().click());
  expect(root.querySelectorAll(".script-next")).toHaveLength(8);
  await act(() => all()!.click());
  expect(root.querySelectorAll(".script-next")).toHaveLength(20);
});

it("goes on to the first line that came when Show all goes with its press", async () => {
  await draw([lead({ status: "running", endedAt: undefined, summary: "0 of 20 done" }), read]);
  await act(() => head().click());
  all()!.focus();
  all()!.click(); // drawn as in the app, not at the end of act()
  await new Promise((r) => setTimeout(r, 20));
  expect([document.activeElement?.className, document.activeElement?.textContent]).toEqual(["script-next", listed[8]]);
});

it("counts on one line while it works, and opens by itself at a change that waits for a yes", async () => {
  await draw([lead({ status: "running", endedAt: undefined, summary: "11 of 20 done" }), read, ...made(12, { status: "running", endedAt: undefined })]);
  expect(head().textContent).toContain("11 of 20 done");
  expect(head().getAttribute("aria-expanded")).toBe("false");
  await draw([lead({ status: "running", endedAt: undefined, summary: "11 of 20 done" }), read, ...made(12, { status: "waiting", endedAt: undefined })]);
  expect(rows().some((r) => r?.includes("Wants to: Change a note · Note 12 "))).toBe(true);
});

it("says how many were not done", async () => {
  await draw([lead({ summary: "Made 2 of 20 changes" }), read, ...made(3, { status: "denied" })]);
  expect(head().textContent).toContain("Made 2 of 20 changes · 1 not done");
});
