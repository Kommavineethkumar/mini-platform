// @vitest-environment happy-dom
// The prompt library on the screen: write one with a blank, use it from "/", fill it in, and delete it with a way back.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { Chat } from "../src/ui/Chat";
import { filterCommands, listedAtFirst, paletteCommands } from "../src/ui/CommandPalette";
import { button, chatView, labelled, must, press, type } from "./chatView";

let root: HTMLElement;
let end: () => void = () => undefined;
beforeEach(() => { root = document.createElement("div"); document.body.append(root); });
afterEach(async () => { await act(() => render(null, root)); root.remove(); end(); });

const box = () => must(root.querySelector<HTMLTextAreaElement>("#ag-input"), "the message box");
const dialog = (name: string) => vi.waitFor(() => must(document.querySelector<HTMLElement>(`[role="dialog"][aria-label="${name}"]`), `the window ${name}`), { timeout: 5000 });
const field = (label: string) => must([...document.querySelectorAll<HTMLLabelElement>("label")].find((l) => l.textContent?.trim() === label && l.htmlFor), label).htmlFor;
const input = (label: string) => must(document.getElementById(field(label)) as HTMLInputElement | null, label);
const start = async () => {
  const v = await chatView();
  end = () => v.c.dispose();
  await act(() => render(<Chat c={v.c} />, root));
  await vi.waitFor(() => expect(box().readOnly).toBe(false));
  return v;
};

it("keeps a prompt with a blank and asks for it before the words reach the message box", async () => {
  const v = await start();
  const send = vi.spyOn(v.c, "send");
  await act(async () => { await v.c.prompts.save({ title: "Client update", words: "Write to {{Client}}, under $100", folder: "Work", blanks: [] }); });
  await type(box(), "/client");
  await press(box(), "Enter");
  const form = await dialog("Client update");
  expect(form.textContent).toContain("1 left to fill in");
  await act(() => button("Put in the message box", form).click());
  expect(form.textContent).toContain("Fill this in first.");
  await type(input("Client") as never, "Acme");
  await act(() => button("Put in the message box", form).click());
  await vi.waitFor(() => expect(box().value).toBe("Write to Acme, under $100"));
  expect(document.querySelector('[role="dialog"]')).toBeNull();
  expect(send).not.toHaveBeenCalled();
  await vi.waitFor(() => expect(Object.values(v.data.get("ui:promptMarks") as Record<string, { n: number }>)).toMatchObject([{ n: 1 }]));
});

it("sends at once only when asked to", async () => {
  const v = await start();
  const send = vi.spyOn(v.c, "send").mockResolvedValue(undefined as never);
  await act(async () => { await v.c.prompts.save({ title: "Client update", words: "Write to {{Client}}", folder: "", blanks: [] }); });
  await act(() => v.c.prompts.use(v.c.prompts.own()[0]!, "Acme"));
  const form = await dialog("Client update");
  await act(() => button("Send now", form).click());
  await vi.waitFor(() => expect(send).toHaveBeenCalled());
  expect(send.mock.calls[0]?.[0]).toBe("Write to Acme");
});

it("deletes from the library with Undo, which puts it back in its place", async () => {
  const v = await start();
  for (const title of ["One", "Two", "Three"]) await act(async () => { await v.c.prompts.save({ title, words: `Say ${title}`, folder: "", blanks: [] }); });
  const before = structuredClone(v.data.get("ui:promptTemplates"));
  await act(async () => { await v.c.prompts.open(); });
  const lib = await dialog("Prompts");
  await press(button("Two", lib) as never, "Delete");
  await vi.waitFor(() => expect(v.data.get("ui:promptTemplates")).toHaveLength(2));
  await vi.waitFor(() => expect(lib.querySelector(".pl-note")?.textContent).toContain("Deleted “Two”"));
  await act(() => button("Undo", lib).click());
  await vi.waitFor(() => expect(v.data.get("ui:promptTemplates")).toEqual(before));
});

it("changes a copy of one that comes with Mini, never the original", async () => {
  const v = await start();
  await act(async () => { await v.c.prompts.open(); });
  const lib = await dialog("Prompts");
  expect(lib.textContent).toContain("None of your own yet");
  await act(() => labelled("More for Plan my day", lib)?.click?.());
  const id = v.c.prompts.ready()[0]!.id, title = v.c.prompts.ready()[0]!.title;
  await act(() => v.c.prompts.edit(id));
  const editor = await dialog("New prompt");
  await act(() => button("Save prompt", editor).click());
  await vi.waitFor(() => expect(v.data.get("ui:promptTemplates")).toMatchObject([{ title, saved: true }]));
  expect(v.c.prompts.ready()[0]).toMatchObject({ id, title });
});

it("brings in a file once, and says what was wrong with a bad one", async () => {
  const v = await start();
  const file = new File([JSON.stringify([{ title: "A", content: "Say a" }, { title: "B", content: "Say b" }])], "p.json");
  await expect(v.c.prompts.bring([file])).resolves.toMatchObject({ added: 2, known: 0 });
  await expect(v.c.prompts.bring([file])).resolves.toMatchObject({ added: 0, known: 2 });
  await expect(v.c.prompts.bring([new File(["{"], "bad.json")])).rejects.toThrow("bad.json is not a file of prompts");
});

it("lists many prompts in ⌘K only once something is typed, so they push nothing out of it", async () => {
  const v = await start();
  for (let i = 1; i <= 8; i++) await act(async () => { await v.c.prompts.save({ title: `Number ${i}`, words: `Say ${i}`, folder: "", blanks: [] }); });
  const all = paletteCommands(v.c, v.c.state), isPrompt = (x: { label: string }) => /^Saved prompt: |^Prompt: /.test(x.label), prompts = (q: string) => filterCommands(all, q).filter(isPrompt);
  expect(listedAtFirst(all).filter(isPrompt)).toHaveLength(6);
  expect(prompts("number")).toHaveLength(8);
  expect(prompts("plan my day").length).toBeGreaterThan(0);
});
