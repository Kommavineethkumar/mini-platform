// @vitest-environment happy-dom
// From sentence to app, as a person meets it in Builder: hidden with the switch off; with it on, one sentence forms the app beside
// it, words and parts light each other, what could not be made is listed, and the review sheet writes nothing until Submit.
import { render, h } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { draftOf } from "../src/core/blueprints";
import { Store } from "../src/core/persist";
import { agentPrompt } from "../src/core/scaffold";
import { EXAMPLES } from "../src/core/sentenceApp";
import { App, type Host } from "../src/ui/App";
import { SentenceApp } from "../src/ui/SentenceApp";
import type { FsApi } from "../src/ui/Ship";
/** The value, or the test fails here: it should be there. */
const at = <T,>(v: T | null | undefined): T => { if (v === undefined || v === null) throw new Error("expected a value"); return v; };


let root: HTMLElement;
beforeEach(() => { root = document.createElement("div"); document.body.append(root); });
afterEach(() => { render(null, root); root.remove(); for (const n of document.querySelectorAll(".mini-sheet, .mini-sheet-scrim")) n.remove(); vi.restoreAllMocks(); });

const settle = async () => { await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); };

function host(over: Partial<Host> = {}): Host {
  return { store: new Store(null), fs: null, fsState: Promise.resolve("standalone"), theme: () => "light", onTheme: () => {}, setTitle: () => {}, ...over };
}

async function open(over: Partial<Host> = {}) {
  await act(async () => { render(h(App, { initial: draftOf("focus"), host: host(over) }), root); });
  await vi.waitFor(() => expect(root.querySelector('[role="radiogroup"]')).toBeTruthy());
  await settle();
}

const all = () => [...document.querySelectorAll("button")];
const button = (label: string) => all().find((b) => (b.textContent ?? "").trim() === label || b.getAttribute("aria-label") === label) as HTMLButtonElement | undefined;
const press = async (label: string) => {
  const b = button(label);
  if (!b) throw new Error(`no button ${label}`);
  await act(async () => { b.click(); });
  await settle();
};
const word = (text: string) => [...root.querySelectorAll<HTMLButtonElement>(".sa-w")].find((b) => b.textContent === text);
const part = (id: string) => root.querySelector<HTMLElement>(`.sa-part[data-part="${id}"]`);
const hover = async (el: Element | null | undefined) => { await act(async () => { at(el).dispatchEvent(new MouseEvent("mouseover", { bubbles: true })); at(el).dispatchEvent(new MouseEvent("mouseenter")); }); };
const leave = async (el: Element | null | undefined) => { await act(async () => { at(el).dispatchEvent(new MouseEvent("mouseout", { bubbles: true })); at(el).dispatchEvent(new MouseEvent("mouseleave")); }); };
const on = { settings: () => ({ labsSentenceApp: true }) };

async function formTimer(over: Partial<Host> = {}) {
  await open({ ...on, ...over });
  await press("From a sentence");
  await vi.waitFor(() => expect(root.querySelector('[aria-label="From sentence to app"]')).toBeTruthy());
  await press("Timer");
  await vi.waitFor(() => expect(root.querySelector('[aria-label="What I heard"]')).toBeTruthy());
  await settle();
}

function fakeFs(exists = false) {
  const written: string[] = [];
  const fs: FsApi = { stat: vi.fn(async () => ({ exists })), mkdir: vi.fn(async () => {}), write: vi.fn(async (p: string) => { written.push(p); }) };
  return { fs, written };
}

