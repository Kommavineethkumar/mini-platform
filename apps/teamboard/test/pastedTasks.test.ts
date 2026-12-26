import { expect, it } from "vitest";
import { pastedTasks } from "../src/pastedTasks";

const none = () => null;

it("makes a task of every line, without its bullets, numbers and boxes", () => {
  expect(pastedTasks("- Call the printer\r\n2. Book a room\n\n[ ] Send the list", none)).toEqual({ tasks: [{ title: "Call the printer" }, { title: "Book a room" }, { title: "Send the list" }], over: 0, done: 0 });
});

it("leaves one line to the box", () => {
  expect(pastedTasks("Call the printer\n", none)).toBeNull();
  expect(pastedTasks("\n\n", none)).toBeNull();
});

it("reads the day in a line as it is read when typed", () => {
  expect(pastedTasks("Call tomorrow\nBook", (l) => (l === "Call tomorrow" ? { title: "Call", due: "2026-12-27" } : null))?.tasks).toEqual([{ title: "Call", due: "2026-12-27" }, { title: "Book" }]);
});

it("leaves out what was ticked off, unless that is all there is", () => {
  expect(pastedTasks("[x] Old\n[ ] New\nNext", none)).toEqual({ tasks: [{ title: "New" }, { title: "Next" }], over: 0, done: 1 });
  expect(pastedTasks("[x] Old\n[x] Older", none)?.tasks).toHaveLength(2);
});

it("takes 50 at once, and keeps a line that is too long whole in the notes", () => {
  expect(pastedTasks(Array.from({ length: 53 }, (_, i) => `Task ${i}`).join("\n"), none)).toMatchObject({ over: 3 });
  const long = "word ".repeat(60).trim(), first = pastedTasks(`${long}\nShort`, none)?.tasks[0];
  expect(first?.title.length).toBeLessThanOrEqual(200);
  expect(first?.notes).toBe(long);
});
