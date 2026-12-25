// @vitest-environment happy-dom
// Save a message as a prompt from its ⋯ menu; "/" lists it first and brings its words back into the box. The same menu removes it.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { expandSlashTemplate, slashSuggestions } from "../src/core/skills";
import { savedPrompt, savedPromptOf, savedWords } from "../src/core/templates";
import { Chat } from "../src/ui/Chat";
import { button, chat, chatView, labelled, must, press, said, type } from "./chatView";

let root: HTMLElement;
let end: () => void = () => undefined;
beforeEach(() => { root = document.createElement("div"); document.body.append(root); });
afterEach(async () => { await act(() => render(null, root)); root.remove(); end(); });

const WORDS = "Sum up my unread mail, under $100 only";
const box = () => must(root.querySelector<HTMLTextAreaElement>("#ag-input"), "the message box");
const item = (text: string) => [...document.querySelectorAll<HTMLElement>("[role='menuitem']")].find((b) => b.textContent?.includes(text));
const menu = () => act(() => labelled("More actions for this message", root).click());
const start = async () => {
  const v = await chatView();
  end = () => v.c.dispose();
  await v.seed(chat([said("m1", WORDS)]));
  await act(() => render(<Chat c={v.c} />, root));
  await v.open("conv_1");
  await vi.waitFor(() => expect(box().readOnly).toBe(false));
  return v;
};

it("keeps a message, brings it back from / without sending, and removes it again", async () => {
  const v = await start();
  const send = vi.spyOn(v.c, "send");
  await menu();
  await act(() => must(item("Save as a prompt"), "Save as a prompt").click());
  await vi.waitFor(() => expect(v.toasts).toContain("Saved. Type / in an empty message box to use it again"));
  expect(v.data.get("ui:promptTemplates")).toMatchObject([{ name: "sum-up-my-unread", saved: true }]);

  await type(box(), "/");
  const first = must(root.querySelector('.slash [role="option"]'), "the first row");
  expect(first.textContent).toContain(WORDS);
  expect(root.querySelector(".slash .menu-head")?.textContent).toBe("Saved prompts");
  await press(box(), "Enter");
  await vi.waitFor(() => expect(box().value).toBe(WORDS));
  expect(send).not.toHaveBeenCalled();

  await menu();
  expect(item("Save as a prompt")).toBeUndefined();
  await act(() => must(item("Remove from saved prompts"), "Remove").click());
  await vi.waitFor(() => expect(v.data.get("ui:promptTemplates")).toEqual([]));
  await vi.waitFor(() => expect(v.c.state.templates.some((t) => t.saved)).toBe(false));
  await type(box(), "/");
  expect(root.querySelector(".slash")?.textContent).not.toContain("Saved prompts");
});

it("puts a removed prompt back as it was with Undo", async () => {
  const v = await start();
  await act(async () => { await v.c.savePrompt("Plan my week"); });
  await act(async () => { await v.c.savePrompt(WORDS); });
  await act(async () => { await v.c.savePrompt("Tidy up"); });
  const before = structuredClone(v.data.get("ui:promptTemplates"));
  await menu();
  await act(() => must(item("Remove from saved prompts"), "Remove").click());
  await vi.waitFor(() => expect(root.textContent).toContain("Removed from saved prompts"));
  expect(v.data.get("ui:promptTemplates")).toHaveLength(2);
  await act(() => button("Undo", root).click());
  await vi.waitFor(() => expect(v.data.get("ui:promptTemplates")).toEqual(before));
  await vi.waitFor(() => expect(v.toasts).toContain("Put back"));
  expect(v.c.state.undoNote).toBeUndefined();
});

it("names a prompt after its first words, clear of names that are taken, in any script", () => {
  expect(savedPrompt("Plan the week!", ["plan"]).name).toBe("plan-the-week");
  expect(savedPrompt("Plan", ["plan", "Plan-2"]).name).toBe("plan-3");
  expect(savedPrompt("Résumé, please", []).name).toBe("resume-please");
  expect(savedPrompt("இன்று என்ன", ["prompt"]).name).toBe("prompt-2");
  expect(savedPrompt("a".repeat(80), []).name).toMatch(/^[a-z0-9][a-z0-9_-]{0,39}$/);
});

it("keeps the words as they are, also when sent by name", () => {
  // biome-ignore lint/suspicious/noTemplateCurlyInString: slash-template syntax that must stay plain words here
  const words = "Pay $1 of ${2:-x} and $@ or $$";
  const t = { ...savedPrompt(words, []), id: "tpl_1", createdAt: 1 };
  expect(savedWords(t)).toBe(words);
  expect(savedPromptOf(` ${words} `, [t])).toBe(t);
  expect(savedPromptOf(words, [{ ...t, saved: undefined }])).toBeUndefined();
  expect(expandSlashTemplate(`/${t.name}`, [t])?.text).toBe(words);
  expect(slashSuggestions("/", [], [t])[0]).toMatchObject({ name: t.name, kind: "saved" });
});
