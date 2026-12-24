import { describe, expect, it } from "vitest";
import { readDue } from "../src/dayWords";

const THU = "2026-12-24"; // a Thursday
const due = (title: string, today = THU) => { const r = readDue(title, today); return r && [r.title, r.due]; };

describe("the day at the end of a new task's title", () => {
  it.each([
    ["Call the dentist tomorrow", "Call the dentist", "2026-12-25"],
    ["Pay rent today", "Pay rent", "2026-12-24"],
    ["Send the deck by Friday", "Send the deck", "2026-12-25"],
    ["Send the deck, due fri.", "Send the deck", "2026-12-25"],
    ["Team lunch Thursday", "Team lunch", "2026-12-31"],
    ["Review the plan next friday", "Review the plan", "2027-01-01"],
    ["Water plants this sunday", "Water plants", "2026-12-27"],
    ["Order badges next week", "Order badges", "2026-12-28"],
    ["Follow up in 3 days", "Follow up", "2026-12-27"],
    ["Follow up in a week", "Follow up", "2026-12-31"],
    ["Renew the domain on 3 Jan", "Renew the domain", "2027-01-03"],
    ["Renew the domain December 30th", "Renew the domain", "2026-12-30"],
    ["Book flights 2027-02-01", "Book flights", "2027-02-01"],
  ])("%s", (typed, title, day) => { expect(due(typed)).toEqual([title, day]); });

  it.each([
    "tomorrow", "Friday", "Call the dentist", "Water the plants every Monday", "Slides for Friday", "Plan Good Friday", "Plan for tomorrow",
    "Ask what changed since Monday", "See where the cat sat", "Read the news about the sun", "Prepare tomorrow's meeting", "Report 2026-01-02",
    "Report 30 Feb", "Pick 31 June", "What happened on 2026-02-31", "Ask who will be in today or tomorrow",
  ])("leaves alone: %s", (typed) => { expect(due(typed)).toBeNull(); });

  it("goes over the end of a year and to the 29th of February only where there is one", () => {
    expect(due("Party Jan 1")).toEqual(["Party", "2027-01-01"]);
    expect(due("Leap Feb 29")).toBeNull();
    expect(due("Leap Feb 29", "2027-12-01")).toEqual(["Leap", "2028-02-29"]);
  });
});
