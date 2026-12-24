// @vitest-environment happy-dom
// The window that brings in a file says what it found: in a line that was there before the words, which is what a screen reader hears.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, expect, it, vi } from "vitest";
import { ImportWindow } from "./importWindow";
import { BringPreview } from "./preview";

const root = document.createElement("div");
document.body.appendChild(root);
afterEach(() => { act(() => render(null, root)); vi.useRealTimers(); });
const later = () => act(async () => { await vi.advanceTimersByTimeAsync(200); });
const status = () => document.querySelector('.sr-only[role="status"]');

it("says what a chosen file would add, in a line that was there from the start", async () => {
  vi.useFakeTimers();
  const found = { message: "2 bills to add.", adds: 2, sample: [["Rent", "10"]], notes: ["One is here already."], leftOut: 1, leftRows: [], leftReasons: [] };
  act(() => render(<ImportWindow title="Bring in bills" sub="" label="Bills file" accept=".csv" first={{}} addLabel={(n) => `Add ${n}`} read={async () => "read"} look={async () => found} add={async () => {}} explain={String} onClose={() => {}} />, root));
  const line = status(), input = document.querySelector<HTMLInputElement>('input[type="file"]');
  expect(line?.textContent).toBe("");
  Object.defineProperty(input, "files", { value: [new File(["x"], "bills.csv")] });
  await act(async () => { input?.dispatchEvent(new Event("change", { bubbles: true })); });
  await later(); await later();
  expect([line?.isConnected, line?.textContent]).toEqual([true, "2 bills to add. One is here already. 1 left out."]);
});

it("a preview says its count after it is on the page", async () => {
  vi.useFakeTimers();
  act(() => render(<BringPreview message="43 cards to add." />, root));
  expect(status()?.textContent).toBe("");
  await later();
  expect(status()?.textContent).toBe("43 cards to add.");
});
