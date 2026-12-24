import { expect, it } from "vitest";
import { dayIn } from "./dayIn";

const now = new Date(2026, 11, 24, 23, 30).getTime();
it("finds the first day a line names, and only one that can be read one way", () => {
  for (const [text, day] of [
    ["Doors open 12 March 2027 at 7 pm", "2027-03-12"], ["On sale from Mar 3rd", "2027-03-03"], ["Moved to 2027-01-31, not 2027-01-01", "2027-01-31"], ["the 1st of April", "2027-04-01"], ["Sat, 26 Dec.", "2026-12-26"],
    ["24 December", "2026-12-24"], ["from Sept. 9, 2027 to Sept. 12, 2027", "2027-09-09"], ["May 5", "2027-05-05"],
    ["12/03/2027", undefined], ["31 February 2027", undefined], ["3 Jan 2020", undefined], ["4 March 2099", undefined], ["You may 5 times", undefined], ["Marching 12 abreast", undefined], ["₹3,900", undefined], ["10:15 Mar", undefined], ["", undefined],
  ] as const) expect([text, dayIn(text, now)]).toEqual([text, day]);
});
