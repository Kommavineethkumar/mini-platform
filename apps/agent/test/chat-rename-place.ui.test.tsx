// @vitest-environment happy-dom
// Rename a chat where it stands in the list: F2 on its row or a double-click, the whole name selected, focus back after.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { Chat } from "../src/ui/Chat";
import { button, chat, chatView, labelled, must, press, said } from "./chatView";

let root: HTMLElement;
let end: () => void = () => undefined;
beforeEach(() => { root = document.createElement("div"); document.body.append(root); });
afterEach(async () => { await act(() => render(null, root)); root.remove(); end(); });

const row = (title: string) => must([...root.querySelectorAll<HTMLButtonElement>(".conv-open")].find((b) => b.querySelector(".t")?.textContent === title), title);
const field = () => root.querySelector<HTMLInputElement>('input[aria-label="Chat name"]');
const start = async () => {
  const v = await chatView();
  end = () => v.c.dispose();
  for (const [i, title] of ["Trip", "Invoices"].entries()) await v.seed(chat([said(`m${i}`, `words ${i}`)], { id: `conv_${i}`, title, updatedAt: 10 - i }));
  await act(() => render(<Chat c={v.c} />, root));
  return v;
};

it("renames with F2, and the keyboard stays on the chat", async () => {
  const v = await start();
  await act(() => row("Invoices").focus());
  await press(row("Invoices"), "F2");
  const input = must(field(), "the name field");
  expect(document.activeElement).toBe(input);
  expect([input.selectionStart, input.selectionEnd]).toEqual([0, "Invoices".length]);
  input.value = "Invoices 2026";
  await act(async () => { must(input.form, "its form").requestSubmit(); });
  await vi.waitFor(() => expect(field()).toBeNull());
  expect(v.c.state.convs.find((x) => x.id === "conv_1")?.title).toBe("Invoices 2026");
  await vi.waitFor(() => expect(document.activeElement).toBe(row("Invoices 2026")));
});

it("renames with a double-click, and Escape leaves the name and goes back to the chat", async () => {
  const v = await start();
  await act(() => { row("Trip").dispatchEvent(new MouseEvent("dblclick", { bubbles: true })); });
  const input = must(field(), "the name field");
  input.value = "Other";
  await press(input, "Escape");
  expect(field()).toBeNull();
  expect(v.c.state.convs.map((x) => x.title)).toContain("Trip");
  await vi.waitFor(() => expect(document.activeElement).toBe(row("Trip")));
});

it("says how in the chat's menu", async () => {
  await start();
  await act(() => labelled("Actions for chat Trip", root).click());
  expect(button("Rename", labelled("Actions for Trip")).title).toContain("press F2");
});

it("brings a hidden list up when the command bar asks for the rename", async () => {
  const v = await start();
  await act(() => labelled("Hide chats", root).click());
  expect(root.querySelector(".conv-open")).toBeNull();
  await act(() => v.c.startRename("conv_0"));
  expect(document.activeElement).toBe(must(field(), "the name field"));
});
