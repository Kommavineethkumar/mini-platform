// @vitest-environment happy-dom
import { render } from "preact";
import { act } from "preact/test-utils";
import { expect, it, vi } from "vitest";
import { draftOf } from "../src/core/blueprints";
import { EXAMPLES } from "../src/core/examples";
import { Store } from "../src/core/persist";
import { RAPID_COUNT, variants } from "../src/core/rapid";
import { App, type Host } from "../src/ui/App";

// Preview content is inert: no sandboxed iframe or generated code is executed.
vi.mock("../src/ui/PreviewPane", () => ({ PreviewPane: () => <p>Synthetic preview</p> }));

it("saves only the chosen cross-blueprint Rapid take and reopens it with the Lab off", async () => {
  const values = new Map<string, unknown>();
  const set = vi.fn(async (key: string, value: unknown) => { values.set(key, structuredClone(value)); });
  const kv = { get: async (key: string) => structuredClone(values.get(key)), set };
  const store = new Store(kv);
  const base = { ...draftOf("focus"), name: "Fixture starting draft" };
  await store.save(base);
  const [original] = await store.projects();
  if (!original) throw new Error("Missing starting project");
  set.mockClear();
  const before = structuredClone(values);
  let labOn = true;
  let settingsListener: ((s: Record<string, unknown>) => void) | undefined;
  const ask = vi.fn(async () => { throw new Error("Rapid must not ask a provider"); });
  const host: Host = {
    store, ask, fs: null, fsState: Promise.resolve("standalone"),
    theme: () => "light", onTheme: () => {}, setTitle: () => {},
    settings: () => ({ labsRapid: labOn }),
    onSettings: (listener) => { settingsListener = listener; },
  };
  const root = document.createElement("div");
  document.body.append(root);
  const button = (name: string, scope: ParentNode = root) => [...scope.querySelectorAll("button")].find((b) => b.textContent?.trim() === name);
  const press = (name: string, scope?: ParentNode) => act(() => {
    const b = button(name, scope);
    if (!b) throw new Error(`Missing button: ${name}`);
    b.click();
  });

  try {
    await act(() => { render(<App initial={base} host={host} />, root); });
    await vi.waitFor(() => expect(button("Rapid")).toBeTruthy());
    await press("Rapid");
    const example = EXAMPLES[0];
    await vi.waitFor(() => expect(button(example.label)).toBeTruthy());
    await press(example.label);
    expect(root.querySelectorAll("[data-take]")).toHaveLength(RAPID_COUNT);
    await press("Show other takes");
    const want = variants(example.text, base, 1).find((v) => v.blueprint !== base.blueprint);
    if (!want) throw new Error("No cross-blueprint take in the synthetic variants");
    const tile = [...root.querySelectorAll<HTMLElement>("[data-take]")].find((e) => e.dataset.take === want.key);
    if (!tile) throw new Error("Missing chosen synthetic take");
    expect(set).not.toHaveBeenCalled();
    expect(values).toEqual(before);

    await press("Use this one", tile);
    await vi.waitFor(() => expect(root.textContent).toContain("This take is now your draft"));
    const expected = { name: want.draft.name, blueprint: want.blueprint, files: want.draft.files };
    await vi.waitFor(async () => expect(await new Store(kv).open()).toMatchObject(expected));
    const saved = structuredClone(values);
    set.mockClear();

    const listener = settingsListener;
    if (!listener) throw new Error("Expected the Lab setting listener");
    labOn = false;
    await act(() => listener({ labsRapid: false }));
    expect(button("Rapid")).toBeUndefined();
    await act(() => { render(null, root); });
    const reopened = new Store(kv);
    const resumed = await reopened.open();
    expect(resumed).toMatchObject(expected);
    const projects = await reopened.projects();
    expect(projects).toHaveLength(2);
    expect(projects).toEqual(expect.arrayContaining([
      expect.objectContaining({ id: original.id, name: base.name, blueprint: base.blueprint }),
      expect.objectContaining({ name: expected.name, blueprint: expected.blueprint }),
    ]));
    expect(await reopened.load(base.blueprint)).toMatchObject({ name: base.name, files: base.files });
    await act(() => { render(<App initial={resumed} host={{ ...host, store: reopened }} />, root); });
    await vi.waitFor(() => expect(root.querySelector(".bd-org b")?.textContent).toBe(want.draft.name));
    expect(button("Rapid")).toBeUndefined();
    expect(root.querySelector("iframe")).toBeNull();
    expect(set).not.toHaveBeenCalled();
    expect(values).toEqual(saved);
    expect(ask).not.toHaveBeenCalled();
  } finally {
    await act(() => { render(null, root); });
    root.remove();
  }
});

it.each(["Enter", "Escape"])("leaves %s to the input method until the Rapid sentence is committed", async (key) => {
  const root = document.body.appendChild(document.createElement("div"));
  const store = new Store(null);
  const save = vi.spyOn(store, "save");
  const host: Host = {
    store, fs: null, fsState: Promise.resolve("standalone"),
    theme: () => "light", onTheme: () => {}, setTitle: () => {},
    settings: () => ({ labsRapid: true }), prefill: "タイマー",
  };
  try {
    await act(() => { render(<App initial={draftOf("focus")} host={host} />, root); });
    await vi.waitFor(() => expect(root.querySelector("#rp-in")).toBeTruthy());
    const field = root.querySelector<HTMLTextAreaElement>("#rp-in");
    if (!field) throw new Error("Missing Rapid sentence");
    for (const composition of [{ isComposing: true }, { keyCode: 229 }]) {
      const event = new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true, ...composition });
      await act(() => { field.dispatchEvent(event); });
      expect(event.defaultPrevented).toBe(false);
      expect(root.querySelector("#rp-in")).toBe(field);
      expect(field.value).toBe(host.prefill);
      expect(root.querySelectorAll("[data-take]")).toHaveLength(0);
    }
    await act(() => { field.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true })); });
    if (key === "Enter") expect(root.querySelectorAll("[data-take]")).toHaveLength(RAPID_COUNT);
    else expect(root.querySelector("#rp-in")).toBeNull();
    expect(save).not.toHaveBeenCalled();
  } finally {
    await act(() => { render(null, root); });
    root.remove();
  }
});
