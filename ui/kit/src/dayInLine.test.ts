// The day a widget's box reads out of a typed line (quickAdd.ts `dayInLine`).
import { describe, expect, it } from "vitest";
import { dayInLine } from "./quickAdd";

const now = new Date(2026, 11, 24, 10, 30).getTime(); // a Thursday
const read = (s: string, order: "dmy" | "mdy" = "dmy") => {
  const d = dayInLine(s, { now, order });
  if (!d) return null;
  const at = new Date(d.day);
  return [d.title, `${at.getFullYear()}-${at.getMonth() + 1}-${at.getDate()}`];
};

describe("dayInLine", () => {
  it("takes the day a line ends with, begins with or is due by, and keeps the rest as it was typed", () => {
    expect(read("Pay rent tomorrow")).toEqual(["Pay rent", "2026-12-25"]);
    expect(read("Send the invoice fri")).toEqual(["Send the invoice", "2026-12-25"]);
    expect(read("Call Priya 28 Dec")).toEqual(["Call Priya", "2026-12-28"]);
    expect(read("call Priya on Dec 28th.")).toEqual(["call Priya", "2026-12-28"]);
    expect(read("reply to Sam by monday with the numbers")).toEqual(["reply to Sam with the numbers", "2026-12-28"]);
    expect(read("Tomorrow call Ana")).toEqual(["call Ana", "2026-12-25"]);
    expect(read("Friday: book the room")).toEqual(["book the room", "2026-12-25"]);
    expect(read("Water the plants in 3 days")).toEqual(["Water the plants", "2026-12-27"]);
    expect(read("Renew the pass 3 Dec")).toEqual(["Renew the pass", "2027-12-3"]);
    expect(read("Pay tax 4/1")).toEqual(["Pay tax", "2027-1-4"]);
    expect(read("Pay tax 4/1", "mdy")).toEqual(["Pay tax", "2027-4-1"]);
  });

  it("keeps a time and a part of the day in the words, since a list keeps only the day", () => {
    expect(read("Call Ana tomorrow at 3pm")).toEqual(["Call Ana at 3pm", "2026-12-25"]);
    expect(read("Call Ana tonight")).toEqual(["Call Ana tonight", "2026-12-24"]);
    expect(read("Water the plants tomorrow morning")).toEqual(["Water the plants in the morning", "2026-12-25"]);
  });

  it("leaves a line alone when the day is what it is about, one of several, repeated or not certain", () => {
    for (const s of ["Ask Sam about tomorrow", "Move the meeting to friday", "Tue or wed", "Meet on tue or wed", "Friday drinks planning", "Buy Friday's paper",
      "Take the bins out every friday", "Finish before monday", "Buy sat nav", "Buy 1/2 cup of oats", "Tomorrow", "Look at 3 files", "Milk", "Notes from last friday"]) expect(read(s), s).toBeNull();
  });
});
