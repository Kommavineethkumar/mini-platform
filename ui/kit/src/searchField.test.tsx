// @vitest-environment happy-dom
// The search box over a list: "/" goes to it, Escape empties it first, and a dialog in front keeps the keys.
import { render } from "preact";
import { useState } from "preact/hooks";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { SearchField } from "./searchField";

let root: HTMLElement;
const field = () => root.querySelector("input[type=search]") as HTMLInputElement;
const press = async (on: Element, key: string, more: KeyboardEventInit = {}) => {
  const e = new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true, ...more });
  await act(async () => { on.dispatchEvent(e); });
  return e;
};
function List({ hidden = false }: { hidden?: boolean }) {
  const [q, setQ] = useState("");
  return <main><button type="button">Before</button><input aria-label="Name" /><input type="checkbox" /><div hidden={hidden}><SearchField label="Search your things" placeholder="Search" value={q} onInput={setQ} /></div><p>{q}</p></main>;
}
const type = async (v: string) => { await act(async () => { field().value = v; field().dispatchEvent(new Event("input", { bubbles: true })); }); };
beforeEach(() => { root = document.createElement("div"); document.body.append(root); });
afterEach(() => { render(null, root); document.body.innerHTML = ""; });

it("/ goes to it from the page, and types a slash in a field", async () => {
  await act(async () => { render(<List />, root); });
  expect(field().getAttribute("aria-label")).toBe("Search your things");
  expect(field().getAttribute("aria-keyshortcuts")).toBe("/");
  expect((await press(root.querySelector('[aria-label="Name"]')!, "/")).defaultPrevented).toBe(false);
  expect((await press(document.body, "/", { ctrlKey: true })).defaultPrevented).toBe(false);
  expect(document.activeElement).not.toBe(field());
  expect((await press(root.querySelector("[type=checkbox]")!, "/")).defaultPrevented).toBe(true);
  expect(document.activeElement).toBe(field());
  expect((await press(field(), "/")).defaultPrevented).toBe(false);
});
it("shows its key while it is empty", async () => {
  await act(async () => { render(<List />, root); });
  expect(root.querySelector(".kbd")?.textContent).toBe("/");
  await type("oma");
  expect(root.querySelector(".kbd")).toBeNull();
});
it("Escape empties it, and only the next Escape goes on", async () => {
  await act(async () => { render(<List />, root); });
  const heard = vi.fn(); document.addEventListener("keydown", heard);
  await type("oma");
  await press(field(), "Escape");
  expect(root.querySelector("p")?.textContent).toBe("");
  expect(heard).not.toHaveBeenCalled();
  await press(field(), "Escape");
  expect(heard).toHaveBeenCalledOnce();
  document.removeEventListener("keydown", heard);
});
it("stays out of the way behind a dialog and where it is not shown", async () => {
  await act(async () => { render(<List />, root); });
  const dialog = document.createElement("div"); dialog.setAttribute("aria-modal", "true"); document.body.append(dialog);
  expect((await press(dialog, "/")).defaultPrevented).toBe(false);
  dialog.remove();
  await act(async () => { render(<List hidden />, root); });
  expect((await press(document.body, "/")).defaultPrevented).toBe(false);
});
