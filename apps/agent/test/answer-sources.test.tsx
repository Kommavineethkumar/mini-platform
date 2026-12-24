// @vitest-environment happy-dom
// Under an answer: what was read as chips, the whole list behind "+N more", a PDF that opens at its page, and the sources that
// go along when the answer is copied or saved to Notes.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Source } from "../src/core/types";
import { Sources } from "../src/ui/AnswerSources";
import { MessageMenu } from "../src/ui/MessageMenu";
import { SAVE_SELECTION_MAX, SAVE_TEXT_MAX, saveToNotesView, withSources } from "../src/ui/notesFromChat";
import { answerBoard } from "../src/ui/boardFromAnswer";
import { ResultCards } from "../src/ui/panel/Results";

const must = <T,>(v: T | null | undefined): T => { if (v == null) throw new Error("missing"); return v; };
let root: HTMLElement;
beforeEach(() => { root = document.createElement("div"); document.body.append(root); });
afterEach(async () => { await act(() => render(null, root)); document.body.innerHTML = ""; vi.restoreAllMocks(); });

const read: Source[] = [{ url: "https://a.example/x", title: "A page", how: "read" }, { ref: { kind: "document", path: "papers/ring.pdf", page: 12, title: "Ring buffers in long running systems" }, how: "read" }];
const rest: Source[] = [{ url: "https://b.example/", title: "B", how: "linked" }, { url: "https://c.example/", title: "C", how: "found" }];
const chat = { id: "c1", title: "Queues" };

describe("the sources under an answer", () => {
  const stub = (openView = vi.fn()) => ({ c: { mini: { ui: { openView, toastError: vi.fn() } } } as never, openView });

  it("shows only what was read, and opens a PDF at its page", async () => {
    const { c, openView } = stub();
    await act(() => render(<Sources sources={[...rest, ...read]} c={c} />, root));
    const group = must(root.querySelector('[role="group"][aria-label="Sources"]'));
    expect(must(group.querySelector(".sources-label")).textContent).toBe("Sources (2)");
    expect([...group.querySelectorAll("a.chip")].map((a) => a.getAttribute("href"))).toEqual(["https://a.example/x"]);
    const pdf = must(group.querySelector<HTMLButtonElement>("button.chip:not(.sources-more)"));
    // The title gives way, never the page.
    expect(pdf.textContent).toBe("Ring buffers in long runnin…, p. 12");
    await act(() => pdf.click());
    expect(openView).toHaveBeenCalledExactlyOnceWith({ app: "dev.mini.reader", view: "main", slot: "pane", params: { path: "papers/ring.pdf", page: 12 } });
  });

  it("opens Tables at the answer a figure came from", async () => {
    const { c, openView } = stub();
    const ask = { asked: { measure: { of: "sum", column: 4 } }, names: { 4: "Amount" } };
    await act(() => render(<Sources sources={[{ title: "Orders.xlsx", how: "read", table: { path: "Money/Orders.xlsx", sheet: "Orders", say: "Add up Amount", ask } }]} c={c} />, root));
    const chip = must(root.querySelector<HTMLButtonElement>("button.chip"));
    expect([chip.textContent, chip.title]).toEqual(["Orders.xlsx · Add up Amount", "Orders.xlsx · Add up Amount\nOpen in Tables"]);
    await act(() => chip.click());
    expect(openView).toHaveBeenCalledExactlyOnceWith({ app: "dev.mini.tables", view: "main", slot: "pane", params: { path: "Money/Orders.xlsx", sheet: "Orders", ask } });
    expect(withSources("It was $4,856.19.", [{ title: "Orders.xlsx", how: "read", table: { path: "Money/Orders.xlsx", say: "Add up Amount" } }])).toBe("It was $4,856.19.\n\n## Sources\n\n1. Money/Orders.xlsx · Add up Amount");
  });

  it("opens the whole list, what was read apart from what only came up, and closes it again", async () => {
    await act(() => render(<Sources sources={[...rest, ...read]} c={stub().c} />, root));
    const more = must(root.querySelector<HTMLButtonElement>(".sources-more"));
    expect([more.textContent, more.getAttribute("aria-expanded")]).toEqual(["+2 more", "false"]);
    await act(() => more.click());
    expect([more.textContent, more.getAttribute("aria-expanded")]).toEqual(["Show fewer", "true"]);
    const list = must(document.getElementById(must(more.getAttribute("aria-controls"))));
    expect([...list.querySelectorAll(".sources-head")].map((h) => h.textContent)).toEqual(["Read", "Also came up"]);
    const [had, also] = [...list.querySelectorAll("ul")].map((ul) => [...ul.querySelectorAll("li")].map((li) => li.textContent));
    expect(had).toEqual(["A page · a.example", "Ring buffers in long running systems, p. 12"]);
    expect(also).toEqual(["C · c.example · found in a search", "B · b.example · linked from a page"]);
    // The list's links are opened in the Browser by the same listener as the chips' (openLink.ts LINK_SCOPE).
    expect(must(list.querySelector("a")).closest(".sources")).toBe(list);
    await act(() => more.click());
    expect(root.querySelector(".sources-all")).toBeNull();
  });

  it("says so when nothing was read, and shows nothing for links alone", async () => {
    await act(() => render(<Sources sources={rest} />, root));
    expect(must(root.querySelector(".sources-label")).textContent).toBe("Looked at (1)");
    await act(() => render(<Sources sources={rest.slice(0, 1)} />, root));
    expect(root.textContent).toBe("");
  });

  it("counts what was read on the run's card, not every link", async () => {
    const run = { id: "r", status: "done", files: [], steps: [], sources: [...rest, read[0]] };
    await act(() => render(<ResultCards c={{} as never} run={run as never} />, root));
    expect(root.textContent).toContain("1 site cited");
    await act(() => render(<ResultCards c={{} as never} run={{ ...run, sources: [...rest, ...read] } as never} />, root));
    expect(root.textContent).toContain("2 sources cited");
  });
});

