// @vitest-environment happy-dom
import { render } from "preact";
import { act } from "preact/test-utils";
import { expect, it, vi } from "vitest";
import { draftOf } from "../src/core/blueprints";
import { Store } from "../src/core/persist";
import type { Draft } from "../src/core/types";
import { App, type Host } from "../src/ui/App";
import { SetupTalk } from "../src/ui/SetupTalk";

vi.mock("../src/ui/PreviewPane", () => ({ PreviewPane: () => <p>Inert fixture preview</p> }));

const warning = /Press Create app again to replace it/;
const warningRegion = (panel: Element) => [...panel.querySelectorAll('[aria-live="polite"]')].find((node) => warning.test(node.textContent ?? ""));
const button = (within: ParentNode, name: string) => [...within.querySelectorAll("button")].find((b) => b.textContent?.trim() === name);
function input(field: HTMLInputElement, value: string) {
  field.value = value;
  field.dispatchEvent(new Event("input", { bubbles: true }));
}
async function answer(root: HTMLElement, value: string) {
  const field = root.querySelector<HTMLInputElement>("#st-in");
  if (!field?.form) throw new Error("Missing conversation form");
  const form = field.form;
  await act(() => input(field, value));
  await act(() => { form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })); });
}

it.each([false, true])("creates from the reviewed conversation, warning first if Compose changed: %s", async (changed) => {
  const values = new Map<string, unknown>();
  const kv = {
    get: async (key: string) => structuredClone(values.get(key)),
    set: async (key: string, value: unknown) => { values.set(key, structuredClone(value)); },
  };
  const store = new Store(kv);
  const original = { ...draftOf("focus"), name: "Starting fixture timer" };
  await store.save(original);
  const host: Host = {
    store, fs: null, fsState: Promise.resolve("standalone"),
    theme: () => "light", onTheme: () => {}, setTitle: () => {},
    settings: () => ({ labsSetupTalk: true }),
  };
  const root = document.createElement("div");
  document.body.append(root);
  const panel = () => root.querySelector('section[aria-label="Set up by talking"]');
  const press = async (name: string, within?: ParentNode) => act(() => {
    const b = button(within ?? root, name);
    if (!b || b.disabled) throw new Error(`Missing enabled button: ${name}`);
    b.click();
  });
  const composeName = () => {
    const label = [...root.querySelectorAll<HTMLLabelElement>('[aria-label="Set up your app"] label')].find((el) => el.textContent === "Name");
    const field = label?.control;
    if (!(field instanceof HTMLInputElement)) throw new Error("Missing Compose name input");
    return field;
  };
  const reread = async () => new Store(kv).open();
  const proposal = "Conversation fixture timer";
  const edited = "Newer Compose timer";
  const editedAgain = "Another Compose timer";

  try {
    await act(() => { render(<App initial={original} host={host} />, root); });
    // The screens are fetched on first use, which takes as long as it takes on a busy machine.
    await vi.waitFor(() => expect(composeName().value).toBe(original.name), 5000);
    await press("Set up by talking");
    await vi.waitFor(() => expect(root.querySelector("#st-in")).not.toBeNull(), 5000);
    const conversation = panel();
    if (!conversation) throw new Error("Missing setup conversation");
    await answer(root, "A pomodoro timer");
    await answer(root, proposal);
    expect(conversation.querySelector('[aria-label="Your app"]')?.textContent).toContain(proposal);
    expect(composeName().value).toBe(original.name);
    expect((await reread()).name).toBe(original.name);
    expect(root.querySelector("iframe")).toBeNull();

    if (changed) {
      await act(() => input(composeName(), edited));
      expect(panel()).toBe(conversation);
      expect(conversation.querySelector('[aria-label="Your app"]')?.textContent).toContain(proposal);
      await vi.waitFor(async () => expect((await reread()).name).toBe(edited));
      await press("Create app", conversation);
      expect(composeName().value).toBe(edited);
      expect(panel()).toBe(conversation);
      const firstWarning = await vi.waitFor(() => {
        const region = warningRegion(conversation);
        expect(region).toBeDefined();
        return region;
      });
      expect((await reread()).name).toBe(edited);

      await act(() => input(composeName(), editedAgain));
      await vi.waitFor(async () => expect((await reread()).name).toBe(editedAgain));
      await press("Create app", conversation);
      expect(composeName().value).toBe(editedAgain);
      expect(panel()).toBe(conversation);
      await vi.waitFor(() => {
        expect(warningRegion(conversation)).toBeDefined();
        expect(warningRegion(conversation)).not.toBe(firstWarning);
      });
      expect((await reread()).name).toBe(editedAgain);
    }

    // Unchanged drafts need one click. A newer edit may be replaced only after the visible warning.
    await press("Create app", conversation);
    // What was open is kept first when the new one is an app of its own.
    await vi.waitFor(() => expect(panel()).toBeNull());
    expect(composeName().value).toBe(proposal);
    await vi.waitFor(async () => expect((await reread()).name).toBe(proposal));
  } finally {
    await act(() => { render(null, root); });
    root.remove();
  }
});

it("compares once while Create is pending, then warns for the newer committed draft", async () => {
  const original = draftOf("focus");
  let current = original;
  let finish = () => {};
  const held = new Promise<void>((resolve) => { finish = resolve; });
  const compare = vi.fn(async (_next: Draft, base: Draft) => base === current)
    .mockImplementationOnce(async (_next, base) => { await held; return base === current; });
  const root = document.createElement("div");
  document.body.append(root);
  const draw = () => act(() => { render(<SetupTalk draft={current} ask={null} onCreate={compare} onClose={() => {}} />, root); });
  const clickCreate = () => {
    const b = button(root, "Create app");
    if (!b || b.disabled) throw new Error("Missing enabled Create app");
    b.click();
  };
  try {
    await draw();
    expect(root.querySelector<HTMLElement>('[role="log"]')?.tabIndex).toBe(0); // it scrolls, so it takes the keyboard
    await answer(root, "A pomodoro timer");
    await act(() => { clickCreate(); clickCreate(); });
    expect(compare).toHaveBeenCalledTimes(1);
    expect(compare.mock.calls[0]?.[1]).toBe(original);
    expect(button(root, "Creating…")?.disabled).toBe(true);

    current = { ...original, name: "While checking" };
    await draw();
    await act(async () => { finish(); await held; });
    await vi.waitFor(() => expect(warningRegion(root)).toBeDefined());
    await act(clickCreate);
    expect(compare).toHaveBeenCalledTimes(2);
    expect(compare.mock.calls[1]?.[1]).toBe(current);
    expect(warningRegion(root)).toBeUndefined();
  } finally {
    await act(() => { render(null, root); });
    root.remove();
  }
});
