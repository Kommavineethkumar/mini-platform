// @vitest-environment happy-dom
// Rapid and Interface improvements, as a person meets them in Builder. Rapid is hidden with its switch off; with it on, one
// sentence gives several takes, "More like this" keeps the chosen one, and "Use this one" makes it the draft. Interface
// improvements sit under the readiness checks and each is repaired in one press.
import { render, h } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { draftOf } from "../src/core/blueprints";
import { Store } from "../src/core/persist";
import { RAPID_COUNT, variants } from "../src/core/rapid";
import { EXAMPLES } from "../src/core/sentenceApp";
import type { Draft } from "../src/core/types";
import { applyVisual, block, visualOf } from "../src/core/visual";
import { App, type Host } from "../src/ui/App";
import { ImprovementsCard } from "../src/ui/Improvements";
import { improvements } from "../src/core/improve";

let root: HTMLElement;
beforeEach(() => { root = document.createElement("div"); document.body.append(root); });
afterEach(() => { render(null, root); root.remove(); vi.restoreAllMocks(); });

const settle = async () => { await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); };
const host = (over: Partial<Host> = {}): Host => ({ store: new Store(null), fs: null, fsState: Promise.resolve("standalone"), theme: () => "light", onTheme: () => {}, setTitle: () => {}, ...over });

async function open(initial: Draft, over: Partial<Host> = {}) {
  await act(async () => { render(h(App, { initial, host: host(over) }), root); });
  await vi.waitFor(() => expect(root.querySelector('[role="radiogroup"]')).toBeTruthy());
  await settle();
}

const button = (label: string, within: ParentNode = document) =>
  [...within.querySelectorAll("button")].find((b) => (b.textContent ?? "").trim() === label || b.getAttribute("aria-label") === label) as HTMLButtonElement | undefined;
const press = async (label: string, within: ParentNode = document) => {
  const b = button(label, within);
  if (!b) throw new Error(`no button ${label}`);
  await act(async () => { b.click(); });
  await settle();
};
const takes = () => [...root.querySelectorAll<HTMLElement>("[data-take]")];
const on = { settings: () => ({ labsRapid: true }) };
const example = EXAMPLES[0] as { label: string; text: string };

describe("Rapid in Builder", () => {
  it("is not offered while the switch is off", async () => {
    await open(draftOf("focus"));
    expect(button("Rapid")).toBeUndefined();
    await act(async () => { render(null, root); });
    await open(draftOf("focus"), { settings: () => ({ labsRapid: false, labsSentenceApp: true }) });
    expect(button("Rapid")).toBeUndefined();
  });

  it("gives several takes on one sentence, each named", async () => {
    await open(draftOf("focus"), on);
    await press("Rapid");
    await vi.waitFor(() => expect(root.querySelector("#rp-in")).toBeTruthy());
    await press(example.label);
    const expected = variants(example.text, draftOf("focus"));
    expect(takes().map((t) => t.dataset.take)).toEqual(expected.map((v) => v.key));
    expect(takes()).toHaveLength(RAPID_COUNT);
    for (const [i, t] of takes().entries()) expect(t.textContent).toContain(expected[i]?.title);
    expect(root.querySelector('[role="status"].sr')?.textContent).toContain(`${RAPID_COUNT} takes`);
  });

  it("keeps the chosen take and brings its neighbours for More like this", async () => {
    await open(draftOf("focus"), on);
    await press("Rapid");
    await vi.waitFor(() => expect(root.querySelector("#rp-in")).toBeTruthy());
    await press(example.label);
    const second = takes()[1] as HTMLElement;
    const key = second.dataset.take;
    await press("More like this", second);
    expect(takes()[0]?.dataset.take).toBe(key);
    expect(takes()[0]?.dataset.near).toBe("true");
    expect(takes()).toHaveLength(RAPID_COUNT);
    expect(new Set(takes().map((t) => t.dataset.take)).size).toBe(RAPID_COUNT);
  });

  it("changes nothing until a take is used, then makes it the draft", async () => {
    const store = new Store(null);
    const save = vi.spyOn(store, "save");
    await open(draftOf("focus"), { ...on, store });
    await press("Rapid");
    await vi.waitFor(() => expect(root.querySelector("#rp-in")).toBeTruthy());
    await press(example.label);
    await press("Show other takes");
    expect(save).not.toHaveBeenCalled();
    const want = variants(example.text, draftOf("focus"), 1)[1];
    const tile = takes()[1] as HTMLElement;
    expect(tile.dataset.take).toBe(want?.key);
    await press("Use this one", tile);
    await vi.waitFor(() => expect(root.querySelector("#rp-in")).toBeNull());
    expect(root.textContent).toContain("This take is now your draft");
    // The draft is saved after the pause every edit is saved after.
    await vi.waitFor(() => expect(save.mock.calls.at(-1)?.[0]).toMatchObject({ name: want?.draft.name, blueprint: want?.blueprint, files: want?.draft.files }), { timeout: 3000 });
  });

  it("goes back to the form without changing the draft", async () => {
    await open(draftOf("focus"), on);
    await press("Rapid");
    await vi.waitFor(() => expect(root.querySelector("#rp-in")).toBeTruthy());
    await press("Use the form instead");
    expect(root.querySelector("#rp-in")).toBeNull();
    expect(root.textContent).not.toContain("This take is now your draft");
  });
});

