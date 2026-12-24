// @vitest-environment happy-dom
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { body, box, button, cap, click, local, LOCAL, mount, must, post, request, reset, root, saveLocal, send, settle, SHARED, state, type } from "./labsHarness";
vi.mock("@mini/sdk", async () => ({ mini: (await import("./labsHarness")).fake }));
import { App } from "../src/App";

const ON = { labsLeftOff: true };
const MONDAY = local(2026, 12, 14), NOW = local(2026, 12, 16);
const title = "Pick up where you left off";
const previous = body("- Old", "- Plan the launch\n- Write the guide", "- Waiting for keys");
beforeEach(() => { vi.useFakeTimers({ toFake: ["Date"], now: NOW }); saveLocal([post("last", MONDAY, previous)]); });
afterEach(async () => { await reset(); vi.useRealTimers(); });

it("off: no trace of it and no extra calls", async () => {
  await mount(App);
  expect(root.textContent).not.toContain(title);
  expect(root.querySelector(".lab-card")).toBeNull();
  await reset();
  Object.assign(state, { context: SHARED, updates: [post("a", MONDAY, previous, { id: "me1", name: "Me" })] });
  await mount(App);
  expect(request.mock.calls.filter(c => c[2] === "me")).toEqual([]);
  // The page reads whether a reminder to check in is set, whatever this experiment says.
  expect(cap.mock.calls.filter(c => c[1] !== "get" && !c[2]?.keys?.every(k => k.endsWith(":reminders")))).toEqual([]);
});

it("puts each line where it was sent, takes a press back, and never touches typed text", async () => {
  await mount(App, ON);
  const card = must(root.querySelector(".lab-card"), "card");
  expect(card.compareDocumentPosition(must(root.querySelector(".composer"), "form"))).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
  expect(card.textContent).toContain(`From your last check-in, on ${new Date(MONDAY).toLocaleDateString(undefined, { weekday: "long" })}`);
  expect(card.textContent).not.toContain("Old");
  expect(box("Completed").value + box("Up next").value + box("Blockers").value).toBe("");
  await type("Completed", "Typed first");
  await click("Done: Plan the launch");
  await click("Still going: Write the guide");
  await click("Still going: Waiting for keys");
  expect(box("Completed").value).toBe("Typed first\n- Plan the launch");
  expect(box("Up next").value).toBe("- Write the guide");
  expect(box("Blockers").value).toBe("- Waiting for keys");
  expect(button("Done: Plan the launch")?.getAttribute("aria-pressed")).toBe("true");
  expect(card.textContent).toContain("Added to Completed.");
  await click("Still going: Plan the launch");
  expect(box("Completed").value).toBe("Typed first");
  expect(box("Up next").value).toBe("- Write the guide\n- Plan the launch");
  await click("Still going: Plan the launch");
  await click("Drop: Waiting for keys");
  expect(box("Up next").value).toBe("- Write the guide");
  expect(box("Blockers").value).toBe("");
  expect(card.textContent).toContain("Left out.");
  expect(root.querySelector('[aria-live="polite"].sr-only')?.textContent).toBe("Left out.");
});

it("works with the task draft: choices are kept, nothing is doubled, and a line said twice is pointed out", async () => {
  state.tasks = [{ id: "1", title: "Plan the launch", columnId: "todo", column: "todo" }, { id: "2", title: "New task", columnId: "todo", column: "todo", due: "2026-12-18" }];
  await mount(App, ON);
  await click("Still going: Plan the launch");
  await click("Done: Write the guide");
  await click("Draft from my tasks");
  expect(box("Up next").value).toBe("- Plan the launch\n- New task");
  expect(box("Completed").value).toBe("- Write the guide");
  // The tasks did not say it a second time, so the choice moves the one line there is.
  await click("Done: Plan the launch");
  expect(box("Up next").value).toBe("- New task");
  await type("Up next", "- New task\n- Plan the launch");
  expect(root.textContent).toContain("Added to Completed. This line is also in Up next.");
});

