// @vitest-environment happy-dom
import { expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import type { BriefEdit } from "../src/BriefPanel";
import { useBrief, type Brief } from "../src/ui/Brief";

it("a section of the brief that is changed and not saved is told to Mini, also while the brief is closed", async () => {
  const told: boolean[] = [];
  vi.spyOn(window, "parent", "get").mockReturnValue({ postMessage: (m: { type?: string; on?: boolean }) => { if (m?.type === "unsaved") told.push(!!m.on); } } as never);
  let brief!: Brief;
  const Host = () => { brief = useBrief(undefined as never, null); return null; };
  const root = document.createElement("div");
  await act(async () => { render(<Host />, root); });
  const base = { heading: "Goal", body: "Ship" } as BriefEdit["base"], start = { id: "s1", base, heading: "Goal", body: "Ship" } as BriefEdit, next = { ...start, body: "Ship it in May" };
  await act(async () => { brief.rememberBriefEdit(start, start); });
  expect(told).toEqual([]);
  await act(async () => { brief.rememberBriefEdit(start, next); brief.closeBrief(); });
  expect(told).toEqual([true]);
  await act(async () => { brief.rememberBriefEdit(next, null); });
  expect(told).toEqual([true, false]);
  render(null, root);
  vi.restoreAllMocks();
});
