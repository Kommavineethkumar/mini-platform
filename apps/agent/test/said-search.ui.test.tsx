// @vitest-environment happy-dom
// The search over everything said, on the screen: the messages found, a filter, and a press that opens the chat with the find bar on them.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { Conversation } from "../src/core/types";
import { Chat } from "../src/ui/Chat";
import { CommandPalette } from "../src/ui/CommandPalette";
import { answered, button, chat, chatView, labelled, must, press, run, said, type } from "./chatView";

let root: HTMLElement;
let end: () => void = () => undefined;
beforeEach(() => { root = document.createElement("div"); document.body.append(root); });
afterEach(async () => { await act(() => render(null, root)); root.remove(); end(); });

const talk = (id: string, title: string, asked: string, answer: string): [Conversation, ReturnType<typeof run>[]] =>
  [{ ...chat([said(`${id}-u`, asked), answered(`${id}-r`, `${id}-run`)]), id, title }, [run(`${id}-run`, { conversationId: id, segments: [{ type: "text", text: answer }] })]];
const start = async () => {
  const v = await chatView();
  end = () => v.c.dispose();
  await v.seed(...talk("c1", "House", "How much is the roof?", "The scaffolding is extra."));
  await v.seed(...talk("c2", "Dinner", "What about soup?", "Lentil soup takes 40 minutes."));
  await act(() => render(<Chat c={v.c} />, root));
  await vi.waitFor(() => expect(v.c.state.ready).toBe(true));
  return v;
};
const box = () => labelled<HTMLInputElement>("Search everything said in your chats", root);
const rows = () => [...root.querySelectorAll<HTMLElement>(".sd-row")];

it("finds an answer's words, narrows by who said it, and opens the chat with the find bar on them", async () => {
  const v = await start();
  await act(() => v.c.saidSearch.show("scaffolding"));
  await vi.waitFor(() => expect(rows()).toHaveLength(1), { timeout: 8000 });
  expect(root.querySelector(".sd-line")?.textContent).toContain("1 message in 1 chat");
  expect(rows()[0]?.querySelector("mark")?.textContent).toBe("scaffolding");
  expect(labelled("The message in its chat", root).textContent).toContain("How much is the roof?");
  await act(() => button("You", root).click());
  expect(rows()).toHaveLength(0);
  await act(() => button("Search all messages", root).click());
  await press(box(), "Enter");
  await vi.waitFor(() => expect(must(root.querySelector<HTMLInputElement>(".ag-find-input"), "the find box").value).toBe("scaffolding"), { timeout: 5000 });
  expect(v.c.state.conv?.id).toBe("c1");
  // The chat may still be drawing its answers, so the bar looks again for a moment.
  await vi.waitFor(() => expect(root.querySelector(".ag-find-count")?.textContent).toBe("1 of 1"), { timeout: 5000 });
  expect(v.data.get("ui:saidRecent")).toEqual(["scaffolding"]);
});

it("reads only chats that changed again, and offers to try what could not be read", async () => {
  const v = await start();
  const read = vi.spyOn(v.c.store, "chatsWithRuns");
  read.mockRejectedValueOnce(new Error("busy"));
  await act(() => v.c.saidSearch.show("soup"));
  await vi.waitFor(() => expect(root.textContent).toContain("2 chats could not be read"), { timeout: 8000 });
  await act(() => button("Try again", root).click());
  await vi.waitFor(() => expect(rows().length).toBe(2));
  const calls = read.mock.calls.length;
  await type(box(), "minutes");
  await vi.waitFor(() => expect(rows().length).toBe(1));
  expect(read.mock.calls.length).toBe(calls);
});

it("is the last row of the command bar for any words, and only where the page is", async () => {
  const v = await start();
  const seen: string[] = [];
  await act(() => v.c.togglePalette(true));
  await act(() => render(<CommandPalette c={v.c} s={v.c.state} onSearch={(q) => seen.push(q)} />, root));
  const input = must(root.querySelector<HTMLInputElement>(".ag-palette-input"), "the box");
  await type(input, "zebra crossing");
  expect([...root.querySelectorAll(".ag-palette-item")].map((x) => x.textContent)).toEqual(["Search all chats for “zebra crossing”"]);
  await press(input, "Enter");
  expect(seen).toEqual(["zebra crossing"]);
});

it("says there are no matches when the message a result led to no longer has the words", async () => {
  const v = await start();
  await act(() => v.c.saidSearch.openAt("c1", "c1-r", "nowhere"));
  await vi.waitFor(() => expect(root.querySelector<HTMLInputElement>(".ag-find-input")?.value).toBe("nowhere"), { timeout: 5000 });
  await vi.waitFor(() => expect(root.querySelector(".ag-find-count")?.textContent).toBe("No matches"), { timeout: 8000 });
}, 15000);
