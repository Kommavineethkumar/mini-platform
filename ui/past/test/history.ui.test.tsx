// @vitest-environment happy-dom
// The history of one item with the keyboard: the question before the earlier versions go, and what bringing one back says.
import { afterEach, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";

vi.mock("@mini/sdk", () => ({ mini: { on: () => () => {}, call: vi.fn() } }));
const { HistoryDialog } = await import("../src/History");

const root = document.createElement("div");
document.body.append(root);
afterEach(() => { act(() => render(null, root)); vi.restoreAllMocks(); });
const settle = () => act(async () => { await new Promise((r) => setTimeout(r, 130)); });
const button = (words: string) => [...document.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent?.trim() === words) as HTMLButtonElement;
const at = () => document.activeElement?.textContent?.trim();
const version = (id: string, now = false) => ({ id, at: Date.now() - 60_000, who: { kind: "you" }, how: "save", changes: [], now });

async function open() {
  vi.spyOn(HTMLElement.prototype, "getClientRects").mockReturnValue([{}] as unknown as DOMRectList);
  const call = vi.fn(async (action: string, input: { version?: string }) => {
    if (action.endsWith("restore.v1")) return { text: "Brought back", undo: { input: {} } };
    return input.version ? { look: { shows: [], differs: [{ label: "Name", from: "A", to: "B" }], lacks: [], seen: "s" } } : { item: { there: true, name: "Trip" }, versions: [version("v2", true), version("v1")] };
  });
  act(() => { render(<HistoryDialog ns="countdowns" item="i1" title="Trip" call={call as never} onClose={() => {}} />, root); });
  await settle();
}

it("Clear earlier versions puts the keyboard on Keep, and Keep puts it back", async () => {
  await open();
  const clear = button("Clear earlier versions");
  act(() => clear.focus());
  act(() => clear.click());
  await settle();
  expect(at()).toBe("Keep");
  // The question is read by itself, not with the names of its buttons.
  expect(document.querySelector('.hist-sure [role="alert"]')?.textContent).toBe("Nobody can bring them back then.");
  act(() => button("Keep").click());
  await settle();
  expect(at()).toBe("Clear earlier versions");
});

it("says what was brought back in a place that was there before", async () => {
  await open();
  const said = document.querySelector('.hist [role="status"]');
  expect(said?.textContent).toBe("");
  act(() => ([...document.querySelectorAll<HTMLElement>(".hist-row")][1] as HTMLElement).click());
  await settle();
  act(() => button("Bring this version back").click());
  await settle();
  expect(said?.isConnected).toBe(true);
  expect(said?.textContent).toContain("Brought back.");
});
