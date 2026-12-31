// @vitest-environment happy-dom
// Incidents that were over before somebody said so, and two that went on at the same time.
import { expect, it } from "vitest";
import incident from "../src/core/ready/pages/incident";
import { day } from "./readyDesk";
import { drawn, use } from "./readyHands";

const one = { level: "Slow or odd", start: `${day(-2)}T09:00`, state: "Looking into it" };

it("is over once somebody writes since when, and keeps that time", () => use(incident, async (by) => {
  const id = by.kept.incidents?.add({ ...one, title: "Slow tills" }).id as string;
  await drawn(); await by.open("incidents", id);
  await by.press("Change");
  await by.fill({ end: `${day(-2)}T11:00` });
  expect(by.kept.incidents?.get(id)).toMatchObject({ state: "Over", end: `${day(-2)}T11:00` });
  expect(by.text("#facts")).toContain("2 h");
  // Going on again, it has no end any more.
  await by.press("Looking into it");
  expect(by.kept.incidents?.get(id)).toMatchObject({ state: "Looking into it", end: null });
}), 30_000);

it("counts the days since the one that ended last, not the one that began last", () => use(incident, async (by) => {
  by.kept.incidents?.add({ ...one, title: "Long one", state: "Over", start: `${day(-9)}T09:00`, end: `${day(-1)}T00:00` });
  by.kept.incidents?.add({ ...one, title: "Short one", state: "Over", start: `${day(-6)}T09:00`, end: `${day(-6)}T10:00` });
  await drawn();
  expect(by.text("#calm-since")).toContain("Long one");
  await by.press("Past");
  expect(by.text("#sums")).toContain("1 daysince the last one");
}), 30_000);
