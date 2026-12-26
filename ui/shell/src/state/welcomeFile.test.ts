// The page a new folder starts with (crates/mini-host/src/starter/welcome.md) says what to type. Each of those words has to work.
import { readFileSync } from "node:fs";
import { searchGoals } from "@mini/types";
import { expect, it } from "vitest";
import { BRING_PALETTE_COMMANDS } from "../frame/bringIn/commands";
import { calculate } from "./calc";

const page = readFileSync(new URL("../../../../crates/mini-host/src/starter/welcome.md", import.meta.url), "utf8");
const said = (from: string) => [...(page.split(from)[1]?.split("\n## ")[0] ?? "").matchAll(/`([^`]+)`/g)].map((m) => m[1] as string);

it("everything the welcome page says to type finds what it promises", () => {
  const typed = said("## Say what you want to do");
  const sums = typed.filter((t) => /\d/.test(t)), goals = typed.filter((t) => !/\d/.test(t));
  expect(goals.length).toBeGreaterThan(1);
  for (const g of goals) expect(searchGoals(g).length, g).toBeGreaterThan(0);
  expect(sums.map((s) => !!calculate(s))).toEqual([true, true]);
  expect(BRING_PALETTE_COMMANDS[0]?.title.toLowerCase()).toContain(said("## Bring in what you already have")[0]);
});
