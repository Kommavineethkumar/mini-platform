// @vitest-environment happy-dom
// The field over a long Trash keeps the keyboard, so what it finds is told in a region that was there before the first letter.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, expect, it, vi } from "vitest";

vi.mock("@mini/sdk", () => ({ mini: { context: { workspace: "w" }, on: () => () => {}, ui: { toast: vi.fn(), toastError: vi.fn() } } }));
vi.mock("../src/api", () => ({
  explain: String, api: { trash: vi.fn() },
}));
import { api } from "../src/api";
import { TrashSheet } from "../src/TrashSheet";

const root = document.body.appendChild(document.createElement("div"));
afterEach(() => act(() => render(null, root)));

it("tells how many items a search in Trash finds, and that it finds none", async () => {
  const items = Array.from({ length: 10 }, (_, i) => ({ id: `t${i}`, name: `plan ${i}.txt`, from: `work/plan ${i}.txt`, kind: "file", size: 3, trashedAt: 1 }));
  vi.mocked(api.trash).mockResolvedValue({ items } as never);
  await act(async () => { render(<TrashSheet onClose={() => {}} onRestored={() => {}} />, root); });
  await act(async () => { await new Promise((r) => setTimeout(r, 0)); });
  const list = document.querySelector('[aria-label="Items in Trash"]'), field = list?.querySelector("input"), told = list?.querySelector('.sr-only[role="status"]');
  if (!field) throw new Error("no field");
  const type = (v: string) => act(async () => { field.value = v; field.dispatchEvent(new Event("input", { bubbles: true })); });
  expect(told?.textContent).toBe("");
  await type("plan 7"); expect(told?.textContent).toBe("1 item found");
  await type("boats"); expect(told?.textContent).toBe("Nothing in Trash matches “boats”.");
});