describe("an answer kept with its sources", () => {
  const list = "## Sources\n\n1. [A page](https://a.example/x)\n2. Ring buffers in long running systems · papers/ring.pdf, page 12";

  it("saves the answer, or the part selected as a quote, with the list under it", () => {
    const { capture } = must(saveToNotesView(chat, "Use a ring.\n\nIt is fast.", "a ring\nIt", read)).params;
    expect(capture).toEqual({ title: "Queues", text: `Use a ring.\n\nIt is fast.\n\n${list}`, selection: `> a ring\n> It\n\n${list}`, quoted: true, app: "Agent", prefer: "clip" });
    // With no sources it is the same as it always was.
    expect(must(saveToNotesView(chat, "x", "a", [])).params.capture).toEqual({ title: "Queues", text: "x", selection: "a", app: "Agent", prefer: "clip" });
  });

  it("stays within what Notes keeps", () => {
    const long = must(saveToNotesView(chat, "w".repeat(SAVE_TEXT_MAX), undefined, read)).params.capture;
    expect(long.text).toHaveLength(SAVE_TEXT_MAX);
    expect(long.text.endsWith(list)).toBe(true);
    expect(long.textCut).toBe(true);
    const sel = "s".repeat(SAVE_SELECTION_MAX - 5);
    // No room for the list: the selection is kept whole, as before.
    expect(must(saveToNotesView(chat, "x", sel, read)).params.capture).toMatchObject({ selection: sel });
    expect(must(saveToNotesView(chat, "x", sel, read)).params.capture).not.toHaveProperty("quoted");
  });

  it("offers Copy with sources only when there are any", async () => {
    const before = Object.getOwnPropertyDescriptor(navigator, "clipboard");
    const writeText = vi.fn(async (_t: string) => {});
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText } });
    const openView = vi.fn();
    const c = { state: { conv: { id: "c1" } }, set: vi.fn(), mini: { ui: { openView, toast: vi.fn(), toastError: vi.fn() } } } as never;
    const show = async (sources: Source[]) => {
      await act(() => render(null, root));
      await act(() => render(<div data-item="i"><MessageMenu c={c} itemId="i" text="Use a ring." what="answer" notes={chat} sources={sources} /></div>, root));
      await act(() => must(root.querySelector<HTMLButtonElement>(".ag-msg-more button")).click());
    };
    const item = (words: string) => [...document.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')].find((b) => b.textContent?.startsWith(words));
    try {
      await show([]);
      expect(item("Copy with sources")).toBeUndefined();
      expect(item("Copy as plain text")).toBeDefined();
      await show(read);
      await act(async () => must(item("Copy with sources")).click());
      expect(writeText).toHaveBeenCalledExactlyOnceWith(withSources("Use a ring.", read));
      expect(writeText.mock.calls[0]?.[0]).toBe(`Use a ring.\n\n${list}`);
      await show(read);
      await act(async () => must(item("Save to Notes")).click());
      expect(openView.mock.calls[0]?.[0]).toMatchObject({ app: "dev.mini.notes", view: "capture", params: { kinFrom: "c1", capture: { text: `Use a ring.\n\n${list}` } } });
    } finally {
      if (before) Object.defineProperty(navigator, "clipboard", before); else Reflect.deleteProperty(navigator, "clipboard");
    }
  });
});

