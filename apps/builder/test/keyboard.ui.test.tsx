// @vitest-environment happy-dom
// Builder with the keyboard alone: a control that goes away once it is used (a renamed or deleted app, Escape in Compare, a
// moved or removed block, Allow, an edited tile) hands focus on instead of dropping it to the page.
import { h, render } from "preact";
import { useState } from "preact/hooks";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { AppHeader } from "../src/core/app/format";
import { commit, withApp } from "../src/core/app/history";
import { draftOf } from "../src/core/blueprints";
import { beforeOf } from "../src/core/compare";
import { type ProjectInfo, Store } from "../src/core/persist";
import type { Draft, Turn } from "../src/core/types";
import { FanOut } from "../src/ui/FanOut";
import { NotesDialog } from "../src/ui/NotesDialog";
import { AppStage } from "../src/ui/PreviewPane";
import { SeedCard } from "../src/ui/SeedCard";
import { StartScreen } from "../src/ui/StartScreen";
import { Thread } from "../src/ui/Thread";
import { VisualStudio } from "../src/ui/VisualStudio";

let root: HTMLElement;
beforeEach(() => { root = document.createElement("div"); document.body.append(root); });
afterEach(async () => { await act(() => render(null, root)); root.remove(); });

const must = <T,>(v: T | null | undefined, what = "element"): T => { if (v == null) throw new Error(`missing ${what}`); return v; };
const settle = () => act(async () => { await new Promise((r) => setTimeout(r, 20)); });
const button = (name: string) => must([...document.querySelectorAll<HTMLButtonElement>("button")].find((b) => (b.getAttribute("aria-label") ?? b.textContent?.trim()) === name), name);
/** Enter or Space on a button: it has the focus, then it is pressed. */
const press = async (el: HTMLElement) => { await act(async () => { el.focus(); el.click(); }); await settle(); };
const key = async (k: string, o: KeyboardEventInit = {}) => {
  await act(async () => { must(document.activeElement).dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true, ...o })); });
  await settle();
};
const at = () => document.activeElement as HTMLElement;

it("Your apps: a deleted app passes the keyboard to the app that took its place", async () => {
  const Host = () => {
    const [apps, set] = useState<ProjectInfo[]>(["Alpha", "Beta", "Gamma"].map((name, i) => ({ id: name, name, updatedAt: 10 - i }) as ProjectInfo));
    return <StartScreen model={{ access: "ready", model: "Qwen" }} onSend={() => {}} onContinue={() => {}} apps={apps} onOpenApp={() => {}}
      onNameApp={(id) => set((x) => x.map((a) => (a.id === id ? { ...a, name: "Bravo" } : a)))} onDeleteApp={(id) => set((x) => x.filter((a) => a.id !== id))} />;
  };
  await act(async () => { render(<Host />, root); });
  await press(button("More for Beta"));
  await press(button("Name and icon…"));
  await press(button("More for Bravo"));
  await press(button("Delete…"));
  await press(button("Delete app"));
  expect(at().textContent).toContain("Gamma");
  for (const name of ["Gamma", "Alpha"]) {
    await press(button(`More for ${name}`));
    await press(button("Delete…"));
    await press(button("Delete app"));
  }
  expect(root.querySelector(".bd-app")).toBeNull();
  expect(at()).toBe(root.querySelector(".bd-start-box textarea"));
});

it("the chat: Go back hands the keyboard to the box when it goes with the press", async () => {
  const turns: Turn[] = ["a", "b"].map((id) => ({ id, at: 1, ask: `Change ${id}`, sha: id, status: "done", fixes: 0, added: [] }));
  const Host = () => { const [head, set] = useState(1); return <Thread turns={turns} head={head} onSend={() => {}} onStop={() => {}} canGoTo={(i) => i !== head} onGoTo={set} />; };
  await act(async () => { render(<Host />, root); });
  await press(button("Go back to this version"));
  expect(root.querySelector('[aria-current="step"]')?.textContent).toContain("Change a");
  expect(at()).toBe(root.querySelector(".bd-thread-composer textarea"));
});

it("Compare: Escape gives the keyboard back to its button", async () => {
  const header: AppHeader = { name: "Tally", description: "Count things.", icon: "check", permissions: [] };
  const page = (b: string) => `<!doctype html><html lang="en"><head><title>T</title></head><body>${b}</body></html>`;
  let app = await commit(undefined, { html: page("<h1>Old</h1>"), header, ask: "a", status: "done", at: 1 });
  app = await commit(app, { html: page("<h1>New</h1>"), ask: "b", status: "done", at: 2 });
  await act(async () => { render(<AppStage draft={withApp(draftOf("focus"), app)} theme="light" data="empty" onData={() => {}} width="wide" onWidth={() => {}} compare={{ before: beforeOf(app) }} />, root); });
  const compare = button("Compare");
  await press(compare);
  expect(at().getAttribute("role")).toBe("slider");
  await key("Escape");
  expect(root.querySelector(".bd-compare")).toBeNull();
  expect(at()).toBe(compare);
});

it("Notes for an app: Enter goes on in a new line, and a removed line passes the keyboard on", async () => {
  await act(async () => { render(<NotesDialog name="Tally" notes={["One", "Two"]} onSave={() => {}} onClose={() => {}} />, root); });
  await settle();
  const fields = () => [...document.querySelectorAll<HTMLInputElement>(".bd-notes-list input")];
  must(fields()[1]).focus();
  await key("Enter");
  expect(fields()).toHaveLength(3);
  expect(at()).toBe(fields()[2]);
  await press(button("Remove note 3"));
  expect(at()).toBe(fields()[1]);
});

