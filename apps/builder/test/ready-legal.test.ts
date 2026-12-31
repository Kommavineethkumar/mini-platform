// @vitest-environment happy-dom
// Contract desk where somebody changes their mind: a contract cancelled early or not after all, and what the other company said later.
import { expect, it } from "vitest";
import legal from "../src/core/ready/pages/legal";
import { day } from "./readyDesk";
import { drawn, use } from "./readyHands";

const page = { ...legal, html: legal.html.replace("const PARTS =", "window.saved = (key) => load(key, null);\nconst PARTS =") };
const signed = { other: "Old Mill", who: "Tom Reed", signedOn: day(-100), goesOn: "Goes on until somebody cancels", notice: 30, plan: "Not decided" };

it("a contract can be cancelled long before the last day for it, and goes on after all when that changes", () => use(page, async (by) => {
  const id = by.kept.contracts?.add({ ...signed, contract: "Rent", ends: day(200) }).id as string;
  await drawn(); await by.open("contracts", id);
  await by.press("Cancel it");
  expect(by.text("#verdict")).toContain("Tell Old Mill by");
  await by.press("They were told");
  expect(by.text("#verdict")).toContain("We told them");
  await by.press("It goes on after all");
  expect(by.kept.contracts?.get(id)).toMatchObject({ told: "", plan: "Keep" });
  expect(by.text("#verdict")).toContain("We keep it");
}), 30_000);

it("they can agree after all, and an answer pressed by mistake is taken back without another draft", () => use(page, async (by) => {
  const contract = by.kept.contracts?.add({ contract: "Website", other: "Alpine", who: "Tom Reed" }).id as string;
  by.kept.drafts?.add({ contract, what: "First", side: "Ours", page: "https://example.com/a", state: "They want changes", said: "Cheaper" });
  await drawn(); await by.open("contracts", contract);
  await by.press("They agree after all");
  expect(by.text("#one-stage")).toContain("To check");
  await by.press("They do not agree yet");
  expect(by.text("#one-stage")).toContain("With them");
  expect(by.kept.drafts?.all().filter((d) => d.contract === contract)).toHaveLength(1);
}), 30_000);

it("reminds a month before a contract ends that does not go on by itself", () => use(page, async (by) => {
  by.kept.contracts?.add({ ...signed, contract: "Stall", goesOn: "Ends on its last day", ends: day(60) });
  await drawn();
  expect((by.win as unknown as { saved(k: string): unknown }).saved("reminders")).toEqual([{ at: +new Date(`${day(30)}T09:00`), text: "It ends in 30 days: Stall (Old Mill)" }]);
}), 30_000);

it("one that went on for years while nobody said so goes on to a day that is still to come", () => use(page, async (by) => {
  const id = by.kept.contracts?.add({ ...signed, contract: "Alarm", signedOn: day(-1500), ends: day(-1000) }).id as string;
  await drawn(); await by.open("contracts", id);
  await by.press("It went on");
  await by.fill({});
  const ends = String(by.kept.contracts?.get(id)?.ends);
  expect(ends >= day(0) && ends <= day(366)).toBe(true);
}), 30_000);
