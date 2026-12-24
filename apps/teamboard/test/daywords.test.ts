import { expect, it } from "vitest";
import { readDue } from "../src/dayWords";

const now = new Date(2026, 11, 24, 10, 30).getTime(); // a Thursday
const read = (s: string) => { const r = readDue(s, now, "dmy"); return r && [r.title, r.due]; };

it("reads the day a new task's words end with, begin with or name with by", () => {
  expect(read("Call the dentist tomorrow")).toEqual(["Call the dentist", "2026-12-25"]);
  expect(read(" Send the deck by friday ")).toEqual(["Send the deck", "2026-12-25"]);
  expect(read("Renew the domain 3 Jan")).toEqual(["Renew the domain", "2027-01-03"]);
  expect(read("Pay rent today")).toEqual(["Pay rent", "2026-12-24"]);
});

it("leaves alone what names no day, one gone by, or a day the task is about", () => {
  for (const s of ["", "Call the dentist", "tomorrow", "Water the plants every Monday", "Ask Sam about tomorrow", "Report 2025-01-02", "Read about the sun", "Watch Good Friday"]) expect(read(s), s).toBeNull();
});
