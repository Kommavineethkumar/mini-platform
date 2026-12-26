import { expect, it } from "vitest";
import { sentLine } from "../src/sent";

const line = (text: unknown, title = "Course guide") => sentLine({ intent: "share.text", data: { text, title } }, "2027-01-11");

it("finds the first day still to come, and what the words say of it", () => {
  expect(line("Published 3 May 2019. Applications close on 1 February.")).toBe("Applications close 1 February 2027");
  expect(line("- [ ] Hand in the **essay** by 5 Feb")).toBe("Hand in the essay 5 February 2027");
  expect(line("final exam for this course is on 12 March 2027")).toBe("Final exam for this course 12 March 2027");
  expect(line("Mum's birthday 4 June every year")).toBe("Mum's birthday 4 June 2027 every year");
});
it("names a day that has no words of its own after the title", () => {
  expect(line("Friday, March 12, 2027, 9:00 AM to 11:00 AM\nRoom 4", "Psychology exam")).toBe("Psychology exam 12 March 2027 9 am");
  expect(line("When: Fri, Mar 12, 9:00 – 10:00 AM", "Psychology exam")).toBe("Psychology exam 12 March 2027 9 am");
});
it("opens the form with the name alone where no day is named, and is not asked about anything else", () => {
  expect(line("The mitochondrion makes energy.", "Biology")).toBe("Biology");
  expect(line(`${"long ".repeat(60)} 5 March`)?.length).toBeLessThan(100);
  for (const p of [null, {}, { countdown: "x" }, { intent: "share.text", data: {} }, { intent: "share.url", data: { text: "Exam 5 March" } }]) expect(sentLine(p, "2027-01-11")).toBeNull();
});
