// @vitest-environment happy-dom
// What all ready-made list apps have in common (core/ready/app.txt), by what a person presses and reads.
import { expect, it } from "vitest";
import { day, desk } from "./readyDesk";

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

it("Month: Undo goes back to the first day and its month, but leaves a day that somebody chose since", { timeout: 30_000 }, () => desk("content", async (by) => {
  const now = new Date(), end = new Date(now.getFullYear(), now.getMonth() + 1, 0).getDate() - now.getDate();
  const post = by.kept.posts.add({ title: "Letter", goesOut: day(end) }), on = () => by.kept.posts.get(post.id)?.goesOut;
  await drawn();
  const month = (n: number) => new Date(`${day(n)}T12:00`).toLocaleDateString(undefined, { month: "long", year: "numeric" }), heading = () => by.text(".mk-bar h2");
  const week = async () => {
    const item = by.win.document.querySelector(`.mk-item[data-k$=":${post.id}"]`);
    (item as unknown as HTMLElement).focus();
    item?.dispatchEvent(new by.win.KeyboardEvent("keydown", { key: "}", bubbles: true, cancelable: true }));
    await drawn();
  };
  await week();
  await week();
  expect([on(), heading()]).toEqual([day(end + 14), month(end + 14)]);
  await by.press("Undo");
  expect([on(), heading()]).toEqual([day(end), month(end)]);
  await week();
  by.kept.posts.update(post.id, { goesOut: day(end + 20) });
  await drawn();
  await by.press("Undo");
  expect(on()).toBe(day(end + 20));
  expect(by.text("[data-mini-toast]")).toBe("What somebody changed since stays");
}));
