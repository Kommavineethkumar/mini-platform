// A list an app or an agent shows in the launcher (CONTRACT § 3.17): the cases the host runs too (contract/launcherList.cases.json,
// crates/mini-host/src/launcher_list.rs), and the size that is too long to write out there.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { launcherListProblem, readLauncherList } from "@mini/types";

const { cases } = JSON.parse(readFileSync(new URL("../contract/launcherList.cases.json", import.meta.url), "utf8")) as { cases: { name: string; problem: string | null; list: unknown; read?: unknown }[] };

describe("a list shown in the launcher", () => {
  it.each(cases)("that $name", ({ list, problem, read }) => {
    expect(launcherListProblem(list)).toBe(problem);
    expect(readLauncherList(list)).toEqual(problem ? null : read ?? list);
  });
  it("is at most 128 KB in all", () => {
    const items = Array.from({ length: 10 }, () => ({ title: "A", command: { do: "copy", text: "x".repeat(20_000) } }));
    expect(launcherListProblem({ title: "A", items: items.slice(0, 6) })).toBeNull();
    expect(launcherListProblem({ title: "A", items })).toBe("a list may be at most 128 KB");
  });
});