describe("From sentence to app in Builder", () => {
  it("is not there with the switch off, and follows the switch while Builder is open", async () => {
    let tell: (s: Record<string, unknown>) => void = () => {};
    await open({ settings: () => ({}), onSettings: (f) => { tell = f; } });
    expect(button("From a sentence")).toBeUndefined();
    await act(async () => { tell({ labsSentenceApp: true }); });
    await settle();
    await press("From a sentence");
    await vi.waitFor(() => expect(root.querySelector('[aria-label="From sentence to app"]')).toBeTruthy());
    await act(async () => { tell({ labsSentenceApp: false }); });
    await settle();
    expect(root.querySelector('[aria-label="From sentence to app"]')).toBeNull();
    expect(button("From a sentence")).toBeUndefined();
  });

  it.each(["Enter", "Escape"])("leaves %s to the input method while composing a sentence", async (key) => {
    const ask = vi.fn(async () => "not json");
    await open({ ...on, ask });
    await press("From a sentence");
    await vi.waitFor(() => expect(root.querySelector("#sa-in")).toBeTruthy());
    const field = at(root.querySelector<HTMLTextAreaElement>("#sa-in"));
    await act(() => { field.value = "A focus timer"; field.dispatchEvent(new Event("input", { bubbles: true })); });
    for (const composition of [{ isComposing: true }, { keyCode: 229 }]) {
      const event = new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true, ...composition });
      await act(() => { field.dispatchEvent(event); });
      expect(event.defaultPrevented).toBe(false);
      expect(root.querySelector("#sa-in")).toBe(field);
      expect(field.value).toBe("A focus timer");
      expect(ask).not.toHaveBeenCalled();
    }
    await act(() => { field.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true })); });
    if (key === "Enter") {
      expect(ask).toHaveBeenCalledTimes(1);
      expect(ask).toHaveBeenCalledWith(agentPrompt("A focus timer"));
    } else {
      expect(root.querySelector("#sa-in")).toBeNull();
      expect(ask).not.toHaveBeenCalled();
    }
  });

  it("forms the app beside the sentence, and words and parts light each other", async () => {
    await formTimer();
    expect((root.querySelector("#sa-in") as HTMLTextAreaElement).value).toBe(at(EXAMPLES[0]).text);
    expect(root.querySelector('[aria-label="Your app"]')?.textContent).toContain("Focus timer");
    const logs = at(word("logs my sessions"));
    expect(at(part("touch:storage.kv")).dataset.lit).toBe("false");
    await hover(logs);
    expect(logs.dataset.lit).toBe("true");
    expect(at(part("touch:storage.kv")).dataset.lit).toBe("true");
    expect(at(part("touch:notify")).dataset.lit).toBe("false");
    await leave(logs);
    expect(at(part("touch:storage.kv")).dataset.lit).toBe("false");
    // The other way: a part lights the words that made it.
    await hover(part("touch:notify"));
    expect(at(word("tells me when one ends")).dataset.lit).toBe("true");
    expect(at(word("logs my sessions")).dataset.lit).toBe("false");
    // Keyboard: focus does what hover does.
    await act(async () => { at(word("focus timer")).focus(); });
    expect(at(part("page")).dataset.lit).toBe("true");
    // A part no word asked for says it came with the blueprint.
    expect(at(part("widget:today")).dataset.asked).toBe("false");
    expect(at(part("widget:today")).textContent).toContain("with Focus timer and notes");
    // Nothing changed in the project yet.
    expect(root.querySelector(".bd-org b")?.textContent).toBe("Focus");
  });

  it("says what it could not make", async () => {
    await open(on);
    await press("From a sentence");
    await vi.waitFor(() => expect(button("Standup bot")).toBeTruthy());
    await press("Standup bot");
    await vi.waitFor(() => expect(root.querySelector('[aria-label="What Builder could not make"]')).toBeTruthy());
    const items = [...root.querySelectorAll('[aria-label="What Builder could not make"] li')].map((li) => li.textContent ?? "");
    expect(items).toHaveLength(3);
    expect(items[2]).toMatch(/posts one summary.*posts or sends messages/);
    expect(at(word("posts one summary")).classList.contains("miss")).toBe(true);
    expect(at(word("posts one summary")).getAttribute("aria-label")).toMatch(/not made/);
  });

  it("asks Mini's agent the same question Draft with Agent asks, and makes no other call", async () => {
    const fetcher = vi.spyOn(globalThis, "fetch");
    const ask = vi.fn(async () => "not json");
    await formTimer({ ask });
    expect(ask).toHaveBeenCalledTimes(1);
    expect(ask).toHaveBeenCalledWith(agentPrompt(at(EXAMPLES[0]).text));
    expect(fetcher).not.toHaveBeenCalled();
    expect(root.querySelector("[data-source]")?.textContent).toMatch(/not a plan Builder could use/);
  });

  it.each([false, true])("requires the edited sentence to form before publishing (request pending: %s)", async (pending) => {
    const { fs } = fakeFs();
    let finish = (_answer: string) => {};
    const reply = new Promise<string>((resolve) => { finish = resolve; });
    const ask = vi.fn().mockReturnValueOnce(reply).mockResolvedValue("not json");
    await open({ ...on, ask, fs, fsState: Promise.resolve("ready") });
    await press("From a sentence");
    await press("Timer");
    const field = at(root.querySelector<HTMLTextAreaElement>("#sa-in"));
    const publish = () => at(button("Publish…"));
    const complete = async () => {
      await act(async () => { finish("not json"); });
      await vi.waitFor(() => expect(root.querySelector('[aria-label="What I heard"]')).toBeTruthy());
    };
    if (!pending) {
      await complete();
      expect(publish().disabled).toBe(false);
    }
    const updated = at(EXAMPLES[2]).text;
    await act(() => {
      field.value = updated;
      field.dispatchEvent(new Event("input", { bubbles: true }));
    });
    if (pending) await complete();
    expect(publish().disabled).toBe(true);
    expect(root.textContent).toContain("Form the edited sentence before publishing.");
    await press("Publish…");
    expect(document.querySelector('[role="dialog"]')).toBeNull();
    expect(fs.stat).not.toHaveBeenCalled();
    expect(fs.write).not.toHaveBeenCalled();
    await press("Form it");
    await vi.waitFor(() => expect(publish().disabled).toBe(false));
    expect(ask).toHaveBeenLastCalledWith(agentPrompt(updated));
    await press("Publish…");
    expect(at(document.querySelector('[role="dialog"]')).textContent).not.toContain("Publish Focus timer");
    expect(fs.write).not.toHaveBeenCalled();
  });

  it("publishes through one review sheet: Just me by default, nothing written before Submit", async () => {
    const { fs, written } = fakeFs();
    await formTimer({ fs, fsState: Promise.resolve("ready") });
    await press("Publish…");
    const sheet = document.querySelector('[role="dialog"]') as HTMLElement;
    expect(sheet.textContent).toContain("Publish Focus timer 0.1.0");
    expect(sheet.textContent).toContain("Keep its own data on this computer");
    expect(sheet.textContent).toContain("Show progress and messages in Mini");
    const radios = [...sheet.querySelectorAll<HTMLInputElement>('input[type="radio"]')];
    expect(radios.map((r) => [r.value, r.checked, r.disabled])).toEqual([["me", true, false], ["project", false, true], ["workspace", false, true], ["org", false, true]]);
    expect(sheet.textContent).toContain("exports/focus-timer/");
    expect(written).toEqual([]);
    expect(fs.stat).not.toHaveBeenCalled();
    await press("Submit");
    await vi.waitFor(() => expect(written).toContain("exports/focus-timer/manifest.json"));
    await settle();
    expect(document.querySelector('[role="dialog"]')).toBeNull();
    expect(root.querySelector('[aria-label="From sentence to app"]')).toBeNull();
    expect(root.querySelector(".bd-org b")?.textContent).toBe("Focus timer");
    expect(root.textContent).toContain("Published for you");
    expect(root.textContent).toMatch(/Wrote \d+ files to exports\/focus-timer\//);
  });

  it("asks before writing over an app folder that is already there", async () => {
    const { fs, written } = fakeFs(true);
    await formTimer({ fs, fsState: Promise.resolve("ready") });
    await press("Publish…");
    await press("Submit");
    await vi.waitFor(() => expect(document.querySelector('[role="dialog"]')?.textContent).toMatch(/already has a manifest\.json/));
    expect(written).toEqual([]);
    expect(root.querySelector(".bd-org b")?.textContent).toBe("Focus");
    await press("Replace and submit");
    await vi.waitFor(() => expect(written.length).toBeGreaterThan(0));
  });

  it("Cancel closes the sheet and changes nothing", async () => {
    const { fs, written } = fakeFs();
    await formTimer({ fs, fsState: Promise.resolve("ready") });
    await press("Publish…");
    await press("Cancel");
    expect(document.querySelector('[role="dialog"]')).toBeNull();
    expect(written).toEqual([]);
    expect(root.querySelector(".bd-org b")?.textContent).toBe("Focus");
  });

  it("without files, Submit hands over a .zip instead", async () => {
    const save = vi.fn();
    const onApply = vi.fn(async () => true);
    const onPublished = vi.fn();
    await act(async () => {
      render(h(SentenceApp, { draft: draftOf("focus"), ask: null, fs: null, fsState: "standalone", onApply, onPublished, onClose: () => {}, save }), root);
    });
    await press("Snippets");
    await vi.waitFor(() => expect(button("Publish…")?.disabled).toBe(false));
    await press("Publish…");
    expect(document.querySelector('[role="dialog"]')?.textContent).toMatch(/\.zip/);
    expect(save).not.toHaveBeenCalled();
    await press("Submit");
    await vi.waitFor(() => expect(onPublished).toHaveBeenCalled());
    expect(save).toHaveBeenCalledTimes(1);
    expect(at(save.mock.calls[0])[0]).toMatch(/\.zip$/);
    expect(onApply).toHaveBeenCalledTimes(1);
  });
});
