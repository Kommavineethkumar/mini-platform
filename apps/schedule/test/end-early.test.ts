// "End a little early": how much is taken off a new event's starting length, and what the form says about it.
import { expect, it } from "vitest";
import { cutOf, earlySaid, endAfter, endedEarly, lengthOf } from "../src/endEarly";
import { newDraft } from "../src/form";
import { labsOf } from "../src/labs";

const NOW = new Date(2024, 1, 7, 9, 5).getTime();
const at = (start: string, end: string) => ({ ...newDraft(NOW), start, end });

it.each([[15, 15], [29, 29], [30, 25], [45, 40], [60, 50], [90, 80], [120, 110]])("%i minutes become %i", (full, short) => expect(full - cutOf(full)).toBe(short));

it("brings only the end forward, across midnight too, and leaves a short event alone", () => {
  expect(endedEarly(newDraft(NOW))).toEqual({ draft: { ...newDraft(NOW), end: "10:20" }, early: { full: 60, cut: 10 } });
  expect(endedEarly(at("23:00", "00:00"))?.draft.end).toBe("23:50");
  expect(endedEarly(at("23:30", "00:30"))?.draft.end).toBe("00:20");
  expect(endedEarly(at("09:00", "09:15"))).toBeNull();
  expect(endedEarly(at("", "10:00"))).toBeNull();
  expect(lengthOf(at("22:00", "01:00"))).toBe(180);
  expect(endAfter("23:30", 60)).toBe("00:30");
});

it("says what it did, and offers the way back", () => {
  expect(earlySaid({ full: 60, cut: 10 }, true)).toEqual({ note: "Ends 10 minutes early, to leave a gap before the next.", press: "Use the full hour" });
  expect(earlySaid({ full: 30, cut: 5 }, true).press).toBe("Use the full 30 minutes");
  expect(earlySaid({ full: 90, cut: 10 }, false)).toEqual({ note: "Lasts the full 1 hr 30 min.", press: "End 10 minutes early" });
});

it("is off unless its setting is plainly on", () => {
  expect(labsOf({ labsEndEarly: true }).endEarly).toBe(true);
  expect(labsOf({ labsEndEarly: "yes" }).endEarly).toBe(false);
});
