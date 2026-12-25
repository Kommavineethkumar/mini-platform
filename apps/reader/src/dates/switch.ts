// "Keep a PDF's dates" (Labs, `labsKeepDates`; README.md, "Labs tools"): the small part every Reader loads. What the App is given
// by the rest (KeptDates.tsx), which is fetched only with the switch on. The switch itself is one of labs/settings.ts.
import type { ComponentChildren } from "preact";
import type { Fact, Place } from "../labs/facts";
import type { Rings } from "../passon/switch";

export interface DatesApi {
  /** What the page draws a ring round. */
  rings: Rings;
  /** What stands before and under a row of the list of dates or duties. `go` brings a place into view, as a press on the row does. */
  row(f: Fact, go: (p: Place) => void): { before?: ComponentChildren; after?: ComponentChildren };
  /** One line over the list of dates while none is kept. */
  hint(dates: readonly Fact[]): ComponentChildren;
  /** Rows for the dates kept from this PDF that are not found in it any more. */
  gone(dates: readonly Fact[]): ComponentChildren;
  /** The start screen's one line; null with nothing in the week ahead. */
  coming: ComponentChildren;
}

export const DATES_OFF = "This date was kept with “Keep a PDF’s dates”, which is off. Turn it on in Settings › Advanced › Labs to go to it.";
