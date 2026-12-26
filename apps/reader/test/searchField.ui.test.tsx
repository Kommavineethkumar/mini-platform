// @vitest-environment happy-dom
// The search box over a list, in a dialog: Escape empties it before it closes the dialog, and its own button leaves the keyboard in it.
import { Dialog } from "@mini/kit";
import { render } from "preact";
import { useState } from "preact/hooks";
import { act } from "preact/test-utils";
import { afterEach, expect, it, vi } from "vitest";
import { SearchField } from "../src/SearchField";

const root = document.body.appendChild(document.createElement("div"));
afterEach(async () => { await act(async () => { render(null, root); }); });
const onClose = vi.fn();
function Picker() {
  const [query, setQuery] = useState("");
  return <Dialog title="Find it" onClose={onClose}><SearchField label="Search the PDFs" value={query} onInput={setQuery} /></Dialog>;
}
const field = () => document.querySelector<HTMLInputElement>('input[aria-label="Search the PDFs"]') as HTMLInputElement;
const clear = () => document.querySelector<HTMLButtonElement>('button[aria-label="Clear search"]');
const type = (text: string) => act(async () => { field().focus(); field().value = text; field().dispatchEvent(new Event("input", { bubbles: true })); });
const pressEscape = () => act(async () => { field().dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })); });

it("is emptied by Escape and by its button, and only an empty one lets Escape close the dialog", async () => {
  await act(async () => { render(<Picker />, root); });
  expect(clear()).toBeNull();
  await type("march");
  await pressEscape();
  expect([field().value, onClose.mock.calls.length]).toEqual(["", 0]);
  await type("march");
  await act(async () => { clear()?.focus(); clear()?.click(); });
  expect([field().value, document.activeElement, clear()]).toEqual(["", field(), null]);
  await pressEscape();
  expect(onClose).toHaveBeenCalledTimes(1);
});