it("the chat: Allow and an unpinned part hand the keyboard to the box", async () => {
  const turn: Turn = { id: "t", at: 1, ask: "A timer", sha: "s", status: "done", fixes: 0, added: [] };
  const box = () => root.querySelector(".bd-thread-composer textarea");
  const Host = () => {
    const [uses, set] = useState<string | undefined>("read your notes");
    const [pins, setPins] = useState([{ path: "0", kind: "button", name: "Add" }]);
    return <Thread turns={[turn]} head={0} onSend={() => {}} onStop={() => {}} running={{ ask: "x", progress: "Working", ...(uses ? { uses } : {}) } as never}
      onAllow={() => set(undefined)} onNotNow={() => set(undefined)} pins={pins as never} onUnpin={() => setPins([])} />;
  };
  await act(async () => { render(<Host />, root); });
  await press(button("Allow"));
  expect(at()).toBe(box());
  await press(must(root.querySelector<HTMLElement>(".bd-pin button")));
  expect(at()).toBe(box());
});

it("the canvas: a block keeps the keyboard while it is moved, and a removed block passes it on", async () => {
  const Host = () => { const [d, set] = useState<Draft>(draftOf("focus")); return <VisualStudio draft={d} set={set} store={new Store(null)} onPreview={() => {}} />; };
  await act(async () => { render(<Host />, root); });
  await settle();
  await press(button("Hero"));
  await press(button("Button"));
  const blocks = () => [...root.querySelectorAll<HTMLElement>(".canvas-block")];
  const names = () => blocks().map((b) => b.getAttribute("aria-label"));
  const first = must(blocks()[0]), name = first.getAttribute("aria-label");
  first.focus();
  await key("ArrowDown", { altKey: true });
  expect(names()[1]).toBe(name);
  expect(at()).toBe(first);
  await key("ArrowDown", { altKey: true });
  expect(names()[2]).toBe(name);
  expect(at()).toBe(first);
  await key("Enter");
  const n = blocks().length;
  await press(button("Remove block"));
  expect(blocks()).toHaveLength(n - 1);
  expect(at()).toBe(blocks()[Math.min(2, n - 2)]);
});

it("the canvas: adding, moving and removing a block is said, and a block says which keys move it", async () => {
  const Host = () => { const [d, set] = useState<Draft>(draftOf("focus")); return <VisualStudio draft={d} set={set} store={new Store(null)} onPreview={() => {}} />; };
  await act(async () => { render(<Host />, root); });
  await settle();
  const said = () => root.querySelector('.visual-studio > [role="status"]')?.textContent;
  const blocks = () => [...root.querySelectorAll<HTMLElement>(".canvas-block")];
  await press(button("Team dashboard"));
  expect(said()).toBe("Team dashboard is on the canvas, 3 blocks");
  await press(button("Chart"));
  expect(said()).toBe("Chart added, 4 of 4");
  const last = must(blocks()[3]);
  expect(document.getElementById(last.getAttribute("aria-describedby") ?? "")?.textContent).toContain("Alt");
  last.focus();
  await key("ArrowUp", { altKey: true });
  expect(said()).toBe("Chart is now 3 of 4");
  await key("ArrowDown", { altKey: true });
  await key("ArrowDown", { altKey: true });
  expect(said()).toBe("Chart is now 4 of 4");
  await press(button("Remove block"));
  expect(said()).toBe("Chart removed");
});

it("Fan out: a tile whose words change keeps the keyboard, and so does the note tucked away", async () => {
  await act(async () => { render(h(FanOut, { draft: draftOf("focus"), onApply: vi.fn(async () => true), newId: () => "n", onKeep: vi.fn(async () => true), onUsed: () => {}, onClose: () => {}, start: { lines: [{ text: "a habit tracker" }, { text: "a reading list" }], more: 0 } } as never), root); });
  await settle();
  const edit = () => must([...root.querySelectorAll<HTMLElement>('[aria-label^="Change the words"]')][0]);
  await press(edit());
  expect(at().getAttribute("name")).toBe("words");
  await key("Escape");
  expect(at()).toBe(edit());
  await press(edit());
  (at() as HTMLInputElement).value = "a plant diary";
  await press(button("Make again"));
  expect(root.textContent).toContain("a plant diary");
  expect(at()).toBe(edit());
  await press(button("Tuck the note away"));
  expect(at().getAttribute("aria-label")).toBe("Show Builder's note");
  await press(at());
  expect(at().getAttribute("aria-label")).toBe("Tuck the note away");
});

it("Start: what came from another app, and what a project is for, can be scrolled once all of it shows", async () => {
  const list = Array.from({ length: 30 }, (_, i) => ({ text: `Thing ${i}` }));
  await act(async () => { render(<SeedCard seed={{ v: 1, kind: "note", title: "Trip", list, text: "Pack\n".repeat(60) } as never} app="dev.mini.notes" onDismiss={() => {}} />, root); });
  const things = must(root.querySelector<HTMLElement>(".bd-seed-list"));
  expect(things.hasAttribute("tabindex")).toBe(false);
  await press(button("Show all 30"));
  expect(things.tabIndex).toBe(0);
  await press(must(root.querySelectorAll<HTMLElement>(".bd-seed-more")[1]));
  expect(root.querySelector<HTMLElement>(".bd-seed-text.all")?.tabIndex).toBe(0);
  await act(async () => { render(<StartScreen model={{ access: "ready", model: "Qwen" }} onSend={() => {}} onContinue={() => {}} apps={[]} onOpenApp={() => {}} onNameApp={() => {}} onDeleteApp={() => {}}
    forProject={{ name: "Launch", color: "", about: "Why.\n".repeat(90), onDismiss: () => {} }} />, root); });
  expect(root.querySelector<HTMLElement>(".bd-start-for-about p")?.tabIndex).toBe(0);
});
