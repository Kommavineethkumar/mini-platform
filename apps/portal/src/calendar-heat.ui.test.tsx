// @vitest-environment happy-dom
// The days in one row belong to one week, from the day this person's weeks begin on.
import { homeOf } from "@mini/types/region";
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, expect, it } from "vitest";
import { CalendarHeat } from "./sections/Overview";

const at = globalThis as { miniHome?: unknown }, was = at.miniHome, root = document.createElement("div");
afterEach(() => { at.miniHome = was; act(() => render(null, root)); });
it.each([["US", "Sun", 1], ["GB", "Mon", 0]] as const)("in %s it begins on %s", (country, first, blanks) => {
  at.miniHome = homeOf({ country });
  // Eleven days up to Thursday 24 December 2026: the oldest is a Monday.
  act(() => render(<CalendarHeat days={Array(11).fill(1)} now={+new Date(2026, 11, 24, 12)} />, root));
  const [head, row] = [...root.querySelectorAll<HTMLElement>("[role=img] > div")];
  expect(head?.firstElementChild?.textContent).toBe(first);
  expect([...row?.children ?? []].filter((c) => !c.hasAttribute("title"))).toHaveLength(blanks);
});