describe("Put on a board", () => {
  const md = "# Ring or list\n\nA ring is steadier[^1].\n\n## Why\n\n- It never grows, says [A page](https://a.example/x?utm_source=chat)\n- It is quick [2](https://b.example/)\n\n> Old items go first\n\n[^1]: A page";
  const here = { kind: "chat", id: "c1", title: "Queues" };

  it("the headings as groups, the points as stickies, and the sources in a group of their own", () => {
    const page = { kind: "page", url: "https://a.example/x", title: "A page" };
    expect(answerBoard(chat, md, read)).toEqual({ from: "agent", title: "Ring or list", about: "From the chat “Queues”", groups: [
      { title: "Ring or list", items: [{ text: "A ring is steadier.", from: here }] },
      { title: "Why", items: [{ text: "It never grows, says A page", from: page }, { text: "It is quick", from: here }, { text: "“Old items go first”", from: here }] },
      { title: "Sources", items: [{ text: "A page\na.example", from: page }, { text: "Ring buffers in long running systems, p. 12", from: { kind: "document", path: "papers/ring.pdf", page: 12, title: "Ring buffers in long running systems" } }] },
    ] });
    expect(answerBoard(chat, md, [])?.groups.map((g) => g.title)).toEqual(["Ring or list", "Why"]);
  });
  it("is not made from a very short answer", () => {
    expect(answerBoard(chat, "Use a ring.", read)).toBeNull();
    expect(answerBoard(chat, "Use a ring.\n\nIt is quick.", read)).toBeNull();
  });

  it("is in the answer's menu, not for a short one, a message or a private run, and says when Canvas is not here", async () => {
    const openView = vi.fn(), toastError = vi.fn(), request = vi.fn(async () => [] as unknown[]);
    const c = { state: { conv: { id: "c1" } }, set: vi.fn(), mini: { request, ui: { openView, toast: vi.fn(), toastError } } } as never;
    const show = async (p: { text?: string; what?: "message" | "answer"; board?: boolean }) => {
      await act(() => render(null, root));
      await act(() => render(<div data-item="i"><MessageMenu c={c} itemId="i" text={md} what="answer" notes={chat} sources={read} board {...p} /></div>, root));
      await act(() => must(root.querySelector<HTMLButtonElement>(".ag-msg-more button")).click());
      return [...document.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')].find((b) => b.textContent?.startsWith("Put on a board"));
    };
    expect(await show({ text: "Use a ring." })).toBeUndefined();
    expect(await show({ what: "message" })).toBeUndefined();
    expect(await show({ board: false })).toBeUndefined();
    const press = async (el: HTMLElement | undefined) => { await act(async () => { must(el).click(); }); await act(async () => { await new Promise((r) => setTimeout(r)); }); };
    await press(await show({}));
    expect(openView).not.toHaveBeenCalled();
    expect(toastError.mock.calls[0]?.[0]).toBe("Canvas is not installed here. Install it from the Library, then try again.");
    request.mockResolvedValue([{ id: "dev.mini.canvas", enabled: true }]);
    await press(await show({}));
    expect(openView).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ app: "dev.mini.canvas", view: "main", params: { handoff: expect.objectContaining({ v: 1, from: "agent", title: "Ring or list" }) } }));
  });
});
