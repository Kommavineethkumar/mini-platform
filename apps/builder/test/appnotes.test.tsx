// @vitest-environment happy-dom
// App notes (Labs): a few lines kept with one app that Builder keeps in mind on every change to it.
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { anotherDraft } from "../src/core/another";
import { MAX_NOTES, MAX_NOTE_CHARS, cleanNote, cleanNotes, hasNote, notesLine, notesOn, notesText, reviveNotes, standingNote } from "../src/core/appnotes";
import type { AppHeader } from "../src/core/app/format";
import { commit, withApp } from "../src/core/app/history";
import type { HostModel } from "../src/core/app/model";
import { createMessages, editMessages } from "../src/core/app/prompt";
import type { SmokeResult } from "../src/core/app/smoke";
import { draftOf } from "../src/core/blueprints";
import { revive } from "../src/core/edit";
import { type KvLike, Store } from "../src/core/persist";
import type { Draft } from "../src/core/types";
import { App, type Host } from "../src/ui/App";

const header: AppHeader = { name: "Tally", description: "Count things.", icon: "check", permissions: [] };
const page = (body: string) => `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Tally</title></head><body><main>${body}</main></body></html>`;
const ONE = page("<h1>One</h1><button>Add</button>");
const TWO = page("<h1>One</h1><button>Add</button><button>Reset</button>");

async function appDraft(lastAsk = "Add reset", notes?: string[]): Promise<Draft> {
  let app = await commit(undefined, { html: ONE, header, ask: "A tally", status: "done", at: 1 });
  app = await commit(app, { html: TWO, ask: lastAsk, status: "done", say: "Done.", at: 2, reply: "raw" });
  return { ...withApp(draftOf("focus"), app), name: "Tally", surfaces: ["main"], ...(notes ? { notes } : {}) };
}

describe("the notes themselves", () => {
  it("are off unless the switch is on", () => {
    expect(notesOn(undefined)).toBe(false);
    expect(notesOn({ labsAppNotes: "yes" })).toBe(false);
    expect(notesOn({ labsAppNotes: true })).toBe(true);
  });

  it("are kept as single short lines, without repeats, and only so many", () => {
    expect(cleanNote("  Keep it\n  short  ")).toBe("Keep it short");
    expect(cleanNote("x".repeat(MAX_NOTE_CHARS + 20)).length).toBe(MAX_NOTE_CHARS);
    expect(cleanNotes(["Never use red", "", "never use RED", " Short words "])).toEqual(["Never use red", "Short words"]);
    expect(cleanNotes(Array.from({ length: 12 }, (_, i) => `Note ${i}`))).toHaveLength(MAX_NOTES);
    expect(hasNote(["Never use red"], "  never use red ")).toBe(true);
  });

  it("come back from storage when they are strings, and an old draft has none", () => {
    expect(reviveNotes(["A", 3, "B"])).toEqual(["A", "B"]);
    expect(reviveNotes("A")).toBeUndefined();
    expect(reviveNotes([])).toBeUndefined();
    expect(revive({ blueprint: "focus", notes: ["It's for nurses"] }, "focus").notes).toEqual(["It's for nurses"]);
    expect(revive({ blueprint: "focus" }, "focus").notes).toBeUndefined();
  });

  it("read a standing wish out of an ask, and leave an ask about this change alone", () => {
    expect(standingNote("From now on, keep the words short.")).toBe("Keep the words short");
    expect(standingNote("Always use metric units. Also add a total")).toBe("Always use metric units");
    expect(standingNote("never use red")).toBe("Never use red");
    expect(standingNote("Going forward: every list needs a search box")).toBe("Every list needs a search box");
    expect(standingNote("Add a reset button")).toBeUndefined();
    expect(standingNote("Make the title always visible")).toBeUndefined();
    expect(standingNote("From now on")).toBeUndefined();
  });

  it("go with a copy made by Try another way", async () => {
    const copy = anotherDraft(await appDraft("Add reset", ["Never use red"]), { projectId: "new", id: "com.acme.new" });
    expect(copy?.notes).toEqual(["Never use red"]);
  });

  it("say what is kept in mind in one line", () => {
    expect(notesLine(undefined)).toBe("Add notes Builder keeps in mind");
    expect(notesLine(["Never use red"])).toBe("Keeping in mind: Never use red");
    expect(notesLine(["Never use red", "Short words", "Phone first"])).toBe("Keeping in mind: Never use red and 2 more");
  });

  it("go to the model below the change, and add nothing when there are none", () => {
    expect(notesText(undefined)).toBe("");
    expect(notesText([" "])).toBe("");
    const first = createMessages("A tally", ["Never use red"]);
    // The page structure always comes last, after the notes.
    expect(first[1]?.content.startsWith(`A tally\n\nNotes the person keeps for this app. Keep the app true to them in this change too, unless one would break a HARD RULE:\n- Never use red\n\nPAGE`)).toBe(true);
    expect(createMessages("A tally")[1]?.content.startsWith("A tally\n\nPAGE")).toBe(true);
    const edit = editMessages({ header, turns: [{ ask: "A tally" }] }, ONE, "Add reset", ["Short words"]);
    expect(edit[3]?.content.endsWith("Add reset\n\nNotes the person keeps for this app. Keep the app true to them in this change too, unless one would break a HARD RULE:\n- Short words")).toBe(true);
    // The first request, read back as history, never carries them: they go with the change only.
    expect(edit[1]?.content).toBe("A tally");
  });
});

