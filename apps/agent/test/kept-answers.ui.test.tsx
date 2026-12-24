// @vitest-environment happy-dom
// Keep an answer from its ⋯ menu; the chat list's Kept lists it, opens its chat at it, and takes the mark off with Undo.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { dropAnswer, dropChatAnswers, findKept, keepAnswer, keptWords, MAX_KEPT_ANSWERS, readKeptAnswers } from "../src/core/kept-answers";
import { Chat } from "../src/ui/Chat";
import { answered, button, chat, chatView, labelled, must, run, said, type } from "./chatView";

let root: HTMLElement;
let end: () => void = () => undefined;
beforeEach(() => { root = document.createElement("div"); document.body.append(root); });
afterEach(async () => { vi.restoreAllMocks(); await act(() => render(null, root)); root.remove(); end(); });

const KEY = "ui:keptAnswers";
const item = (text: string) => must([...document.querySelectorAll<HTMLElement>("[role='menuitem']")].find((b) => b.textContent?.includes(text)), text);
const menu = () => act(() => labelled("More actions for this answer", root).click());
const filter = (name: string) => [...labelled("Filter chats", root).querySelectorAll("button")].find((b) => b.textContent === name);
const rows = () => [...root.querySelectorAll<HTMLElement>(".ag-kept-row .hit")];
const start = async () => {
  const v = await chatView();
  end = () => v.c.dispose();
  await v.seed(chat([said("m1", "Tidy my notes"), answered("a1", "run_1")]), [run("run_1", { segments: [{ type: "text", text: "**Three** notes are\n\ntidy now." }] })]);
  await v.seed(chat([said("m2", "Hello")], { id: "conv_2", title: "Other" }));
  await act(() => render(<Chat c={v.c} />, root));
  await v.open("conv_1");
  return v;
};
const keep = async (v: Awaited<ReturnType<typeof start>>) => {
  await menu();
  await act(() => item("Keep this answer").click());
  await vi.waitFor(() => expect(v.data.get(KEY)).toHaveLength(1));
};

describe("kept answers", () => {
  it("keeps an answer, says where it is, and lists it under Kept with its chat", async () => {
    const v = await start();
    expect(filter("Kept")).toBeUndefined();
    await keep(v);
    expect(v.toasts).toContain("Kept. Find it under Kept in your list of chats");
    expect(v.data.get(KEY)).toMatchObject([{ chat: "conv_1", item: "a1", text: "Three notes are tidy now." }]);
    await act(() => must(filter("Kept"), "Kept").click());
    expect(rows().map((r) => r.textContent)).toEqual([expect.stringMatching(/^Three notes are tidy now\.Notes · /)]);
    expect(root.querySelector(".ag-list .row")).toBeNull();
  });

  it("opens the chat at the answer, from another chat", async () => {
    const v = await start();
    await keep(v);
    await v.open("conv_2");
    await act(() => v.c.setChatFilter("kept"));
    const seen = vi.spyOn(HTMLElement.prototype, "scrollIntoView").mockImplementation(() => undefined);
    await act(() => must(rows()[0], "the kept answer").click());
    await vi.waitFor(() => expect(v.c.state.conv?.id).toBe("conv_1"));
    await vi.waitFor(() => expect(seen).toHaveBeenCalled());
    expect((seen.mock.contexts[0] as HTMLElement).closest("[data-item]")?.getAttribute("data-item")).toBe("a1");
    expect(v.c.state.keptOpen).toBeUndefined();
  });

  it("takes the mark off with Undo, from the list and from the menu, and reads well empty", async () => {
    const v = await start();
    await keep(v);
    const kept = structuredClone(v.data.get(KEY));
    await act(() => v.c.setChatFilter("kept"));
    const off = must(root.querySelector<HTMLButtonElement>('.ag-kept-row [aria-label^="Remove from kept answers"]'), "Remove");
    off.focus();
    await act(() => off.click());
    await vi.waitFor(() => expect(root.textContent).toContain("No kept answers yet."));
    expect(root.textContent).toContain("Removed from kept answers");
    await vi.waitFor(() => expect(document.activeElement?.textContent).toBe("Undo"));
    await act(() => button("Undo", root).click());
    await vi.waitFor(() => expect(v.data.get(KEY)).toEqual(kept));
    expect(rows()).toHaveLength(1);
    await menu();
    await act(() => item("Remove from kept answers").click());
    await vi.waitFor(() => expect(v.data.get(KEY)).toEqual([]));
  });

  it("finds a kept answer by its words or its chat's name", async () => {
    const v = await start();
    await keep(v);
    await act(() => v.c.setChatFilter("kept"));
    await type(labelled<HTMLInputElement>("Search kept answers", root), "TIDY");
    expect(rows()).toHaveLength(1);
    await type(labelled<HTMLInputElement>("Search kept answers", root), "zebra");
    expect(root.textContent).toContain("No kept answer matches “zebra”.");
  });

  it("goes with its chat when that is deleted", async () => {
    const v = await start();
    await keep(v);
    await act(async () => { await v.c.remove("conv_1"); });
    await vi.waitFor(() => expect(v.data.get(KEY)).toEqual([]));
  });

  it("the list: newest first, once each, up to a limit, and only what it can read", () => {
    const k = (n: number) => ({ chat: "c", item: `i${n}`, text: `t${n}`, at: n });
    expect(keepAnswer([k(1)], k(2)).map((x) => x.at)).toEqual([2, 1]);
    expect(keepAnswer([k(1)], k(1))).toEqual([k(1)]);
    expect(() => keepAnswer(Array.from({ length: MAX_KEPT_ANSWERS }, (_, i) => k(i)), k(999))).toThrow("Remove one first");
    expect(dropAnswer([k(1), k(2)], k(1))).toEqual([k(2)]);
    expect(dropChatAnswers([k(1), { ...k(2), chat: "d" }], "c")).toHaveLength(1);
    expect(readKeptAnswers([k(1), null, { chat: "c" }, "x"])).toEqual([k(1)]);
    expect(readKeptAnswers("no")).toEqual([]);
    expect(keptWords(`${"word ".repeat(60)}`)).toMatch(/^(word )+word…$/);
    expect(findKept([{ text: "a", title: "Plan" }], "plan")).toHaveLength(1);
  });
});
