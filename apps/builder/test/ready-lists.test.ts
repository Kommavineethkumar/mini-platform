// @vitest-environment happy-dom
// What all ready-made list apps have in common (core/ready/app.txt), by what a person presses and reads.
import { expect, it } from "vitest";
import { desk } from "./readyDesk";

const drawn = () => new Promise((r) => setTimeout(r, 30));

it("Board: Undo of a move leaves what somebody changed since", { timeout: 30_000 }, () => desk("jobsearch", async (by) => {
  const { id } = by.kept.applications.add({ job: "Baker", company: "Cedar Bakery" });
  const now = () => [by.kept.applications.get(id)?.stage, Boolean(by.kept.applications.get(id)?.appliedOn)];
  await drawn();
  await by.pick("Move Baker to", "Applied");
  by.kept.applications.update(id, { stage: "Offer" });
  await drawn();
  await by.press("Undo");
  expect(now()).toEqual(["Offer", true]);
  expect(by.text("[data-mini-toast]")).toBe("What somebody changed since stays");
}));

it("Board: several steps with the keys are taken back together, with the day that Mini filled in", { timeout: 30_000 }, () => desk("jobsearch", async (by) => {
  const { id } = by.kept.applications.add({ job: "Baker", company: "Cedar Bakery" });
  const now = () => [by.kept.applications.get(id)?.stage, Boolean(by.kept.applications.get(id)?.appliedOn)];
  await drawn();
  for (const _ of [1, 2]) {
    const card = by.win.document.querySelector(".mk-card .mk-open");
    (card as unknown as HTMLElement).focus();
    card?.dispatchEvent(new by.win.KeyboardEvent("keydown", { key: "]", bubbles: true, cancelable: true }));
    await drawn();
  }
  expect(now()).toEqual(["Interview", true]);
  await by.press("Undo");
  expect(now()).toEqual(["Interested", false]);
}));