it("offers the lines again when the draft is emptied by hand", async () => {
  await mount(App, ON);
  await click("Done: Plan the launch");
  await type("Completed", "");
  expect(button("Done: Plan the launch")?.getAttribute("aria-pressed")).toBe("false");
  await click("Done: Plan the launch");
  expect(box("Completed").value).toBe("- Plan the launch");
});

it("goes away after posting for the rest of that day", async () => {
  await mount(App, ON);
  await click("Still going: Plan the launch");
  await click("Post check-in");
  expect(root.textContent).toContain("Check-in posted.");
  expect(root.querySelector(".lab-card")).toBeNull();
  await send("portal.invalidate", {});
  expect(root.querySelector(".lab-card")).toBeNull();
  vi.setSystemTime(local(2026, 12, 17, 9));
  await send("visibility", true);
  expect(root.querySelector(".lab-card")?.textContent).toContain("From your last check-in, yesterday");
  expect(button("Done: Plan the launch")?.getAttribute("aria-pressed")).toBe("false");
  expect(button("Done: Write the guide")).toBeUndefined();
});

it("turned off mid-use it leaves at once and the draft stays; the keyboard reaches every choice", async () => {
  await mount(App, ON);
  const choice = must(button("Done: Plan the launch"), "choice");
  expect(choice.tagName).toBe("BUTTON");
  expect(choice.tabIndex).toBe(0);
  choice.focus();
  await click("Done: Plan the launch");
  expect(document.activeElement).toBe(button("Done: Plan the launch"));
  await send("settings", {});
  expect(root.querySelector(".lab-card")).toBeNull();
  expect(box("Completed").value).toBe("- Plan the launch");
  await send("settings", ON);
  await click("Done: Plan the launch");
  expect(box("Completed").value).toBe("- Plan the launch");
  expect(root.textContent).toContain("Already in Completed.");
});

it("folds a long list", async () => {
  saveLocal([post("last", MONDAY, body("", Array.from({ length: 7 }, (_, i) => `- Item ${i + 1}`).join("\n"), ""))]);
  await mount(App, ON);
  expect(button("Done: Item 4")).toBeUndefined();
  await click("Show 4 more");
  expect(button("Done: Item 7")).toBeDefined();
  expect(button("Show fewer")?.getAttribute("aria-expanded")).toBe("true");
});

it("is hidden with nothing to pick up", async () => {
  saveLocal([post("last", MONDAY, body("- All done", "", ""))]);
  await mount(App, ON);
  expect(root.querySelector(".lab-card")).toBeNull();
});

const theirs = post("b", NOW, body("", "- Their plan", ""), { id: "them", name: "Me" });
it("in a shared project shows only the signed-in person's own lines", async () => {
  Object.assign(state, { context: SHARED, updates: [theirs, post("a", MONDAY, previous, { id: "me1", name: "Me" })] });
  await mount(App, ON);
  expect(root.querySelector(".lab-card")?.textContent).toContain("Plan the launch");
  expect(root.querySelector(".lab-card")?.textContent).not.toContain("Their plan");
  await click("Still going: Plan the launch");
  await click("Post check-in");
  expect(root.querySelector(".lab-card")).toBeNull();
});
it.each([["the person cannot be read", new Error("offline"), true], ["they have not posted here", "me2", true], ["the newest update has no author id", "me1", false]] as const)("shows nothing in a shared project when %s", async (_why, me, known) => {
  Object.assign(state, { context: SHARED, me, updates: [post("a", MONDAY, previous, known ? { id: "me1", name: "Me" } : { name: "Me" })] });
  await mount(App, ON);
  expect(root.querySelector(".lab-card")).toBeNull();
  expect(root.querySelectorAll(".entry")).toHaveLength(1);
});

it("drops the choices of one workspace when another opens", async () => {
  await mount(App, ON);
  await click("Done: Plan the launch");
  Object.assign(state, { context: SHARED, updates: [post("a", MONDAY, previous, { id: "me1", name: "Me" })] });
  await send("context", SHARED);
  await settle();
  expect(box("Completed").value).toBe("");
  expect(button("Done: Plan the launch")?.getAttribute("aria-pressed")).toBe("false");
  state.context = LOCAL;
});
