import { describe, it } from "vitest";
import { Evaluation } from "./fixture";
import { open, scenarios } from "./long-work";

// Fourteen long jobs that go wrong halfway (`long-work.ts`). One that Mini does not manage yet is listed in `open`.
describe("long work", () => {
  for (const s of scenarios) (open.has(s.name) ? it.fails : it)(s.name, () => s.run(new Evaluation()), 60_000);
});
