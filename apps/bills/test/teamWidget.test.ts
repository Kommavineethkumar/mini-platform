// The widget of someone with no bills of their own, in a team that shares subscriptions.
import { checkWidgetData } from "@mini/sdk";
import { expect, it } from "vitest";
import { upcomingWidget } from "../src/glances";
import type { Overview } from "../src/outlook";
import type { Entry, Sub } from "../src/teamSubs";

const TODAY = "2026-12-24";
const sub: Sub = { kind: "sub", name: "Font licence", amount: 9900, currency: "EUR", every: 1, unit: "year", start: "2027-01-03", owner: { id: "u1", name: "Asha" } };
const none = { bills: [], today: TODAY, toCome: [] } as unknown as Overview;
const copy = (me: string, entries: Entry[]) => ({ me, looks: false, name: "Studio", day: TODAY, entries });
const entry = (value: Entry["value"]): Entry => ({ id: "s:1", value, seq: 1, by: "u1", at: 1 });

it("says that none waits for them, not that there are no bills", () => {
  const theirs = upcomingWidget(none, () => "", copy("u2", [entry(sub)]));
  expect(checkWidgetData(theirs)).toBeNull();
  expect(theirs).toMatchObject({ kind: "empty", empty: { text: "None of the team's subscriptions wait for you." }, glance: { text: "No bills this week" } });
  for (const team of [null, copy("u2", []), copy("u2", [entry({ ...sub, over: "2026-12-01" })])]) expect(upcomingWidget(none, () => "", team).empty?.text).toContain("No bills yet");
});
