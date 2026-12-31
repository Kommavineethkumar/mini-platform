// @vitest-environment happy-dom
// Campaigns: what a campaign that is over still asks for.
import { expect, it } from "vitest";
import campaigns from "../src/core/ready/pages/campaigns";
import { day } from "./readyDesk";
import type { Kept } from "./readyHands";
import { use } from "./readyHands";

it("a campaign that is over reminds nobody of what never went out, and does again when it goes on", { timeout: 60_000 }, () => use(campaigns, async (by) => {
  const told = () => ((by.saved("reminders") ?? []) as { text: string }[]).map((x) => x.text);
  const c = (by.kept.campaigns as Kept).add({ campaign: "New year sale" });
  (by.kept.pieces as Kept).add({ piece: "Last call", campaign: c.id, channel: "Newsletter", day: day(3), who: "Tom Reed" });
  await by.open("campaigns", c.id);
  expect(told()).toEqual(["Goes out today: Last call (Newsletter)"]);
  await by.press("It is over: New year sale");
  expect(told()).toEqual([]);
  await by.press("Not over yet: New year sale");
  expect(told()).toHaveLength(1);
}));
