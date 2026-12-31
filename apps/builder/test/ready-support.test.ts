// @vitest-environment happy-dom
// Support: a request that was finished and is opened again.
import { expect, it } from "vitest";
import support from "../src/core/ready/pages/support";
import { day } from "./readyDesk";
import { drawn, use } from "./readyHands";

it("a request that is opened again waits from then on, not since they first asked", () => use(support, async (by) => {
  const id = by.kept.requests?.add({ title: "Sync", from: "Jo Hill", came: `${day(-20)}T09:00`, state: "Done", ended: `${day(-18)}T09:00`, who: "Tom Reed" }).id as string;
  by.kept.messages?.add({ request: id, at: `${day(-19)}T09:00`, side: "Us", text: "Try it again", who: "Tom Reed" });
  await drawn(); await by.open("requests", id);
  await by.press("Open it again");
  expect(by.text("#one-line")).toContain("To answer");
  expect(by.text("#one-line")).not.toContain("days");
  // What they write later counts as before.
  by.kept.requests?.update(id, { ended: `${day(-9)}T09:00` });
  // Five whole days before this very minute: a wait is rounded to the nearest day, so a fixed hour reads "6 days" in the evening.
  const now = new Date(), clock = [now.getHours(), now.getMinutes()].map((n) => String(n).padStart(2, "0")).join(":");
  by.kept.messages?.add({ request: id, at: `${day(-5)}T${clock}`, side: "Them", text: "Still broken" });
  await drawn();
  expect(by.text("#one-line")).toContain("Waits for 5 days");
}), 30_000);
