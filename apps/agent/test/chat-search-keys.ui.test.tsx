// @vitest-environment happy-dom
// Chat search from the keyboard: Down goes into the chats, Up from the first one comes back, Enter opens the first match.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { Chat } from "../src/ui/Chat";
import { SHORTCUTS } from "../src/ui/CommandPalette";
import { chat, chatView, labelled, press, said, type } from "./chatView";

let root: HTMLElement;
let end: () => void = () => undefined;
beforeEach(() => { root = document.createElement("div"); document.body.append(root); });
afterEach(async () => { await act(() => render(null, root)); root.remove(); end(); });

const list = () => labelled("Chats", root);
const field = () => labelled<HTMLInputElement>("Search chats", list());
const at = () => document.activeElement?.querySelector(".t")?.textContent;
const start = async () => {
  const v = await chatView();
  end = () => v.c.dispose();
  for (const [i, title] of ["Trip to the coast", "Trip budget", "Invoices"].entries()) await v.seed(chat([said(`m${i}`, `words ${i}`)], { id: `conv_${i}`, title, updatedAt: 10 - i }));
  await act(() => render(<Chat c={v.c} />, root));
  return v;
};

it("moves between the search box and the chats with Down and Up", async () => {
  await start();
  await act(() => field().focus());
  // The ring is asked for: after a click in the box WebKit would draw none, and nobody would see where the keyboard is.
  const focus = vi.spyOn(HTMLElement.prototype, "focus");
  await press(field(), "ArrowDown");
  expect(at()).toBe("Trip to the coast");
  await press(document.activeElement as Element, "ArrowDown");
  expect(at()).toBe("Trip budget");
  expect(focus.mock.calls).toEqual([[{ focusVisible: true }], [{ focusVisible: true }]]);
  focus.mockRestore();
  await press(document.activeElement as Element, "ArrowUp");
  expect(at()).toBe("Trip to the coast");
  // The heading over the first chat folds its group; above it is the search box.
  await press(document.activeElement as Element, "ArrowUp");
  expect(document.activeElement?.getAttribute("aria-expanded")).toBe("true");
  await press(document.activeElement as Element, "ArrowUp");
  expect(document.activeElement).toBe(field());

  await type(field(), "budget");
  await vi.waitFor(() => expect(list().querySelectorAll("button.hit")).toHaveLength(1));
  await press(field(), "ArrowDown");
  expect(at()).toBe("Trip budget");
});

it("opens the first match with Enter, also when Enter comes before the matches", async () => {
  const v = await start();
  await act(() => field().focus());
  await type(field(), "invoices");
  await press(field(), "Enter");
  expect(v.c.state.conv).toBeUndefined();
  await vi.waitFor(() => expect(v.c.state.conv?.id).toBe("conv_2"));

  await type(field(), "budget");
  await vi.waitFor(() => expect(list().querySelectorAll("button.hit")).toHaveLength(1));
  await press(field(), "Enter");
  await vi.waitFor(() => expect(v.c.state.conv?.id).toBe("conv_1"));
});

it("opens nothing for an Enter that more typing replaced, or when nothing matches", async () => {
  const v = await start();
  const open = vi.spyOn(v.c, "open");
  await act(() => field().focus());
  await type(field(), "invoices");
  await press(field(), "Enter");
  await type(field(), "trip");
  await vi.waitFor(() => expect(list().querySelectorAll("button.hit")).toHaveLength(2));
  await type(field(), "no such words");
  await press(field(), "Enter");
  await vi.waitFor(() => expect(list().textContent).toContain("No chat matches"));
  expect(open).not.toHaveBeenCalled();
});

it("is told in the shortcuts sheet", () => {
  expect(SHORTCUTS.filter((x) => x.group === "Search chats").map((x) => x.keys)).toEqual(["enter", "down"]);
});
