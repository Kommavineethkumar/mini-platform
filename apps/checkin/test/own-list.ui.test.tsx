// @vitest-environment happy-dom
// One's own check-ins, kept on this device: read as they are written elsewhere, headed like a diary, taken back after a slip, and
// milestones that are ready by hand in a Mini without the Board.
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { body, box, button, cap, click, LOCAL, local, mount, must, post, reset, root, saveLocal, send, settle, SHARED, state, type } from "./labsHarness";
vi.mock("@mini/sdk", async () => ({ mini: (await import("./labsHarness")).fake }));
import { App } from "../src/App";
import { key } from "../src/service";
import { diaryWords, plainCheckin } from "../src/spoken";

const usualCap = must(cap.getMockImplementation(), "cap");
const entries = () => [...root.querySelectorAll<HTMLElement>(".entry")];
const stored = () => state.store.get(key(LOCAL, "updates")) as { id: string }[];
const after = async (ms: number) => { await act(async () => { await new Promise(r => setTimeout(r, ms)); }); await settle(); };
beforeEach(() => { vi.useFakeTimers({ toFake: ["Date"], now: local(2026, 12, 24, 16) }); });
afterEach(async () => { await reset(); cap.mockImplementation(usualCap); vi.useRealTimers(); });

it("shows a check-in that the Agent or another window wrote, and reads nothing for other things that are kept", async () => {
  await mount(App);
  expect(root.textContent).toContain("No check-ins yet");
  await type("Completed", "Half written");
  saveLocal([post("a", local(2026, 12, 24, 15), body("Sent the invoice", "", ""))]);
  await send("storage.changed", { workspace: "local:one", key: key(LOCAL, "updates") }); await after(300);
  expect(entries()).toHaveLength(1); expect(entries()[0]?.textContent).toContain("Sent the invoice");
  expect(box("Completed").value).toBe("Half written");
  const reads = () => cap.mock.calls.filter(([, op, a]) => op === "get" && a.key === key(LOCAL, "updates")).length, was = reads();
  await send("storage.changed", { workspace: "local:one", key: key(LOCAL, "draft") }); await send("storage.changed", { workspace: "local:two", key: key(LOCAL, "updates") }); await after(300);
  expect(reads()).toBe(was);
});

it("heads each one with its day, and leaves out the boxes that were left empty", async () => {
  saveLocal([post("a", local(2026, 12, 24, 14), body("Now", "", "")), post("b", local(2026, 12, 23, 20), body("", "Slides", "")), post("c", local(2026, 12, 21), body("Read", "Outline", "nothing")), post("d", local(2025, 12, 1), body("", "", ""))]);
  await mount(App);
  expect(entries().map(e => e.querySelector(".entry-head strong")?.textContent)).toEqual(["2 hours ago", expect.stringMatching(/^Wednesday, .*Yesterday$/), expect.stringMatching(/^Monday, .*3 days ago$/), expect.stringMatching(/^Monday, .*2025$/)]);
  expect(entries().map(e => [...e.querySelectorAll("h3")].map(h => h.textContent))).toEqual([["Completed"], ["Up next"], ["Completed", "Up next", "Blockers"], []]);
  expect(entries()[2]?.textContent).toContain("nothing"); expect(entries()[3]?.textContent).toContain("Nothing listed.");
  expect(root.textContent).not.toContain("None");
});

it("takes back what was just posted, with its words in the form again", async () => {
  await mount(App);
  await type("Completed", "Half a thought"); await click("Post check-in");
  expect(root.textContent).toContain("Check-in posted."); expect(stored()).toHaveLength(1);
  await click("Undo");
  expect(stored()).toEqual([]); expect(entries()).toHaveLength(0);
  expect(box("Completed").value).toBe("Half a thought"); expect(root.textContent).toContain("Taken back. Your words are in the form.");
  expect(document.activeElement).toBe(box("Completed"));
});
it("offers that only while nothing new is written, and never for a check-in that others have", async () => {
  await mount(App);
  await type("Completed", "One"); await click("Post check-in"); expect(button("Undo")).toBeDefined();
  await type("Completed", "Two"); expect(button("Undo")).toBeUndefined();
  await reset(); state.context = SHARED;
  await mount(App); await type("Completed", "For the team"); await click("Post check-in");
  expect(entries()).toHaveLength(1); expect(button("Undo")).toBeUndefined();
});

it("counts the sign-offs alone in a Mini without the Board, and has nothing to try again", async () => {
  cap.mockImplementation(async (...a) => (a[0] === "actions.invoke" ? { actions: [] } : usualCap(...a)));
  state.store.set(key(LOCAL, "milestones"), [{ id: "m1", title: "Launch" }]);
  state.store.set(key(LOCAL, "signoffs:m1"), [{ id: "s1", title: "Checked on a phone", reviewedAt: null }]);
  await mount(App);
  await act(async () => { must([...root.querySelectorAll<HTMLElement>(".viewbar button, .viewbar [role=radio]")].find(b => b.textContent?.trim() === "Milestones"), "Milestones").click(); }); await settle();
  expect(root.textContent).toContain("Only what you check off by hand counts here"); expect(root.querySelector('[role="alert"]')).toBeNull();
  expect(button("Retry milestones")).toBeUndefined(); expect(root.textContent).not.toContain("tasks complete");
  expect(root.textContent).toContain("0 / 1 signed off"); expect(root.textContent).toContain("Not ready");
  await act(async () => { must(root.querySelector<HTMLInputElement>('input[type="checkbox"]'), "sign-off").click(); }); await settle();
  expect(root.textContent).toContain("1 / 1 signed off"); expect(root.textContent).toContain("Ready for release");
});

it("copies as plain text, without marks and empty parts", () => {
  const u = (text: string, health: "on_track" | "at_risk" = "on_track") => plainCheckin({ body: text, health });
  expect(u(body("- One\n- Two", "", "Keys"))).toBe("Completed\n- One\n- Two\n\nBlockers\nKeys");
  expect(u(body("One", "", ""), "at_risk")).toBe("At risk\n\nCompleted\nOne");
  expect(u(`# Check-in\n\n${body("", "Slides", "")}\n\n## Who helped you?\nBen`)).toBe("Up next\nSlides\n\nWho helped you?\nBen");
  expect(u("Free text\n## as is")).toBe("Free text\n## as is");
});
it("says yesterday for the evening before, though it is hours ago", () => { expect(diaryWords(local(2026, 12, 23, 23), local(2026, 12, 24, 8)).ago).toBe("Yesterday"); });
