// @vitest-environment happy-dom
// Chat search: finding nothing offers the chats it left out.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { Chat } from "../src/ui/Chat";
import { button, chat, chatView, labelled, said, type } from "./chatView";

let root: HTMLElement;
let end: () => void = () => undefined;
beforeEach(() => { root = document.createElement("div"); document.body.append(root); });
afterEach(async () => { await act(() => render(null, root)); root.remove(); end(); });

const list = () => labelled("Chats", root);
const field = () => labelled<HTMLInputElement>("Search chats", list());
const hits = () => [...list().querySelectorAll<HTMLButtonElement>("button.hit")].map((b) => b.querySelector(".t")?.textContent);
const start = async (more: Parameters<typeof chat>[1][]) => {
  const v = await chatView();
  end = () => v.c.dispose();
  for (const [i, o] of more.entries()) await v.seed(chat([said(`m${i}`, `words ${i}`)], { id: `conv_${i}`, updatedAt: 10 - i, ...o }));
  await act(() => render(<Chat c={v.c} />, root));
  return v;
};

it("says that archived chats were not searched, and searches them when asked", async () => {
  await start([{ title: "Trip to the coast" }, { title: "Invoices 2024", archived: true }]);
  await type(field(), "invoices");
  await vi.waitFor(() => expect(list().textContent).toContain("No chat matches “invoices”. Archived chats were not searched."));
  await act(async () => { button("Search archived chats too", list()).click(); });
  await vi.waitFor(() => expect(hits()).toEqual(["Invoices 2024"]));
  expect(document.activeElement).toBe(field());
  expect(field().value).toBe("invoices");

  await type(field(), "nothing like it");
  await vi.waitFor(() => expect(list().textContent).toContain("No chat matches “nothing like it”."));
  expect(list().textContent).not.toContain("Archived chats were not searched.");
  expect(list().textContent).not.toContain("Search archived chats too");
});

it("says that a filter or a project narrowed the search, and Search all chats lifts both", async () => {
  const v = await start([{ title: "Budget", project: "Home" }, { title: "Invoices", project: "Work" }, { title: "Unseen", project: "Home", doneAt: 9, seenAt: 1 }]);
  await act(() => v.c.setChatFilter("unread"));
  await act(() => { const p = labelled<HTMLSelectElement>("Project", list()); p.value = "Home"; p.dispatchEvent(new Event("change", { bubbles: true })); });
  await type(field(), "invoices");
  await vi.waitFor(() => expect(list().textContent).toContain("Only the chats picked above were searched."));
  await act(async () => { button("Search all chats", list()).click(); });
  await vi.waitFor(() => expect(hits()).toEqual(["Invoices"]));
  expect(button("All", list()).getAttribute("aria-pressed")).toBe("true");
  expect(labelled<HTMLSelectElement>("Project", list()).value).toBe("");
});
