// @vitest-environment happy-dom
// The country is found from the command bar by the words people use for it, and opens its own row in Settings.
import { expect, it, vi } from "vitest";
import { openSetting } from "./layoutEdit/point";
import { REGION_CHOOSE } from "./regionCommands";
import { paletteCommands, runCommand } from "./commands";

vi.mock("./layoutEdit/point", async (real) => ({ ...(await real<object>()), openSetting: vi.fn() }));

it("opens the country's row, found by country, currency or date format", () => {
  expect(paletteCommands().find((c) => c.name === REGION_CHOOSE)?.keywords).toEqual(expect.arrayContaining(["country", "currency", "date format", "week starts on"]));
  expect(runCommand(REGION_CHOOSE)).toBe(true);
  expect(vi.mocked(openSetting)).toHaveBeenCalledWith({ section: "general", row: "region" });
});
