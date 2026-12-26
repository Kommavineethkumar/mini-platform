// @vitest-environment happy-dom
// Archiving a chat from the chat list says so where its row went away, and Undo puts it back as it was.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { Chat } from "../src/ui/Chat";
import { button, chat, chatView, labelled, must, said } from "./chatView";

let root: HTMLElement;
let end: () => void = () => undefined;
beforeEach(() => { root = document.createElement("div"); document.body.append(root); });
afterEach(async () => { await act(() => render(null, root)); root.remove(); end(); vi.useRealTimers(); });

const list = () => labelled("Chats", root);
const rows = () => [...list().querySelectorAll(".conv-open .t")].map((t) => t.textContent);
const note = () => must(list().querySelector(".ag-archived-note"), "note").textContent;
const kept = (v: Awaited<ReturnType<typeof chatView>>, id: string) => { const x = must(v.c.state.convs.find((y) => y.id === id), id); return [!!x.archived, !!x.pinned]; };
const start = async () => {
  const v = await chatView();
  end = () => v.c.dispose();
  await v.seed(chat([said("m1", "one")], { id: "conv_1", title: "Trip to the coast", updatedAt: 9, pinned: true }));
  await v.seed(chat([said("m2", "two")], { id: "conv_2", title: "Invoices", updatedAt: 8 }));
  await act(() => render(<Chat c={v.c} />, root));
  return v;
};
const archive = async (title: string) => {
  await act(() => labelled(`Actions for chat ${title}`, list()).click());
  await act(async () => { button("Archive", labelled(`Actions for ${title}`)).click(); });
  await vi.waitFor(() => expect(rows()).not.toContain(title));
};

it("names the archived chat, and Undo brings it back pinned with the keyboard on it", async () => {
  const v = await start();
  expect(note()).toBe("");
  await archive("Trip to the coast");
  expect(note()).toContain("Archived “Trip to the coast”");
  expect(kept(v, "conv_1")).toEqual([true, false]);

  const undo = labelled<HTMLButtonElement>("Undo archiving Trip to the coast", list());
  await act(async () => { undo.focus(); undo.click(); });
  await vi.waitFor(() => expect(note()).toBe(""));
  expect(rows()).toEqual(["Trip to the coast", "Invoices"]);
  expect(kept(v, "conv_1")).toEqual([false, true]);
  expect(document.activeElement?.textContent).toContain("Trip to the coast");
});

it("goes away by itself, but not from under the keyboard, and when the chat comes back another way", async () => {
  const v = await start();
  vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
  await archive("Invoices");
  // Its ten seconds are set after the note is drawn, on the next frame: they have to run before the clock here is moved.
  await vi.waitFor(() => expect(vi.getTimerCount()).toBeGreaterThan(0));
  labelled("Undo archiving Invoices", list()).focus();
  await act(() => { vi.advanceTimersByTime(30_000); });
  expect(note()).toContain("Archived “Invoices”");
  await act(async () => { labelled("Search chats", list()).focus(); });
  // The ten seconds start again when the list is read again, so a busy computer needs a second round.
  await act(() => { vi.advanceTimersByTime(20_000); });
  expect(note()).toBe("");

  await archive("Trip to the coast");
  await act(async () => { await v.c.archive("conv_1", false); });
  expect(note()).toBe("");
});
