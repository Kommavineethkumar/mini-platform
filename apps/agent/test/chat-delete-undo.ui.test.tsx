// @vitest-environment happy-dom
// After Delete, a line under the chat list says which chat went and offers Undo; closing the line deletes it now.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { Chat } from "../src/ui/Chat";
import { DeleteConfirm } from "../src/ui/DeleteConfirm";
import { button, chat, chatView, labelled, must, said } from "./chatView";

let root: HTMLElement;
let end: () => void = () => undefined;
beforeEach(() => { root = document.createElement("div"); document.body.append(root); });
afterEach(async () => { await act(() => render(null, root)); root.remove(); end(); });

const list = () => labelled("Chats", root);
const rows = () => [...list().querySelectorAll(".conv-open .t")].map((t) => t.textContent);
const start = async () => {
  const v = await chatView();
  end = () => void v.c.dispose();
  await v.seed(chat([said("m1", "one")], { id: "conv_1", title: "Trip to the coast", updatedAt: 9, pinned: true }));
  await v.seed(chat([said("m2", "two")], { id: "conv_2", title: "Invoices", updatedAt: 8 }));
  await act(() => render(<Chat c={v.c} />, root));
  return v;
};
const del = async (title: string) => {
  await act(() => labelled(`Actions for chat ${title}`, list()).click());
  await act(async () => { button("Delete…", labelled(`Actions for ${title}`)).click(); });
  const dialog = must(document.querySelector('[role="alertdialog"]'), "question");
  const go = button("Delete chat", dialog) as HTMLButtonElement;
  await vi.waitFor(() => expect(go.disabled).toBe(false));
  await act(async () => { go.click(); });
  await vi.waitFor(() => expect(list().textContent).toContain(`Deleted “${title}”`));
};

it("Undo puts the chat back where it was, pinned, with the keyboard on it", async () => {
  await start();
  await del("Trip to the coast");
  expect(rows()).toEqual(["Invoices"]);
  const undo = labelled<HTMLButtonElement>("Undo deleting Trip to the coast", list());
  await act(async () => { undo.focus(); undo.click(); });
  await vi.waitFor(() => expect(list().textContent).not.toContain("Deleted “"));
  expect(rows()).toEqual(["Trip to the coast", "Invoices"]);
  expect(document.activeElement?.textContent).toContain("Trip to the coast");
});

it("closing the line deletes the chat now, and each deleted chat has its own line", async () => {
  const v = await start();
  await del("Trip to the coast");
  await del("Invoices");
  expect(list().querySelectorAll('[aria-label^="Undo deleting"]')).toHaveLength(2);
  await act(async () => { labelled("Delete Invoices for good now", list()).click(); });
  await vi.waitFor(() => expect([...v.data.keys()].filter((k) => k.includes("conv_2"))).toEqual([]));
  expect([...v.data.keys()].filter((k) => k.includes("conv_1")).length).toBeGreaterThan(0);
  expect(list().textContent).toContain("Deleted “Trip to the coast”");
});

it("the question says how long, that ticked things go then, and that a bot can't come back", async () => {
  const v = await start();
  v.c.deletePreview = async () => ({ learned: [], removable: [{ title: "Plan", app: "notes" }], kept: [] });
  const cv = must(v.c.state.convs[0], "chat");
  await act(async () => { render(<DeleteConfirm c={v.c} cv={cv} running onClose={() => undefined} />, root); });
  expect(root.textContent).toContain("Undo does not start it again. You have 20 seconds to undo. Then it is gone for good.");
  expect(root.textContent).not.toContain("What you tick");
  const files = await vi.waitFor(() => must(root.querySelector<HTMLInputElement>('input[type="checkbox"]'), "files"));
  await act(async () => { files.click(); });
  expect(root.textContent).toContain("What you tick goes when the 20 seconds are over, and can't come back after that.");
  await act(async () => { render(<DeleteConfirm c={v.c} cv={{ ...cv, id: "b", bot: true }} running={false} onClose={() => undefined} />, root); });
  expect(root.textContent).toContain("You cannot undo this.");
  expect(root.textContent).not.toContain("20 seconds");
});
