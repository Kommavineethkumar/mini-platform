// @vitest-environment happy-dom
// The Delete key on a chat in the list asks first, says how long it can be undone, and offers Archive, which always can.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { Chat } from "../src/ui/Chat";
import { button, chat, chatView, labelled, must, said } from "./chatView";

let root: HTMLElement;
let end: () => void = () => undefined;
beforeEach(() => { root = document.createElement("div"); document.body.append(root); });
afterEach(async () => { await act(() => render(null, root)); root.remove(); end(); });

const list = () => labelled("Chats", root);
const row = (title: string) => must([...list().querySelectorAll<HTMLElement>(".conv-open")].find((b) => b.textContent?.includes(title)), title);
const start = async () => {
  const v = await chatView();
  end = () => v.c.dispose();
  await v.seed(chat([said("m1", "one")], { id: "conv_1", title: "Trip to the coast", updatedAt: 9 }));
  await v.seed(chat([said("m2", "two")], { id: "conv_2", title: "Invoices", updatedAt: 8 }));
  await act(() => render(<Chat c={v.c} />, root));
  return v;
};
const press = async (title: string, init: KeyboardEventInit) => { row(title).focus(); await act(async () => { row(title).dispatchEvent(new KeyboardEvent("keydown", { bubbles: true, cancelable: true, ...init })); }); };
const asked = () => document.querySelector('[role="alertdialog"]');

it("asks on Delete or Backspace, starts away from the delete button, and Archive instead can be undone", async () => {
  const v = await start();
  await press("Invoices", { key: "Delete", repeat: true });
  await press("Invoices", { key: "Backspace", metaKey: true });
  expect(asked()).toBeNull();
  await press("Invoices", { key: "Backspace" });
  const dialog = must(asked(), "question");
  expect(dialog.textContent).toContain("You have 20 seconds to undo. Then it is gone for good. Archive it instead");
  expect(document.activeElement?.textContent).toBe("Archive instead");
  await act(async () => { button("Archive instead", dialog).click(); });
  await vi.waitFor(() => expect(list().textContent).toContain("Archived “Invoices”"));
  expect(v.c.state.convs.map((x) => [x.id, !!x.archived])).toEqual([["conv_1", false], ["conv_2", true]]);
  await act(async () => { labelled("Undo archiving Invoices", list()).click(); });
  await vi.waitFor(() => expect(row("Invoices")).toBeTruthy());
});

it("deletes only when the question is answered", async () => {
  const v = await start();
  await press("Trip to the coast", { key: "Delete" });
  const del = button("Delete chat", must(asked(), "question")) as HTMLButtonElement;
  await vi.waitFor(() => expect(del.disabled).toBe(false));
  expect(v.c.state.convs).toHaveLength(2);
  await act(async () => { del.click(); });
  await vi.waitFor(() => expect(v.c.state.convs.map((x) => x.id)).toEqual(["conv_2"]));
});
