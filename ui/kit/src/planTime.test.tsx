// @vitest-environment happy-dom
// What "Plan time" says to someone who cannot see the times come: each state of the looking is told by one line that is always there.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, expect, it } from "vitest";
import { TimesPanel } from "./index";

const root = document.createElement("div");
document.body.appendChild(root);
afterEach(() => { act(() => render(null, root)); });

const at = (hours: number) => { const d = new Date(Date.now() + hours * 3_600_000), two = (n: number) => String(n).padStart(2, "0"); return `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}T${two(d.getHours())}:${two(d.getMinutes())}`; };

it("tells that times were found, or that Schedule did not answer, in the line that said it was looking", async () => {
  const answers: ((out: unknown) => void)[] = [];
  const settle = (out: unknown) => act(async () => { answers.shift()?.(out); await Promise.resolve(); });
  act(() => render(<TimesPanel at={{ x: 0, y: 0 }} label="Plan time" length="30" onLength={() => {}} today="2026-12-01" onPick={() => {}} onForm={() => {}} onClose={() => {}}
    ask={() => new Promise((then) => { answers.push(then); })} />, root));
  const line = document.querySelector('.plan-times [role="status"]');
  expect(line?.textContent).toBe("Looking for open times on your Schedule…");
  await settle(null);
  expect([line?.isConnected, line?.textContent]).toEqual([true, "Schedule did not answer."]);
  await act(async () => { [...document.querySelectorAll<HTMLButtonElement>(".plan-times button")].find((b) => b.textContent === "Try again")?.click(); });
  await settle({ times: [{ start: at(2), end: at(3) }, { start: at(5), end: at(6) }] });
  expect([line?.isConnected, line?.textContent]).toEqual([true, "2 open times."]);
});