describe("App notes in the chat", () => {
  const smokePassed = (): SmokeResult => ({ run: { fixture: "Smoke run", passed: true, steps: [] }, problems: [], sample: {} });
  const memoryKv = (): KvLike => {
    const m = new Map<string, unknown>();
    return { get: async (k) => m.get(k), set: async (k, v) => { m.set(k, v); } };
  };
  let root: HTMLElement;
  beforeEach(() => { root = document.createElement("div"); document.body.appendChild(root); });
  afterEach(() => { render(null, root); root.remove(); document.getElementById("mini-overlay-root")?.remove(); for (const m of document.querySelectorAll('[role="dialog"]')) m.remove(); });

  const settle = () => act(async () => { await new Promise((r) => setTimeout(r, 20)); });
  async function until(check: () => boolean, what: string) {
    for (let i = 0; i < 50; i++) {
      if (check()) return;
      await settle();
    }
    throw new Error(`Timed out waiting for ${what}`);
  }
  const named = (name: string, within: ParentNode = document) =>
    [...within.querySelectorAll<HTMLButtonElement>("button")].find((b) => (b.getAttribute("aria-label") ?? b.textContent?.trim()) === name);
  const press = async (name: string, within?: ParentNode) => {
    const b = named(name, within);
    if (!b) throw new Error(`No button ${name}`);
    await act(async () => { b.click(); });
  };
  const type = async (el: HTMLInputElement | HTMLTextAreaElement, text: string) => {
    await act(async () => { el.value = text; el.dispatchEvent(new Event("input", { bubbles: true })); });
  };
  function setup(on: boolean) {
    const complete = vi.fn(async function* (_messages: { role: string; content: string }[]) { yield { type: "done" as const }; });
    const store = new Store(memoryKv());
    const model: HostModel = { complete, catalog: async () => ({ access: "ready" as const, model: "Qwen" }) };
    const host: Host = {
      store, fs: null, fsState: Promise.resolve("standalone"), theme: () => "light", onTheme: () => {}, setTitle: () => {},
      model, smoke: async () => smokePassed(), settings: () => ({ labsAppNotes: on }),
    };
    return { store, host, complete };
  }
  const line = () => root.querySelector<HTMLButtonElement>(".bd-notes-line");

  it("shows nothing while the switch is off, and sends no notes", async () => {
    const { host, complete } = setup(false);
    await act(async () => { render(h(App, { initial: await appDraft("Add reset", ["Never use red"]), host }), root); });
    await settle();
    expect(line()).toBeNull();
    await type(root.querySelector("textarea") as HTMLTextAreaElement, "Add a total");
    await press("Send", root);
    await until(() => complete.mock.calls.length > 0, "the ask to be sent");
    expect(JSON.stringify(complete.mock.calls[0]?.[0])).not.toContain("Never use red");
  });

  it("writes notes in the dialog, names them above the box, and sends them with the next ask", async () => {
    const { host, complete } = setup(true);
    await act(async () => { render(h(App, { initial: await appDraft(), host }), root); });
    await settle();
    expect(line()?.textContent).toBe("Add notes Builder keeps in mind");
    await act(async () => { line()?.click(); });
    const dialog = document.querySelector('[role="dialog"]') as HTMLElement;
    expect(dialog.textContent).toContain("Notes for this app");
    await type(dialog.querySelector('input[aria-label="Note 1"]') as HTMLInputElement, "It's for my team of nurses");
    await press("Add a note", dialog);
    await press("Use calm colours, nothing bright", dialog);
    expect((dialog.querySelector('input[aria-label="Note 2"]') as HTMLInputElement).value).toBe("Use calm colours, nothing bright");
    await press("Save notes", dialog);
    expect(document.querySelector('[role="dialog"]')).toBeNull();
    expect(line()?.textContent).toBe("Keeping in mind: It's for my team of nurses and 1 more");
    await type(root.querySelector("textarea") as HTMLTextAreaElement, "Add a total");
    await press("Send", root);
    await until(() => complete.mock.calls.length > 0, "the ask to be sent");
    const sent = complete.mock.calls[0]?.[0] ?? [];
    const last = sent[sent.length - 1]?.content ?? "";
    expect(last).toContain("Add a total");
    expect(last).toContain("- It's for my team of nurses\n- Use calm colours, nothing bright");
  });

  it.each(["Use orange labels", ""])("keeps a note changed to '%s' while a turn is running for the next ask", async (replacement) => {
    const { host } = setup(true);
    let release = () => {};
    const pending = new Promise<void>((resolve) => { release = resolve; });
    const complete = vi.fn(async function* (_messages: { role: string; content: string }[]) {
      await pending;
      yield { type: "text" as const, text: `@@SAY Done.\n@@APP\n${JSON.stringify(header)}\n@@END\n${page("<h1>Three</h1><script>/* static fixture */</script>")}` };
      yield { type: "done" as const };
    });
    host.model = { complete, catalog: async () => ({ access: "ready" }) };
    await act(async () => { render(h(App, { initial: await appDraft("Add reset", ["Use blue labels"]), host }), root); });
    await settle();
    await type(root.querySelector("textarea") as HTMLTextAreaElement, "Show three");
    await press("Send", root);
    await until(() => complete.mock.calls.length === 1, "the first ask");
    expect(complete.mock.calls[0][0].at(-1)?.content).toContain("- Use blue labels");
    await act(async () => { line()?.click(); });
    const dialog = document.querySelector('[role="dialog"]') as HTMLElement;
    await type(dialog.querySelector('input[aria-label="Note 1"]') as HTMLInputElement, replacement);
    await press(replacement ? "Save notes" : "Remove all notes", dialog);
    const summary = replacement ? "Keeping in mind: Use orange labels" : "Add notes Builder keeps in mind";
    expect(line()?.textContent).toBe(summary);
    await act(async () => { release(); await pending; });
    await until(() => root.querySelectorAll(".bd-turn").length === 3 && !named("Stop", root), "the edit to finish");
    expect(line()?.textContent).toBe(summary);
    await type(root.querySelector("textarea") as HTMLTextAreaElement, "Add a total");
    await press("Send", root);
    await until(() => complete.mock.calls.length === 2, "the next ask");
    const sent = complete.mock.calls[1][0];
    expect(JSON.stringify(sent)).not.toContain("Use blue labels");
    expect(JSON.stringify(sent.slice(0, -1))).not.toContain("Use orange labels");
    if (replacement) expect(sent.at(-1)?.content.match(/Use orange labels/g)).toHaveLength(1);
    else expect(sent.at(-1)?.content).not.toContain("Notes the person keeps");
  });

  it("keeps notes on a deliberate copy but does not send them if switched off while saving it", async () => {
    const { host, store, complete } = setup(true);
    host.settings = () => ({ labsAnother: true, labsAppNotes: true });
    let settings!: (s: Record<string, unknown>) => void;
    host.onSettings = (f) => { settings = f; };
    await act(async () => { render(h(App, { initial: await appDraft("Add reset", ["Use blue labels"]), host }), root); });
    await settle();
    await press("Try another way", root);
    const dialog = document.querySelector('[role="dialog"]') as HTMLElement;
    await press("Calmer", dialog);
    let release = () => {};
    const pending = new Promise<void>((resolve) => { release = resolve; });
    const save = store.save.bind(store);
    const held = vi.spyOn(store, "save").mockImplementationOnce(async d => { await save(d); await pending; });
    await press("Make the copy and ask", dialog);
    expect(held).toHaveBeenCalledOnce();
    await act(async () => { settings({ labsAnother: true, labsAppNotes: false }); });
    expect(line()).toBeNull();
    await act(async () => { release(); await pending; });
    await until(() => complete.mock.calls.length === 1, "the copy's ask");
    expect(complete.mock.calls[0][0].at(-1)?.content).toContain("Make it calmer");
    expect(JSON.stringify(complete.mock.calls[0][0])).not.toContain("Use blue labels");
    const projects = await store.projects();
    expect(projects).toHaveLength(2);
    for (const { id } of projects) expect((await store.project(id)).notes).toEqual(["Use blue labels"]);
    await act(async () => { settings({ labsAnother: true, labsAppNotes: true }); });
    expect(line()?.textContent).toBe("Keeping in mind: Use blue labels");
  });

  it("closes an unsaved note when Builder opens another project, and sends only that project's notes", async () => {
    const { host, store, complete } = setup(true);
    let open!: (params: unknown) => void | Promise<void>;
    host.onViewParams = (f) => { open = f; return () => {}; };
    const a = { ...await appDraft("Add reset", ["Use blue labels"]), projectId: "first" };
    const b = { ...await appDraft("Add reset", ["Use green labels"]), projectId: "second", name: "Counter" };
    await store.save(b);
    await act(async () => { render(h(App, { initial: a, host }), root); });
    await settle();
    await act(async () => { line()?.click(); });
    const dialog = document.querySelector('[role="dialog"]') as HTMLElement;
    await type(dialog.querySelector('input[aria-label="Note 1"]') as HTMLInputElement, "Use orange labels");
    await act(async () => { await open({ project: b.projectId }); });
    expect(line()?.textContent).toBe("Keeping in mind: Use green labels");
    expect(document.querySelector('[role="dialog"]')).toBeNull();
    await type(root.querySelector("textarea") as HTMLTextAreaElement, "Add a total");
    await press("Send", root);
    await until(() => complete.mock.calls.length === 1, "the second project's ask");
    const sent = complete.mock.calls[0][0];
    expect(JSON.stringify(sent)).not.toMatch(/Use (blue|orange) labels/);
    expect(JSON.stringify(sent.slice(0, -1))).not.toContain("Use green labels");
    expect(sent.at(-1)?.content.match(/Use green labels/g)).toHaveLength(1);
    expect((await store.project(a.projectId)).notes).toEqual(["Use blue labels"]);
  });

  it("offers a standing wish from the last ask as a note, once", async () => {
    const { host, store } = setup(true);
    await act(async () => { render(h(App, { initial: await appDraft("From now on, keep the words short."), host }), root); });
    await settle();
    const offer = root.querySelector(".bd-notes-offer") as HTMLElement;
    expect(offer.textContent).toContain("Keep “Keep the words short” in mind for every change?");
    await press("Keep as a note", offer);
    expect(root.querySelector(".bd-notes-offer")).toBeNull();
    expect(line()?.textContent).toBe("Keeping in mind: Keep the words short");
    await settle();
    const [saved] = await store.projects();
    expect(saved && (await store.project(saved.id)).notes).toEqual(["Keep the words short"]);
  });

  it("drops the offer on No thanks, and makes none for an ask about this change", async () => {
    const { host } = setup(true);
    await act(async () => { render(h(App, { initial: await appDraft("Never use red"), host }), root); });
    await settle();
    await press("No thanks", root.querySelector(".bd-notes-offer") as HTMLElement);
    expect(root.querySelector(".bd-notes-offer")).toBeNull();
    expect(line()?.textContent).toBe("Add notes Builder keeps in mind");
    render(null, root);
    await act(async () => { render(h(App, { initial: await appDraft("Add reset"), host }), root); });
    await settle();
    expect(root.querySelector(".bd-notes-offer")).toBeNull();
  });

  it("removes every note when all are cleared", async () => {
    const { host } = setup(true);
    await act(async () => { render(h(App, { initial: await appDraft("Add reset", ["Never use red"]), host }), root); });
    await settle();
    await act(async () => { line()?.click(); });
    const dialog = document.querySelector('[role="dialog"]') as HTMLElement;
    await press("Remove note 1", dialog);
    await press("Remove all notes", dialog);
    expect(line()?.textContent).toBe("Add notes Builder keeps in mind");
  });
});