describe("Builder opened with a sentence", () => {
  const prefill = "A small app with a button for each of these: Search notes, Add a note";

  it("starts in Rapid with the sentence in the box and no takes made, when Rapid is on", async () => {
    const store = new Store(null);
    const save = vi.spyOn(store, "save");
    const create = vi.spyOn(store, "create");
    await open(draftOf("focus"), { ...on, store, prefill });
    await vi.waitFor(() => expect(root.querySelector("#rp-in")).toBeTruthy());
    expect((root.querySelector("#rp-in") as HTMLTextAreaElement).value).toBe(prefill);
    expect(takes()).toHaveLength(0);
    expect(save).not.toHaveBeenCalled();
    expect(create).not.toHaveBeenCalled();
    await press(`Make ${RAPID_COUNT} takes`);
    expect(takes().map((t) => t.dataset.take)).toEqual(variants(prefill, draftOf("focus")).map((v) => v.key));
    expect(save).not.toHaveBeenCalled();
  });

  it("starts in Draft with Agent with the sentence in the box and nothing proposed, when Rapid is off", async () => {
    const store = new Store(null);
    const save = vi.spyOn(store, "save");
    const ask = vi.fn(async () => "");
    await open(draftOf("focus"), { store, prefill, ask });
    expect(root.querySelector("#rp-in")).toBeNull();
    expect((root.querySelector("#db-in") as HTMLInputElement).value).toBe(prefill);
    expect(ask).not.toHaveBeenCalled();
    expect(save).not.toHaveBeenCalled();
    expect(button("Apply")).toBeUndefined();
  });

  it("opens as it always did without one", async () => {
    await open(draftOf("focus"), on);
    expect(root.querySelector("#rp-in")).toBeNull();
    expect((root.querySelector("#db-in") as HTMLInputElement).value).toBe("");
  });
});

describe("Interface improvements in Builder", () => {
  const paged = () => { const d = draftOf("focus"); return applyVisual(d, { ...visualOf(d), blocks: [{ ...block("Card"), id: "c1", text: "A timer" }, { ...block("Metric"), id: "m1", text: "42" }] }); };

  it("says there are no page blocks to check for a page that is code", () => {
    render(h(ImprovementsCard, { found: [], page: false, readOnly: false, onFix: () => {} }), root);
    expect(root.textContent).toContain("No page blocks to check");
  });

  it("lists each finding with its reason and one button", () => {
    const found = improvements(paged());
    const onFix = vi.fn();
    render(h(ImprovementsCard, { found, page: true, readOnly: false, onFix }), root);
    const rows = [...root.querySelectorAll<HTMLElement>("[data-improve]")];
    expect(rows.map((r) => r.dataset.improve)).toEqual(found.map((f) => f.id));
    for (const [i, r] of rows.entries()) {
      expect(r.textContent).toContain(found[i]?.reason);
      expect(r.querySelectorAll("button")).toHaveLength(1);
    }
    const first = rows[0]?.querySelector("button");
    if (!first) throw new Error("expected a button");
    first.click();
    expect(onFix).toHaveBeenCalledWith(found[0]?.id);
  });

  it("sits under the readiness checks and repairs a finding in one press", async () => {
    await open(paged());
    await press("Readiness");
    await vi.waitFor(() => expect(root.querySelector('[aria-label="Interface improvements"]')).toBeTruthy());
    const card = () => root.querySelector('[aria-label="Interface improvements"]') as HTMLElement;
    const before = [...card().querySelectorAll<HTMLElement>("[data-improve]")].map((r) => r.dataset.improve);
    expect(before).toContain("no-heading");
    await press("Fix: Add a heading", card());
    await vi.waitFor(() => expect([...card().querySelectorAll<HTMLElement>("[data-improve]")].map((r) => r.dataset.improve)).not.toContain("no-heading"));
  });

  it("keeps Readiness advisory when the saved source differs and still opens Code unchanged", async () => {
    const generated = paged();
    const written = "// Keep this exact Code edit\n" + generated.files.view;
    const manual = { ...generated, files: { ...generated.files, view: written } };
    const store = new Store(null);
    const save = vi.spyOn(store, "save").mockResolvedValue(undefined);
    await open(manual, { store });
    await press("Readiness");
    const card = root.querySelector('[aria-label="Interface improvements"]')!;
    expect(card.textContent).toContain("Builder can’t safely apply these fixes");
    const fix = button("Fix: Add a heading", card)!;
    expect(fix.disabled).toBe(true);
    await act(async () => { fix.dispatchEvent(new MouseEvent("click", { bubbles: true })); });
    await settle();
    expect(button("Undo")?.disabled).toBe(true);
    expect(save).not.toHaveBeenCalled();
    await press("Code");
    await vi.waitFor(() => expect(root.querySelector<HTMLTextAreaElement>(".editor textarea")?.value).toBe(written));
  });
});
