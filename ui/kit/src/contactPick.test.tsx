// @vitest-environment happy-dom
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { addName, CHOOSE_CONTACT, PickContact, setCanPickContact, watchContactPick } from "./contactPick";

let say: (cmd: { name: string; args?: unknown }) => void = () => {}, off = () => {}, root: HTMLElement;
const posted = vi.fn(), names: string[] = [];
const realParent = Object.getOwnPropertyDescriptor(window, "parent");
const button = () => root.querySelector<HTMLButtonElement>(`[aria-label="${CHOOSE_CONTACT}"]`);
const draw = () => act(() => render(<PickContact onPick={(n) => names.push(n)} />, root));
const lastId = () => (posted.mock.calls.at(-1)?.[0] as { id: string }).id;

beforeEach(() => {
  const fns = new Set<typeof say>();
  say = (cmd) => act(() => { for (const f of fns) f(cmd); }) as never;
  off = watchContactPick({ on: (_e, f) => { fns.add(f); return () => { fns.delete(f); }; } });
  Object.defineProperty(window, "parent", { configurable: true, value: { postMessage: posted } });
  root = document.body.appendChild(document.createElement("div"));
  posted.mockClear(); names.length = 0;
});
afterEach(() => { act(() => render(null, root)); root.remove(); off(); act(() => setCanPickContact(false)); if (realParent) Object.defineProperty(window, "parent", realParent); });

it("is there only while Mini offers it", () => {
  draw();
  expect(button()).toBeNull();
  say({ name: "contact.pick.may", args: { on: true } });
  expect(button()).not.toBeNull();
  say({ name: "contact.pick.may", args: {} });
  expect(button()).toBeNull();
});

it("asks with an id and a place only, and takes the one name that answers it, once", () => {
  say({ name: "contact.pick.may", args: { on: true } }); draw();
  act(() => button()?.click());
  expect(posted.mock.calls[0]).toEqual([{ mini: 1, type: "contact.pick", id: lastId(), at: { x: 0, y: 0 } }, "*"]);
  say({ name: "contact.picked", args: { id: "other", name: "Someone Else" } });
  say({ name: "contact.picked", args: { id: lastId(), name: "Rao,  Asha\n" } });
  say({ name: "contact.picked", args: { id: lastId(), name: "Twice" } });
  expect(names).toEqual(["Rao Asha"]);
});

it("hears nothing after it left the page, or for an ask that a later one replaced", () => {
  say({ name: "contact.pick.may", args: { on: true } }); draw();
  act(() => button()?.click()); const first = lastId();
  act(() => button()?.click()); const second = lastId();
  say({ name: "contact.picked", args: { id: first, name: "First" } });
  act(() => render(null, root));
  say({ name: "contact.picked", args: { id: second, name: "Second" } });
  expect(names).toEqual([]);
});

it("puts a name after the ones typed, once", () => {
  expect([addName("", "Asha Rao"), addName("Ben, ", "Asha Rao"), addName("Ben,Asha rao", "Asha Rao")]).toEqual(["Asha Rao", "Ben, Asha Rao", "Ben,Asha rao"]);
});
